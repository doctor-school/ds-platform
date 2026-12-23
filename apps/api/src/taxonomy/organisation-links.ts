import { and, eq, isNull } from "drizzle-orm";
import {
  type DrizzleHandle,
  eventOrganisations,
  projectOrganisations,
} from "@ds/db";

// 032 EARS-17 / EARS-30 — the active links of one organisation, in any role, as
// subqueries. Whether the project or the event is public is the reader's condition.

type Db = DrizzleHandle["db"];

export function projectIdsOfOrganisation(db: Db, organisationId: string) {
  return db
    .select({ id: projectOrganisations.projectId })
    .from(projectOrganisations)
    .where(
      and(
        eq(projectOrganisations.organisationId, organisationId),
        eq(projectOrganisations.status, "active"),
        isNull(projectOrganisations.deletedAt),
      ),
    );
}

export function eventIdsOfOrganisation(db: Db, organisationId: string) {
  return db
    .select({ id: eventOrganisations.eventId })
    .from(eventOrganisations)
    .where(
      and(
        eq(eventOrganisations.organisationId, organisationId),
        eq(eventOrganisations.status, "active"),
        isNull(eventOrganisations.deletedAt),
      ),
    );
}
