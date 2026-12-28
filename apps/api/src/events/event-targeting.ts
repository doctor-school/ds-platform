import type { DrizzleHandle } from "@ds/db";
import { eventDirections, events, eventSpecialties } from "@ds/db";
import { and, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";

/**
 * What a targeted doctor read reaches (019 EARS-3): the directions and the
 * specialties of the applied scope, both as managed ids.
 */
export interface EventTargeting {
  directionIds: readonly string[];
  specialtyIds: readonly string[];
}

/** A scope no event can belong to: the read is empty without a query. */
export function reachesNoEvent(targeting: EventTargeting): boolean {
  return (
    targeting.directionIds.length === 0 && targeting.specialtyIds.length === 0
  );
}

/**
 * 019 EARS-3 / EARS-6 — the events of a scope: an ACTIVE `event → specialty`
 * row names one of its specialties OR an ACTIVE `event → direction` row one of
 * its directions. The ONE targeting restriction of the doctor storefront: its
 * feed, its month grid and the shared live resolution (`EventsLiveService`) all
 * restrict through it, so «targeted» cannot mean two things on one host. Never
 * a name comparison.
 */
export function eventIsTargeted(
  db: DrizzleHandle["db"],
  targeting: EventTargeting,
): SQL {
  if (reachesNoEvent(targeting)) return sql`false`;
  const parts: SQL[] = [];
  if (targeting.specialtyIds.length > 0) {
    parts.push(
      sql`${db
        .select({ id: eventSpecialties.eventId })
        .from(eventSpecialties)
        .where(
          and(
            eq(eventSpecialties.status, "active"),
            inArray(eventSpecialties.specialtyId, [...targeting.specialtyIds]),
          ),
        )}`,
    );
  }
  if (targeting.directionIds.length > 0) {
    parts.push(
      sql`${db
        .select({ id: eventDirections.eventId })
        .from(eventDirections)
        .where(
          and(
            eq(eventDirections.status, "active"),
            isNull(eventDirections.deletedAt),
            inArray(eventDirections.directionId, [...targeting.directionIds]),
          ),
        )}`,
    );
  }
  return sql`${events.id} IN (${sql.join(parts, sql` UNION ALL `)})`;
}
