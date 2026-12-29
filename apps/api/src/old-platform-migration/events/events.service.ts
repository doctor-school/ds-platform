import { randomUUID } from "node:crypto";

import {
  claimEventKinds,
  claimEvents,
  claimOrganisations,
  claimProjects,
  eventKinds,
  eventOrganisations,
  eventProjects,
  eventRecordings,
  events,
  eventSpecialties,
} from "@ds/db";
import { Inject, Injectable } from "@nestjs/common";
import { asc, eq, inArray, sql, type AnyColumn } from "drizzle-orm";
import type pg from "pg";

import type { AuditedTransaction } from "../../audit/audit-context.tx.js";
import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import { runImport, type ImportOptions } from "../import-run.js";
import { writeTraces } from "../source-traces.js";
import { buildEvents, readRawEvents } from "./event-records.js";
import { EVENT_TABLES, type EventTables } from "./event-tables.js";
import {
  planEvents,
  type EventsPlan,
  type EventTarget,
  type NewLink,
  type NewOrganisationLink,
  type Role,
} from "./events-plan.js";
import { eventsReport, type EventsReport } from "./events-report.js";
import { readDsState, readSpecialtyNames } from "./events-state.js";

export const EVENTS_COMMAND = "old-platform:events";

/** Rows per statement: a statement takes 65,535 parameters at most. */
const ROWS = 500;
async function inChunks<T>(
  rows: readonly T[],
  write: (chunk: T[]) => Promise<unknown>,
): Promise<void> {
  for (let i = 0; i < rows.length; i += ROWS)
    await write(rows.slice(i, i + ROWS));
}
const next = (version: AnyColumn) => ({
  version: sql`${version} + 1`,
  updatedAt: new Date(),
});
const sourceDates = (t: {
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
}) => ({
  createdAt: t.createdAt ?? new Date(),
  updatedAt: t.updatedAt ?? t.createdAt ?? new Date(),
});

/**
 * #4612 — the old events → `events` with their projects, partners,
 * associations, specialties and recordings. One transaction (`runImport`). The
 * same input a second time writes nothing.
 */
