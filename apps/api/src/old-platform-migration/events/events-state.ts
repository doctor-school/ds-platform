import type pg from "pg";

import {
  readAuthorship,
  readCarriedTo,
  type Authorship,
} from "../authorship.js";
import { ImportRefusal } from "../import-run.js";
import type { PartnershipLevelRow } from "../projects/partnership-level.js";
import { readCarried } from "../source-traces.js";
import type {
  DsState,
  EventState,
  KindRow,
  OrganisationLinkState,
  OrganisationRow,
  ProjectLinkState,
  ProjectRow,
  RecordingState,
  Role,
  SpecialtyLinkState,
} from "./events-plan.js";

/** The columns the plan compares, by their field names in it. */
const FIELDS = {
  events: {
    title: "title",
    school: "school",
    starts_at: "startsAt",
    duration_min: "durationMin",
    description: "description",
    venue: "venue",
    participation_format: "participationFormat",
    kind_id: "kindId",
    state: "state",
  },
  event_projects: {},
  event_organisations: {
    partnership_level_id: "partnershipLevelId",
    note: "note",
  },
  event_specialties: {},
  event_recordings: {
    provider: "provider",
    embed_ref: "embedRef",
    duration_sec: "durationSec",
    status: "status",
  },
} as const satisfies Record<string, Record<string, string>>;

const ROLES = [
  "investor",
  "professional-association",
] as const satisfies readonly Role[];

/** The names of the specialty book: a list of titles is split by them. */
export async function readSpecialtyNames(
  client: pg.ClientBase,
): Promise<string[]> {
  const { rows } = await client.query<{ name: string }>(
    `SELECT name FROM specialties_minzdrav`,
  );
  return rows.map((r) => r.name);
}

/** The stored rows the plan reads and what earlier runs carried. */
export async function readDsState(client: pg.ClientBase): Promise<{
  readonly roleIds: Readonly<Record<Role, string>>;
  readonly state: DsState;
}> {
  const rowsOf = async <R>(text: string, values: unknown[] = []) =>
    (await client.query(text, values)).rows as R[];
  /** With who wrote each row. */
  const own = async <R extends Authorship & { readonly id: string }>(
    table: keyof typeof FIELDS,
    text: string,
    values: unknown[] = [],
  ): Promise<R[]> => {
    const rows = await rowsOf<Omit<R, keyof Authorship> & { id: string }>(
      text,
      values,
    );
    const wrote = await readAuthorship(client, table, FIELDS[table]);
    return rows.map((r) => ({ ...r, ...wrote(r.id) }) as unknown as R);
  };

  const roles = await rowsOf<{ slug: Role; id: string }>(
    `SELECT slug, id FROM organisation_roles
      WHERE slug = ANY($1::text[]) AND status = 'active'`,
    [ROLES],
  );
  const roleIds = Object.fromEntries(
    roles.map((r) => [r.slug, r.id]),
  ) as Record<Role, string>;
  for (const slug of ROLES)
    if (roleIds[slug] === undefined)
      throw new ImportRefusal(`the organisation role «${slug}» is not active`);

  const events = await own<EventState>(
    "events",
    `SELECT id, slug, title, school, starts_at AS "startsAt",
            duration_min AS "durationMin", description, venue,
            participation_format AS "participationFormat", kind_id AS "kindId",
            state, audience, version, record_status = 'retired' AS retired
       FROM events`,
  );
  const carriedEvents = await readCarriedTo(client, "events", events);
  const ids = [
    [...new Set([...carriedEvents.values()].map((c) => c.targetId))],
  ];

  const organisations = await rowsOf<{
    id: string;
    retired: boolean;
    roles: string[];
  }>(
    `SELECT o.id, o.status = 'retired' AS retired,
            coalesce(array_agg(r.slug) FILTER (WHERE r.id IS NOT NULL), '{}') AS roles
       FROM organisations o
       LEFT JOIN organisation_role_assignments a ON a.organisation_id = o.id
       LEFT JOIN organisation_roles r ON r.id = a.role_id
      GROUP BY o.id`,
  );
  const projects = await rowsOf<ProjectRow>(
    `SELECT id, title, status = 'retired' AS retired FROM projects`,
  );
  const organisationLinks = await own<OrganisationLinkState>(
    "event_organisations",
    `SELECT id, event_id AS "eventId", organisation_id AS "organisationId",
            partnership_level_id AS "partnershipLevelId", note, version,
            is_primary AS "isPrimary", status = 'active' AS active
       FROM event_organisations WHERE event_id = ANY($1::uuid[])`,
    ids,
  );
  // A decided title without a target the event can have reads as undecided.
  const values = await rowsOf<{
    domain: "specialty" | "association";
    title: string;
    key: string;
    id: string | null;
  }>(
    `SELECT v.domain, v.source_value AS title, v.normalised_key AS key,
            coalesce(s.id, o.id) AS id
       FROM value_crosswalk v
       LEFT JOIN specialties_minzdrav s
         ON v.domain = 'specialty' AND s.id = v.target_id AND NOT s.is_other
        AND v.review_status IN ('auto-applied', 'confirmed')
       LEFT JOIN organisations o
         ON v.domain = 'association' AND o.id = v.target_id
        AND v.review_status IN ('auto-applied', 'confirmed')
      WHERE v.domain IN ('specialty', 'association')`,
  );
  const book = (domain: "specialty" | "association", by: "title" | "key") =>
    new Map(
      values.filter((v) => v.domain === domain).map((v) => [v[by], v.id]),
    );

  return {
    roleIds,
    state: {
      events,
      kinds: await rowsOf<KindRow>(
        `SELECT id, slug, title, allowed_formats::text[] AS "allowedFormats", status
           FROM event_kinds ORDER BY id`,
      ),
      projects,
      organisations: organisations.map((o): OrganisationRow => ({
        ...o,
        roles: new Set(o.roles),
      })),
      levels: await rowsOf<PartnershipLevelRow>(
        `SELECT id, slug, title FROM partnership_levels WHERE status = 'active'`,
      ),
      specialties: book("specialty", "title"),
      associations: book("association", "title"),
      associationKeys: book("association", "key"),
      projectLinks: await own<ProjectLinkState>(
        "event_projects",
        `SELECT id, event_id AS "eventId", project_id AS "projectId",
                status = 'active' AS active
           FROM event_projects WHERE event_id = ANY($1::uuid[])`,
        ids,
      ),
      organisationLinks,
      specialtyLinks: await own<SpecialtyLinkState>(
        "event_specialties",
        `SELECT id, event_id AS "eventId", specialty_id AS "specialtyId",
                is_primary AS "isPrimary", position, status = 'active' AS active
           FROM event_specialties WHERE event_id = ANY($1::uuid[])`,
        ids,
      ),
      recordings: await own<RecordingState>(
        "event_recordings",
        `SELECT id, event_id AS "eventId", kind, provider, embed_ref AS "embedRef",
                duration_sec AS "durationSec", status, version,
                first_published_at AS "firstPublishedAt",
                deleted_at IS NULL AS active
           FROM event_recordings WHERE event_id = ANY($1::uuid[])`,
        ids,
      ),
      carried: {
        events: carriedEvents,
        projects: await readCarriedTo(client, "projects", projects),
        organisations: await readCarriedTo(
          client,
          "organisations",
          organisations,
        ),
        eventOrganisations: await readCarriedTo(
          client,
          "event_organisations",
          organisationLinks,
        ),
        projectOrganisations: await readCarried(
          client,
          "project_organisations",
        ),
      },
    },
  };
}
