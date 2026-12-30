import { Inject, Injectable } from "@nestjs/common";
import {
  consentRecords,
  events,
  oldPlatformPeople,
  participationOutcomes,
  presenceBeats,
  registrationAttendance,
  registrations,
  type DrizzleHandle,
} from "@ds/db";
import {
  PARTNER_DATA_SHARING_PURPOSE,
  type EventLifecycleState,
  type EventPresenceDoctor,
} from "@ds/schemas";
import { and, asc, eq, gt, ne, sql, type SQL } from "drizzle-orm";
import { isParticipant } from "../auth/staff-role.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { RuleBookService } from "../points/rule-book.service.js";
import { ROOM_HEARTBEAT_INTERVAL_SECONDS } from "./room.tokens.js";

type Db = DrizzleHandle["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The version of {@link ParticipationOutcomesService.rule}; a changed meaning takes the next one. */
export const OUTCOME_RULE_VERSION = 1;

/**
 * An event in one of these states is over: `live → ended` is the only way out of
 * a broadcast, and `hidden` and `in_archive` come after it (007 EARS-7). An old
 * event is in one of the last two from its creation (014 EARS-27).
 */
const OVER_STATES: readonly EventLifecycleState[] = [
  "ended",
  "hidden",
  "in_archive",
];
export const eventIsOver = (state: EventLifecycleState): boolean =>
  OVER_STATES.includes(state);

/** 025 EARS-9 — one doctor's measured presence at the end of an event. */
export interface AttendanceAtEnd {
  userId: string;
  /** Whole minutes, more than 0. */
  minutes: number;
  /** The doctor's active registration; null when it was retired. */
  registrationId: string | null;
}

/**
 * ADR-0016 design §2.19 (#4491) — the outcomes of the registrations of an event:
 * the one place of the rule, its two writers (the end of the event, a desk mark
 * after it) and the two reads of an outcome (the facts of the end, the sponsor
 * export).
 *
 * Migration `4491_computed_outcomes` states version 1 of the rule once more in
 * SQL, for the events that ended before it; `computed-outcomes.e2e-spec.ts`
 * compares the two on the same data.
 */
@Injectable()
export class ParticipationOutcomesService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(RuleBookService) private readonly rules: RuleBookService,
    @Inject(ROOM_HEARTBEAT_INTERVAL_SECONDS)
    private readonly heartbeatIntervalSeconds: number,
  ) {}

  /**
   * The rule, version 1, as the rows of an INSERT:
   *
   * - `attended` — a beat, or a standing `present` mark (044 EARS-34) on any day;
   * - `minutes` — whole minutes, rounded down, of the distinct N-second buckets
   *   with a beat (006 EARS-5), so two tabs count once. Without a beat it is 0,
   *   and NULL for an event held only in person, where nobody measured them;
   * - `completed` — the minutes are at least `setting.presence.share` of the
   *   scheduled duration (025 EARS-9). A mark alone never completes.
   *
   * Only an event of the platform that is over has computed outcomes.
   */
  private rule(eventId: string, share: number, which: SQL): SQL {
    const n = this.heartbeatIntervalSeconds;
    return sql`
      SELECT r.id,
             b.buckets IS NOT NULL OR EXISTS (
               SELECT 1 FROM ${registrationAttendance} a
                WHERE a.registration_id = r.id AND a.present),
             m.minutes,
             coalesce(e.duration_min > 0
                      AND 100 * m.minutes >= ${share}::int * e.duration_min, false),
             'computed'::participation_outcome_basis,
             ${OUTCOME_RULE_VERSION}::int
        FROM ${registrations} r
        JOIN ${events} e ON e.id = r.event_id
        LEFT JOIN (
          SELECT p.user_id,
                 count(DISTINCT floor(extract(epoch FROM p.beat_at) / ${n}::int)) AS buckets
            FROM ${presenceBeats} p
           WHERE p.event_id = ${eventId}
           GROUP BY p.user_id
        ) b ON b.user_id = r.user_id
        CROSS JOIN LATERAL (
          SELECT CASE
                   WHEN b.buckets IS NOT NULL THEN floor(b.buckets * ${n}::int / 60.0)::int
                   WHEN e.participation_format = 'offline' THEN NULL
                   ELSE 0
                 END AS minutes
        ) m
       WHERE r.event_id = ${eventId}
         AND e.origin = 'platform'
         AND e.state IN (${sql.join(
           OVER_STATES.map((state) => sql`${state}`),
           sql`, `,
         )})
         AND ${which}`;
  }

  private async presenceShare(at: Date, tx: Tx): Promise<number> {
    return (await this.rules.settingsAt(at, tx))["setting.presence.share"];
  }

  /**
   * Write the outcome of every active registration, and of a retired one whose
   * doctor was in the room, in the transaction that ends the event. An outcome
   * that is there already stays as it is, so a repeated end changes nothing.
   */
  async writeAtEnd(
    tx: Tx,
    event: { id: string; endedAt: Date },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${participationOutcomes}
        (registration_id, attended, minutes, completed, basis, rule_version)
      ${this.rule(
        event.id,
        await this.presenceShare(event.endedAt, tx),
        sql`(r.record_status = 'active' OR b.buckets IS NOT NULL)`,
      )}
      ON CONFLICT (registration_id) DO NOTHING`);
  }

  /**
   * Bring `attended` of a computed outcome into agreement with the desk marks,
   * in the transaction of the mark; a registration without an outcome gets one,
   * by the presence share in force now. Before the end it does nothing.
   *
   * The caller holds the event row against the end of the event
   * (`FOR SHARE`), and the doctor on the event against another mark
   * (`LearningAttendanceProducer.syncOffline`).
   */
  async applyMark(
    tx: Tx,
    mark: { eventId: string; registrationId: string; at: Date },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${participationOutcomes} AS o
        (registration_id, attended, minutes, completed, basis, rule_version)
      ${this.rule(
        mark.eventId,
        await this.presenceShare(mark.at, tx),
        sql`r.id = ${mark.registrationId}`,
      )}
      ON CONFLICT (registration_id) DO UPDATE
        SET attended = excluded.attended, computed_at = now()
        WHERE o.basis = 'computed' AND o.attended <> excluded.attended`);
  }

  /**
   * 025 EARS-9 — what the end of an event reports: the participants with minutes
   * in their outcome, in ascending person id (the order the learning locks
   * need). An outcome of the old platform makes no points (§2.19).
   */
  async attendanceAtEnd(tx: Tx, eventId: string): Promise<AttendanceAtEnd[]> {
    const rows = await tx
      .select({
        userId: registrations.userId,
        minutes: participationOutcomes.minutes,
        registrationId: sql<
          string | null
        >`CASE WHEN ${registrations.recordStatus} = 'active' THEN ${registrations.id} END`,
      })
      .from(participationOutcomes)
      .innerJoin(
        registrations,
        eq(registrations.id, participationOutcomes.registrationId),
      )
      .where(
        and(
          eq(registrations.eventId, eventId),
          gt(participationOutcomes.minutes, 0),
          ne(participationOutcomes.basis, "migrated"),
          isParticipant(registrations.userId),
        ),
      )
      .orderBy(asc(registrations.userId));
    return rows.map((row) => ({ ...row, minutes: row.minutes! }));
  }

  /**
   * 006 EARS-5 — the participants who attended, for the sponsor export. A person
   * of the old platform is left out until they accept the partner consent
   * (043 EARS-16).
   */
  async attendees(eventId: string): Promise<EventPresenceDoctor[]> {
    return this.db
      .select({
        userId: registrations.userId,
        eventId: registrations.eventId,
        minutes: participationOutcomes.minutes,
        attended: participationOutcomes.attended,
        completed: participationOutcomes.completed,
        basis: participationOutcomes.basis,
      })
      .from(participationOutcomes)
      .innerJoin(
        registrations,
        eq(registrations.id, participationOutcomes.registrationId),
      )
      .where(
        and(
          eq(registrations.eventId, eventId),
          eq(participationOutcomes.attended, true),
          isParticipant(registrations.userId),
          sql`(NOT EXISTS (
                 SELECT 1 FROM ${oldPlatformPeople}
                  WHERE ${oldPlatformPeople.userId} = ${registrations.userId})
               OR EXISTS (
                 SELECT 1 FROM ${consentRecords}
                  WHERE ${consentRecords.userId} = ${registrations.userId}
                    AND ${consentRecords.purpose} = ${PARTNER_DATA_SHARING_PURPOSE}))`,
        ),
      )
      .orderBy(asc(registrations.userId));
  }
}