@Injectable()
export class OldPlatformEvents {
  // Explicit @Inject tokens — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(
    @Inject(DRIZZLE_POOL) private readonly pool: pg.Pool,
    @Inject(EVENT_TABLES) private readonly tables: EventTables,
  ) {}

  /** A throw means nothing was written. */
  run({ rawPrefix, dryRun }: ImportOptions): Promise<EventsReport> {
    return runImport(this.pool, EVENTS_COMMAND, dryRun, async (client, tx) => {
      const old = buildEvents(
        await readRawEvents(client, rawPrefix),
        await readSpecialtyNames(client),
      );
      const { roleIds, state } = await readDsState(client);
      const plan = planEvents(old, state, this.tables);
      if (!dryRun) await this.write(client, tx, plan, roleIds);
      return eventsReport(plan, dryRun);
    });
  }

  private async write(
    client: pg.ClientBase,
    tx: AuditedTransaction,
    plan: EventsPlan,
    roleIds: Readonly<Record<Role, string>>,
  ): Promise<void> {
    await this.lockEvents(tx, plan);
    const kindId = await this.writeKinds(tx, plan);
    await claimProjects(
      tx,
      plan.projectLinks.map((l) => l.projectId),
    );
    await claimOrganisations(
      tx,
      plan.organisationLinks.map((l) => l.organisationId),
    );

    const made = new Map<EventTarget, string>();
    const idOf = (t: EventTarget) => t.held?.id ?? made.get(t)!;
    const fresh = plan.events.filter((t) => t.held === null);
    for (const t of fresh) made.set(t, randomUUID());
    await inChunks(fresh, (chunk) =>
      tx.insert(events).values(
        chunk.map((t) => ({
          id: idOf(t),
          slug: t.slug,
          ...t.values,
          kindId: kindId(t.values.kindId),
          origin: "legacy" as const,
          audience: "doctors" as const,
          state: t.state,
          ...sourceDates(t.record),
        })),
      ),
    );
    const withSpecialties = new Set(plan.specialtyLinks.map((l) => l.event));
    for (const t of new Set([...plan.events, ...withSpecialties]))
      // The specialties are a part of the event: its version moves with them.
      if (t.held !== null)
        await tx
          .update(events)
          .set({
            ...t.patch,
            ...(t.patch.kindId === undefined
              ? {}
              : { kindId: kindId(t.patch.kindId) }),
            ...next(events.version),
          })
          .where(eq(events.id, t.held.id));

    await inChunks(plan.projectLinks, (chunk) =>
      tx.insert(eventProjects).values(
        chunk.map((l) => ({
          eventId: idOf(l.event),
          projectId: l.projectId,
        })),
      ),
    );
    await inChunks(plan.specialtyLinks, (chunk) =>
      tx
        .insert(eventSpecialties)
        .values(
          chunk.map(({ event, ...l }) => ({ ...l, eventId: idOf(event) })),
        ),
    );
    const linkIds = await this.writeOrganisationLinks(tx, plan, idOf, roleIds);
    await this.writeRecordings(tx, plan, idOf);

    await writeTraces(
      client,
      "events",
      plan.eventTraces.map(({ record, event }) => ({
        record,
        targetId: idOf(event),
      })),
      plan.touched.events,
    );
    await writeTraces(
      client,
      "event_organisations",
      plan.linkTraces.map(({ record, link }) => ({
        record,
        targetId:
          "id" in link ? link.id : linkIds.get(link as NewOrganisationLink)!,
      })),
      plan.touched.links,
    );
  }

  /**
   * Every stored event the run changes or adds a row to, before any of its
   * child rows: a writer that takes a child first gets the event through a
   * trigger, and the two could deadlock. Then the claim that a lifecycle
   * confirmation of the event sees (`link-parent-claim.ts`).
   */
  private async lockEvents(
    tx: AuditedTransaction,
    plan: EventsPlan,
  ): Promise<void> {
    const children: readonly NewLink[] = [
      ...plan.projectLinks,
      ...plan.organisationLinks,
      ...plan.specialtyLinks,
      ...plan.recordings,
    ];
    const ids = [
      ...plan.events.flatMap((t) => t.held?.id ?? []),
      ...children.flatMap((c) => c.event.held?.id ?? []),
      ...plan.organisationLinkChanges.map((c) => c.held.eventId),
    ];
    if (ids.length === 0) return;
    await tx
      .select({ id: events.id })
      .from(events)
      .where(inArray(events.id, [...new Set(ids)]))
      .orderBy(asc(events.id))
      .for("no key update");
    await claimEvents(tx, ids);
  }

  /** The missing kinds, published; the plan names a new one by its address. */
  private async writeKinds(
    tx: AuditedTransaction,
    plan: EventsPlan,
  ): Promise<(id: string) => string> {
    const made = new Map<string, string>();
    for (const { id, slug, title, allowedFormats } of plan.newKinds) {
      const [row] = await tx
        .insert(eventKinds)
        .values({
          slug,
          title,
          allowedFormats: [...allowedFormats],
          status: "published",
          firstPublishedAt: new Date(),
        })
        .returning({ id: eventKinds.id });
      made.set(id, row!.id);
    }
    const kindId = (id: string) => made.get(id) ?? id;
    await claimEventKinds(
      tx,
      plan.events.flatMap((t) => {
        const id = t.held === null ? t.values.kindId : t.patch.kindId;
        return id === undefined ? [] : kindId(id);
      }),
    );
    return kindId;
  }

  private async writeOrganisationLinks(
    tx: AuditedTransaction,
    plan: EventsPlan,
    idOf: (t: EventTarget) => string,
    roleIds: Readonly<Record<Role, string>>,
  ): Promise<ReadonlyMap<NewOrganisationLink, string>> {
    const ids = new Map(plan.organisationLinks.map((l) => [l, randomUUID()]));
    await inChunks(plan.organisationLinks, (chunk) =>
      tx.insert(eventOrganisations).values(
        chunk.map((l) => ({
          id: ids.get(l)!,
          eventId: idOf(l.event),
          organisationId: l.organisationId,
          roleId: roleIds[l.role],
          partnershipLevelId: l.partnershipLevelId,
          note: l.note,
          isPrimary: l.isPrimary,
          ...sourceDates(l),
        })),
      ),
    );
    for (const { held, patch } of plan.organisationLinkChanges)
      await tx
        .update(eventOrganisations)
        .set({ ...patch, ...next(eventOrganisations.version) })
        .where(eq(eventOrganisations.id, held.id));
    return ids;
  }

  private async writeRecordings(
    tx: AuditedTransaction,
    plan: EventsPlan,
    idOf: (t: EventTarget) => string,
  ): Promise<void> {
    await inChunks(
      plan.recordings.filter((r) => r.held === null),
      (chunk) =>
        tx.insert(eventRecordings).values(
          chunk.map((r) => ({
            eventId: idOf(r.event),
            kind: "edited" as const,
            ...r.values,
            firstPublishedAt:
              r.values.status === "published" ? r.publishedAt : null,
            ...sourceDates(r.event.record),
          })),
        ),
    );
    for (const { held, patch, publishedAt } of plan.recordings)
      if (held !== null)
        await tx
          .update(eventRecordings)
          .set({
            ...patch,
            // Set once: a trigger refuses a second instant.
            ...(patch.status === "published" && held.firstPublishedAt === null
              ? { firstPublishedAt: publishedAt }
              : {}),
            ...next(eventRecordings.version),
          })
          .where(eq(eventRecordings.id, held.id));
  }
}
