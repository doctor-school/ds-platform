import { Inject, Injectable } from "@nestjs/common";
import type { DrizzleHandle } from "@ds/db";
import { events, streamConfig } from "@ds/db";
import type { EventLifecycleState, StreamConfig } from "@ds/schemas";
import { and, eq, or } from "drizzle-orm";
import { DRIZZLE_DB } from "../database/database.tokens.js";

type Db = DrizzleHandle["db"];

/** Canonical UUID shape — decides whether `:idOrSlug` can match the uuid `id` column. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The room gate's view of an event: its id + the single lifecycle state, plus the
 * 007-authored stream config (`{ provider, embedRef }`) the EARS-2 player is
 * instantiated from — `null` until 007 configures it. 006 reads all three
 * read-only from the `events` aggregate + its `stream_config` child; it never
 * mutates them (F-22 boundary).
 */
export interface EventForRoom {
  id: string;
  state: EventLifecycleState;
  /**
   * The actual go-live instant (007 `OpenRoom` stamps it on `published → live`),
   * `null` until then and on legacy `live` rows predating the column. The grant
   * exposes it so the room's «В эфире · N мин» pill counts from the real go-live,
   * never the scheduled `startsAt`.
   */
  liveAt: Date | null;
  streamConfig: StreamConfig | null;
  /** 006 EARS-25 — the version of `streamConfig`, `0` where there is none. */
  streamVersion: number;
  /** 006 EARS-19 — «Показывать зрителям число участников» (default `false`). */
  showPresenceCount: boolean;
}

/**
 * Data access for the 006 room admission gate (design §2). It reads ONE thing —
 * the event's `{ id, state }` lifecycle view — from the `events` aggregate
 * (owned by 004/007), read-only: 006 reads the state 007 writes and never
 * mutates it. This is the `live` condition's SSOT read at the data layer, the
 * same thin pattern the 005 `RegistrationRepository.findEventForRegistration`
 * uses for its own gating; it is NOT a registration read — the `registered`
 * condition is delegated to the 005 `RegistrationService` (the `EventRoster`,
 * reused not reimplemented). Kept a RoomModule-local repository so the gate
 * carries no cross-module service injection (F-22 boundary).
 */
@Injectable()
export class RoomRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: Db) {}

  /**
   * Resolve an event by its stable public slug OR its id (mirrors 004/005
   * resolution) to its `{ id, state, streamConfig }` gating view. A non-UUID
   * `idOrSlug` matches the slug only — never fed to the uuid `id` column, whose
   * comparison would raise on a malformed value. `null` when no event matches.
   *
   * The stream config is `LEFT JOIN`ed (a `live` event may still be
   * unconfigured — the 007 seam), so an unconfigured event resolves with
   * `streamConfig: null`, which the EARS-2 read maps to the truthful "stream
   * unavailable" room state. The provider is read from the enum column; the
   * embedRef is a provider-scoped id — never URL-sniffed at any layer.
   *
   * Both sides carry the #1278 active predicate (ADR-0003 design §3.6 rule 3).
   * De-configuring a stream RETIRES its row rather than deleting it, so an event
   * that ever had a config keeps one forever; without the join predicate the
   * room would instantiate a player from that tombstone instead of rendering
   * "stream unavailable". The event side is filtered for the same reason — a
   * retired event is not roomable — inert only until a retire path lands.
   */
  async findEventForRoom(idOrSlug: string): Promise<EventForRoom | null> {
    const where = UUID_RE.test(idOrSlug)
      ? or(eq(events.id, idOrSlug), eq(events.slug, idOrSlug))
      : eq(events.slug, idOrSlug);
    const [row] = await this.db
      .select({
        id: events.id,
        state: events.state,
        liveAt: events.liveAt,
        showPresenceCount: events.showPresenceCount,
        provider: streamConfig.provider,
        embedRef: streamConfig.embedRef,
        streamVersion: streamConfig.version,
      })
      .from(events)
      .leftJoin(
        streamConfig,
        and(
          eq(streamConfig.eventId, events.id),
          eq(streamConfig.recordStatus, "active"),
        ),
      )
      .where(and(where, eq(events.recordStatus, "active")))
      .limit(1);
    if (!row) return null;
    return {
      id: row.id,
      state: row.state as EventLifecycleState,
      liveAt: row.liveAt,
      showPresenceCount: row.showPresenceCount,
      streamConfig:
        row.provider !== null && row.embedRef !== null
          ? { provider: row.provider, embedRef: row.embedRef }
          : null,
      streamVersion: row.streamVersion ?? 0,
    };
  }

  /**
   * 006 EARS-19 — the event's «Показывать зрителям число участников» setting,
   * read by the realtime publisher at each publication; `null` when the event is
   * gone (the publisher then fails closed to the staff-only channel).
   */
  async showsPresenceCount(eventId: string): Promise<boolean | null> {
    const [row] = await this.db
      .select({ show: events.showPresenceCount })
      .from(events)
      .where(eq(events.id, eventId))
      .limit(1);
    return row ? row.show : null;
  }
}
