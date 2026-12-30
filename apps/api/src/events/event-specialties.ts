import type { DrizzleHandle, Event } from "@ds/db";
import { eventSpecialties, specialtiesMinzdrav } from "@ds/db";
import type {
  EventAudience,
  EventSpecialtyLink,
  EventSpecialtyLinksInput,
} from "@ds/schemas";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { EventClassificationError } from "./event-classification.js";

type Db = DrizzleHandle["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * ADR-0016 design §2.17 (#2612) — the audience decides which of the two fields
 * an event has: `doctors` the specialties of the book, `experts` the text
 * labels. A value in the other field is refused; an empty one says nothing.
 */
export function assertSpecialtyFieldsFitAudience(
  audience: EventAudience,
  fields: {
    text?: readonly string[] | undefined;
    links?: EventSpecialtyLinksInput | undefined;
  },
): void {
  if (audience === "doctors" && fields.text?.length) {
    throw new EventClassificationError(
      "specialties",
      "an event for doctors names its specialties from the book, not as text",
      "audience",
    );
  }
  if (audience === "experts" && fields.links?.length) {
    throw new EventClassificationError(
      "specialtyLinks",
      "an event for experts has no specialties",
      "audience",
    );
  }
}

/** The active specialties of the events, each list in the editor's order. */
export async function readEventSpecialties(
  db: Db | Tx,
  eventIds: readonly string[],
): Promise<Map<string, EventSpecialtyLink[]>> {
  const byEvent = new Map<string, EventSpecialtyLink[]>();
  if (eventIds.length === 0) return byEvent;
  const rows = await db
    .select({
      eventId: eventSpecialties.eventId,
      specialtyId: eventSpecialties.specialtyId,
      name: specialtiesMinzdrav.name,
      isPrimary: eventSpecialties.isPrimary,
    })
    .from(eventSpecialties)
    .innerJoin(
      specialtiesMinzdrav,
      eq(specialtiesMinzdrav.id, eventSpecialties.specialtyId),
    )
    .where(
      and(
        inArray(eventSpecialties.eventId, [...eventIds]),
        eq(eventSpecialties.status, "active"),
      ),
    )
    .orderBy(asc(eventSpecialties.position), asc(eventSpecialties.id));
  for (const { eventId, ...link } of rows) {
    const links = byEvent.get(eventId);
    if (links) links.push(link);
    else byEvent.set(eventId, [link]);
  }
  return byEvent;
}

/**
 * The `specialties` of the public reads (004 EARS-1, EARS-7): the primary
 * specialty first, then the editor's order, on an event for `doctors`; the text
 * labels on an event for `experts` (until #5130). No other fallback.
 */
export function publicSpecialtyNames(
  event: Pick<Event, "audience" | "specialties">,
  links: readonly EventSpecialtyLink[],
): string[] {
  if (event.audience === "experts") return event.specialties;
  return [
    ...links.filter((link) => link.isPrimary),
    ...links.filter((link) => !link.isPrimary),
  ].map((link) => link.name);
}

/**
 * Make `links` the event's active specialties. The caller holds the event row
 * (a new one, or one read `FOR UPDATE`) and bumps its version. A pair that
 * leaves is retired and one that returns is restored; an unchanged row is not
 * written, so the audit names only what the editor changed.
 */
export async function replaceEventSpecialties(
  tx: Tx,
  eventId: string,
  links: EventSpecialtyLinksInput,
): Promise<void> {
  await assertInBook(tx, links);
  const stored = await tx
    .select()
    .from(eventSpecialties)
    .where(eq(eventSpecialties.eventId, eventId));
  const wanted = new Map(
    links.map((link, position) => [
      link.specialtyId,
      { isPrimary: link.isPrimary, position },
    ]),
  );
  const touched = { updatedAt: new Date(), version: sql`version + 1` };

  const left = stored.filter(
    (row) => row.status === "active" && !wanted.has(row.specialtyId),
  );
  if (left.length > 0) {
    await tx
      .update(eventSpecialties)
      .set({ ...touched, status: "retired", deletedAt: touched.updatedAt })
      .where(
        inArray(
          eventSpecialties.id,
          left.map((row) => row.id),
        ),
      );
  }

  const changed = stored.flatMap((row) => {
    const next = wanted.get(row.specialtyId);
    if (!next) return [];
    wanted.delete(row.specialtyId);
    const same =
      row.status === "active" &&
      row.isPrimary === next.isPrimary &&
      row.position === next.position;
    return same ? [] : [{ id: row.id, ...next }];
  });
  // The unique index on the primary is immediate: the old one gives the mark
  // up before the new one takes it.
  changed.sort((a, b) => Number(a.isPrimary) - Number(b.isPrimary));
  for (const { id, ...next } of changed) {
    await tx
      .update(eventSpecialties)
      .set({ ...touched, ...next, status: "active", deletedAt: null })
      .where(eq(eventSpecialties.id, id));
  }

  if (wanted.size > 0) {
    await tx
      .insert(eventSpecialties)
      .values(
        [...wanted].map(([specialtyId, next]) => ({
          eventId,
          specialtyId,
          ...next,
        })),
      );
  }
}

async function assertInBook(
  tx: Tx,
  links: EventSpecialtyLinksInput,
): Promise<void> {
  if (links.length === 0) return;
  const ids = links.map((link) => link.specialtyId);
  const rows = await tx
    .select({
      id: specialtiesMinzdrav.id,
      isOther: specialtiesMinzdrav.isOther,
    })
    .from(specialtiesMinzdrav)
    .where(inArray(specialtiesMinzdrav.id, ids));
  if (rows.some((row) => row.isOther)) {
    throw new EventClassificationError(
      "specialtyLinks",
      "«Другое» is not a specialty an event can name",
      "other",
    );
  }
  if (rows.length < ids.length) {
    throw new EventClassificationError(
      "specialtyLinks",
      "a specialty is not in the book",
      "unknown",
    );
  }
}
