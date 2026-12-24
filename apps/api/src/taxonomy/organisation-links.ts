import { and, eq, isNull, type SQL } from "drizzle-orm";
import {
  type DrizzleHandle,
  eventOrganisations,
  projectOrganisations,
} from "@ds/db";

// 032 EARS-17 / EARS-30 — the active links of an organisation, in any role: the
// row condition, and one organisation's links as a subquery. Whether the
// project or the event is public is the reader's condition.

type Db = DrizzleHandle["db"];

export const activeProjectOrganisationLink: SQL = and(
  eq(projectOrganisations.status, "active"),
  isNull(projectOrganisations.deletedAt),
)!;

export const activeEventOrganisationLink: SQL = and(
  eq(eventOrganisations.status, "active"),
  isNull(eventOrganisations.deletedAt),
)!;

export function projectIdsOfOrganisation(db: Db, organisationId: string) {
  return db
    .select({ id: projectOrganisations.projectId })
    .from(projectOrganisations)
    .where(
      and(
        eq(projectOrganisations.organisationId, organisationId),
        activeProjectOrganisationLink,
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
        activeEventOrganisationLink,
      ),
    );
}
