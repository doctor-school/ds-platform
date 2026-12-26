import { eq, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { DrizzleHandle } from "./client.js";
import type {
  Direction,
  Event,
  EventKind,
  Expert,
  Organisation,
  Project,
} from "./schema/index.js";
import {
  directions,
  eventKinds,
  events,
  experts,
  organisations,
  projects,
} from "./schema/index.js";

// 012 EARS-13 (#4664) — how a link write, an event write that changes the
// event's kind, a school create, a column write, a lesson's interactive series
// or a course, lesson step or material that names a partner organisation takes
// its parent rows, so that it can never slip past a concurrent
// lifecycle-impact confirmation (012-design §3.1).
// Here because the writers live on both sides of the package boundary:
// apps/api (taxonomy, events) and packages/learning (schools, courses, lessons).
//
// The confirmation runs SERIALIZABLE, the link writes READ COMMITTED, and
// PostgreSQL's conflict detection needs BOTH sides serializable. A row lock on
// the parent (FOR SHARE up to FOR UPDATE) orders the two but is not enough
// either: the confirmation's snapshot predates the lock it waits for, and a row
// that was only LOCKED raises no conflict, so it resumes and fingerprints a
// world without the link that has just committed.
//
// A claim is therefore an UPDATE that changes nothing. It holds FOR NO KEY
// UPDATE, which the confirmation's FOR UPDATE conflicts with, and it leaves a
// new row version, which is what makes a serializable transaction with an older
// snapshot abort (40001 → 412 `LIFECYCLE_IMPACT_STALE`):
//   - link first → the confirmation is refused as stale;
//   - retire first → the claim waits, returns the row as the retire left it,
//     and the caller decides: the event, specialty and adjacency links, a
//     write that gives an event the kind and a school create refuse a retired
//     parent, and so do the project and event links of an organisation and a
//     course, lesson step or material that names one; the event link of an
//     expert and the links of an event copy are still written to it. A column, a project link and
//     a curator handover refuse a retired expert; a project publish refuses a
//     curator who is not published, and a series write and a lesson publish
//     such an expert of an option.
// `version` does not move, so no ETag goes stale, and the 010 capture trigger
// records changes, not touches, so the audit trail stays silent.
//
// Lock order: experts → events → event kinds → projects / directions →
// organisations → link rows, ids ascending within one table.

type Db = DrizzleHandle["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function claim(
  tx: Tx,
  table: PgTable & { id: PgColumn; updatedAt: PgColumn },
  ids: readonly string[],
): Promise<unknown[]> {
  const claimed: unknown[] = [];
  // One statement per row: an UPDATE over a set locks in plan order, not in id
  // order.
  for (const id of [...new Set(ids)].sort()) {
    const rows = await tx
      .update(table)
      .set({ updatedAt: sql`${table.updatedAt}` })
      .where(eq(table.id, id))
      .returning();
    claimed.push(...rows);
  }
  return claimed;
}

/** The claimed rows as of the claim, ascending id; an unknown id has no row. */
export function claimExperts(
  tx: Tx,
  ids: readonly string[],
): Promise<Expert[]> {
  return claim(tx, experts, ids) as Promise<Expert[]>;
}

export function claimEvents(tx: Tx, ids: readonly string[]): Promise<Event[]> {
  return claim(tx, events, ids) as Promise<Event[]>;
}

export function claimEventKinds(
  tx: Tx,
  ids: readonly string[],
): Promise<EventKind[]> {
  return claim(tx, eventKinds, ids) as Promise<EventKind[]>;
}

export function claimProjects(
  tx: Tx,
  ids: readonly string[],
): Promise<Project[]> {
  return claim(tx, projects, ids) as Promise<Project[]>;
}

export function claimDirections(
  tx: Tx,
  ids: readonly string[],
): Promise<Direction[]> {
  return claim(tx, directions, ids) as Promise<Direction[]>;
}

export function claimOrganisations(
  tx: Tx,
  ids: readonly string[],
): Promise<Organisation[]> {
  return claim(tx, organisations, ids) as Promise<Organisation[]>;
}
