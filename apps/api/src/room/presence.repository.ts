import { Inject, Injectable } from "@nestjs/common";
import type { DrizzleHandle } from "@ds/db";
import {
  PARTNER_DATA_SHARING_PURPOSE,
  type DoctorPresenceMinutes,
} from "@ds/schemas";
import {
  consentRecords,
  oldPlatformPeople,
  presenceBeats,
  registrations,
  users,
} from "@ds/db";
import { eq, sql } from "drizzle-orm";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { isParticipant } from "../auth/staff-role.js";

type Db = DrizzleHandle["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** 025 EARS-9 — one doctor's presence on an event at its end, with the registration it attends under. */
export interface AttendanceAtEnd {
  userId: string;
  minutes: number;
  registrationId: string | null;
}

/**
 * Data access for the 006 EARS-4 durable append-only presence capture (design
 * §5; ADR-0003 §3). Its ONLY write is an INSERT — there is no update or delete
 * surface, which is the structural half of the append-only contract (the other
 * half is the table shape: `presence_beats` has no mutable column). It reads the
 * `users` mirror (003) read-only to resolve the authenticated `sub` to the
 * domain `user_id` the beat is attributed to (the same thin pattern the 005
 * `RegistrationRepository.findUserIdBySub` uses) and appends one immutable
 * `(user_id, event_id, beat_at)` row per accepted beat.
 *
 * RoomModule-local so the gated command carries no cross-module service
 * injection for its own write (F-22 boundary); the `registered ∧ live` gate is
 * evaluated in {@link RoomService} (reusing the 005 roster read) BEFORE this
 * append is ever reached — an ungated caller never touches this table.
 */
@Injectable()
export class PresenceRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: Db) {}

  /**
   * Resolve the authenticated Zitadel `sub` to its domain `users.id` (the 003
   * mirror row). `null` when no mirror exists — the caller maps that to a
   * refusal (401) rather than inventing a row (EARS-8). Read-only.
   */
  async findUserIdBySub(sub: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.zitadelSub, sub))
      .limit(1);
    return row?.id ?? null;
  }

  /**
   * Resolve the authenticated `sub` to the domain `users.id` AND the poster's own
   * `display_name` (006 EARS-16), in one read — the chat post path needs both to
   * mint a named message (`authorName` = the display name, or `null` when unset →
   * the portal falls back to the `authorTag` participant label). `null` when no
   * mirror row exists (the caller maps that to a refusal, never inventing a row).
   * Read-only.
   */
  async findChatAuthorBySub(
    sub: string,
  ): Promise<{ id: string; displayName: string | null } | null> {
    const [row] = await this.db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(eq(users.zitadelSub, sub))
      .limit(1);
    return row ?? null;
  }

  /**
   * Append exactly one immutable presence beat for `(userId, eventId)` and return
   * the row's server-stamped canonical instant. INSERT-only — the append-only
   * contract (no update path). `beat_at` defaults to the server clock, so the
   * instant is server-authoritative, never client-supplied (requirements
   * Constraints). Every call is a NEW row (never an upsert): concurrent-tab
   * coalescing is an EARS-5 read-time derivation over the raw beats, not a write
   * suppression here.
   */
  async appendBeat(userId: string, eventId: string): Promise<{ beatAt: Date }> {
    const [row] = await this.db
      .insert(presenceBeats)
      .values({ userId, eventId })
      .returning({ beatAt: presenceBeats.beatAt });
    // A single-row INSERT always returns one row; the guard is fail-closed
    // defence, never a silent no-op that would lose a captured beat.
    if (!row) throw new Error("presence beat insert returned no row");
    return { beatAt: row.beatAt };
  }

  /**
   * The **live** room-presence count: the number of **distinct** doctors who
   * emitted a beat within the freshness window `[now − windowSeconds, now]` (006
   * EARS-5, the canvas «N врачей в комнате» indicator). Read-only over the same
   * append-only `presence_beats` the minute derivation reads — no separate presence
   * store, no Centrifugo presence dependency (the durable beats already carry it).
   *
   * The caller passes exactly `2 × N` (two heartbeat cadences). A latest beat stays
   * fresh across one missed cadence; where that doctor's beats stop, it ceases to
   * count no later than `2 × N` after the last accepted beat. This is count
   * freshness, not proof the person is physically watching, and the grace adds no
   * sponsor minutes. `DISTINCT user_id` coalesces concurrent tabs to one. It is an
   * **aggregate** — a single integer, never a per-doctor identity or the roster —
   * so it exposes no PII (EARS-8).
   *
   * `excludeUserId` drops ONE doctor from the aggregate — the viewer themself,
   * for the 020 EARS-7 «В эфире уже N коллег» line, where «коллеги» means OTHER
   * people and a doctor who re-opens the event page from inside the room must
   * not be counted among them. The 006 in-room header count passes nothing and
   * so keeps counting self, which is correct there: it is «N врачей в комнате»,
   * the room population, and the viewer is part of it.
   */
  async countLivePresence(
    eventId: string,
    windowSeconds: number,
    excludeUserId?: string | null,
  ): Promise<number> {
    const result = await this.db.execute<{ count: number }>(
      sql`
        SELECT count(DISTINCT ${presenceBeats.userId})::int AS count
        FROM ${presenceBeats}
        WHERE ${presenceBeats.eventId} = ${eventId}
          AND ${presenceBeats.beatAt} >= now() - make_interval(secs => ${windowSeconds})
          AND ${isParticipant(presenceBeats.userId)}
          ${excludeUserId ? sql`AND ${presenceBeats.userId} <> ${excludeUserId}` : sql``}
      `,
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  /**
   * The earliest instant at which {@link countLivePresence} could DROP for this
   * event if no further beat arrives — the moment the currently-freshest beat of
   * the soonest-to-age-out doctor's latest beat leaves the window (006 EARS-5 realtime push). It
   * is the smallest per-doctor `max(beat_at)` among the doctors still inside the
   * window, plus `windowSeconds`. `null` when no doctor is currently in the window
   * (nothing left to age out — no timer to arm).
   *
   * {@link PresencePublisher} arms a per-room timer at this instant so stopped
   * beats are reflected within ~1 s after the count changes at `2 × N` expiry —
   * not merely on the next surviving observer's beat. It is
   * re-derived (never trusted stale) on every beat and after every timer fire, so a
   * fresh beat that postpones the next age-out re-arms the timer later. Read-only.
   */
  async nextPresenceExpiry(
    eventId: string,
    windowSeconds: number,
  ): Promise<Date | null> {
    const result = await this.db.execute<{ expiresAt: string | null }>(
      sql`
        SELECT min(last_beat) + make_interval(secs => ${windowSeconds}) AS "expiresAt"
        FROM (
          SELECT max(${presenceBeats.beatAt}) AS last_beat
          FROM ${presenceBeats}
          WHERE ${presenceBeats.eventId} = ${eventId}
            AND ${isParticipant(presenceBeats.userId)}
          GROUP BY ${presenceBeats.userId}
        ) doctors
        WHERE last_beat >= now() - make_interval(secs => ${windowSeconds})
      `,
    );
    const expiresAt = result.rows[0]?.expiresAt ?? null;
    return expiresAt ? new Date(expiresAt) : null;
  }

  /**
   * Derive per-doctor presence minutes for one event from the append-only beats
   * (006 EARS-5; design §5). Read-only — the durable beats are never mutated.
   *
   * The derivation is **parameterized over N** (`intervalSeconds`, the server
   * heartbeat cadence): each beat is bucketed to the N-second grid
   * (`floor(epoch(beat_at) / N)`) and the minutes are the count of **distinct**
   * buckets a doctor emitted a beat in, `× N / 60`. Two consequences the design
   * makes load-bearing fall straight out of the DISTINCT count:
   *
   * - **Concurrent tabs never inflate.** A doctor's parallel-session beats for the
   *   same event land in the same buckets and collapse under `DISTINCT` — two tabs
   *   beating in the same N-second bucket count once, not twice (the coalescing is
   *   this read-time derivation, not a write-time suppression — every raw beat is
   *   still durably appended by {@link appendBeat}).
   * - **No stored count.** The minutes are computed here at read time; there is no
   *   client-supplied or client-trusted count column (requirements Constraints).
   *
   * Passing a different `intervalSeconds` recomputes the SAME beats with no code
   * change — an operator-confirmed different cadence changes CONFIG, not this
   * query. Only doctors with at least one beat appear (a `GROUP BY user_id` over
   * the event's beats); the composite `(event, user, beat_at)` index serves the
   * scan. Minutes are rounded to whole seconds' worth of precision (3 dp) so a
   * fractional cadence — e.g. N=30 ⇒ 0.5-minute buckets — carries no float noise.
   *
   * **Migrated people need partner consent (043 EARS-16; 043-design §8).** An
   * account carried over from the old platform (it has an `old_platform_people`
   * row) never accepted the `partner-data-sharing` consent at registration, so
   * the sponsor export leaves it out until such a `consent_records` row exists.
   * An account without an `old_platform_people` row is derived exactly as
   * before. `old_platform_people.user_id` is the primary key, so the LEFT JOIN
   * adds at most one row per beat and never changes a bucket count.
   */
  async deriveEventMinutes(
    eventId: string,
    intervalSeconds: number,
  ): Promise<DoctorPresenceMinutes[]> {
    const result = await this.db.execute<{ userId: string; buckets: string }>(
      sql`
        SELECT
          ${presenceBeats.userId} AS "userId",
          count(DISTINCT floor(
            extract(epoch from ${presenceBeats.beatAt}) / ${intervalSeconds}
          )) AS buckets
        FROM ${presenceBeats}
        LEFT JOIN ${oldPlatformPeople}
          ON ${oldPlatformPeople.userId} = ${presenceBeats.userId}
        WHERE ${presenceBeats.eventId} = ${eventId}
          AND ${isParticipant(presenceBeats.userId)}
          AND (
            ${oldPlatformPeople.userId} IS NULL
            OR EXISTS (
              SELECT 1 FROM ${consentRecords}
              WHERE ${consentRecords.userId} = ${presenceBeats.userId}
                AND ${consentRecords.purpose} = ${PARTNER_DATA_SHARING_PURPOSE}
            )
          )
        GROUP BY ${presenceBeats.userId}
        ORDER BY ${presenceBeats.userId}
      `,
    );
    return result.rows.map((row) => ({
      userId: row.userId,
      eventId,
      minutes:
        Math.round(((Number(row.buckets) * intervalSeconds) / 60) * 1000) /
        1000,
    }));
  }
  /**
   * 025 EARS-9 — the attendance the event's end reports: the SAME distinct
   * N-bucket minutes as {@link deriveEventMinutes} (participants only), each
   * row with the doctor's active registration on the event, or `null`. Read
   * through the transaction that commits the end (`executor`), so the beats it
   * counts are the ones the closed room stopped accepting.
   */
  async attendanceAtEnd(
    executor: Tx,
    eventId: string,
    intervalSeconds: number,
  ): Promise<AttendanceAtEnd[]> {
    const result = await executor.execute<{
      userId: string;
      buckets: string;
      registrationId: string | null;
    }>(
      sql`
        SELECT
          b.user_id AS "userId",
          b.buckets,
          (SELECT ${registrations.id} FROM ${registrations}
            WHERE ${registrations.userId} = b.user_id
              AND ${registrations.eventId} = ${eventId}
              AND ${registrations.recordStatus} = 'active'
            LIMIT 1) AS "registrationId"
        FROM (
          SELECT
            ${presenceBeats.userId} AS user_id,
            count(DISTINCT floor(
              extract(epoch from ${presenceBeats.beatAt}) / ${intervalSeconds}
            )) AS buckets
          FROM ${presenceBeats}
          WHERE ${presenceBeats.eventId} = ${eventId}
            AND ${isParticipant(presenceBeats.userId)}
          GROUP BY ${presenceBeats.userId}
        ) b
        ORDER BY b.user_id
      `,
    );
    return result.rows.map((row) => ({
      userId: row.userId,
      minutes: (Number(row.buckets) * intervalSeconds) / 60,
      registrationId: row.registrationId,
    }));
  }
}
