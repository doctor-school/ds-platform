import type pg from "pg";

import { ImportRefusal } from "../import-run.js";
import { readCarried, type Carried } from "../source-traces.js";
import type { PartnershipLevelRow } from "./partnership-level.js";
import type {
  Authorship,
  DsState,
  OrganisationState,
  ProjectLinkState,
  ProjectState,
} from "./projects-plan.js";

/** The slug of the role every old partner has: a permanent row of migration 0054. */
const INVESTOR = "investor";

/** The columns the plan compares, by their field names in it. */
const FIELDS = {
  organisations: {
    title: "title",
    description: "description",
    website_url: "websiteUrl",
  },
  projects: { title: "title", description: "description", stage: "stage" },
  project_organisations: {
    partnership_level_id: "partnershipLevelId",
    note: "note",
  },
} as const satisfies Record<string, Record<string, string>>;

/**
 * Who wrote the rows of a table. The trigger of the audit ledger records an
 * insert with all its columns and an update with the changed ones, whoever made
 * it; the writes of an import have the source «migration».
 */
async function authorship(
  client: pg.ClientBase,
  table: keyof typeof FIELDS,
): Promise<(id: string) => Authorship> {
  const { rows } = await client.query<{
    id: string;
    made: boolean;
    edited: string[];
  }>(
    `SELECT l.metadata->'pk'->>'id' AS id,
            bool_or(l.event_type = $1 AND l.metadata->>'source' = 'migration') AS made,
            coalesce(array_agg(DISTINCT d.name) FILTER (
              WHERE l.event_type = $2 AND l.metadata->>'source' <> 'migration'
                AND d.name IS NOT NULL), '{}') AS edited
       FROM audit_ledger l
       LEFT JOIN LATERAL jsonb_object_keys(l.metadata->'diff') AS d(name) ON true
      WHERE l.event_type IN ($1, $2)
      GROUP BY 1`,
    [`data.${table}.insert`, `data.${table}.update`],
  );
  const fields: Readonly<Record<string, string>> = FIELDS[table];
  const byId = new Map(
    rows.map((r) => [
      r.id,
      {
        made: r.made,
        edited: new Set(r.edited.flatMap((c) => fields[c] ?? [])),
      },
    ]),
  );
  const nobody: Authorship = { made: false, edited: new Set() };
  return (id) => byId.get(id) ?? nobody;
}

/** The stored rows the plan reads and what earlier runs carried. */
export async function readDsState(
  client: pg.ClientBase,
): Promise<{ readonly investorRoleId: string; readonly state: DsState }> {
  const role = await client.query<{ id: string }>(
    `SELECT id FROM organisation_roles WHERE slug = $1 AND status = 'active'`,
    [INVESTOR],
  );
  const investorRoleId = role.rows[0]?.id;
  if (investorRoleId === undefined)
    throw new ImportRefusal(
      `the organisation role «${INVESTOR}» is not active`,
    );

  const organisations = await client.query<
    Omit<OrganisationState, keyof Authorship>
  >(
    `SELECT o.id, o.title, o.description, o.website_url AS "websiteUrl",
            o.status, o.version, o.created_at AS "createdAt",
            EXISTS (SELECT 1 FROM organisation_role_assignments a
                     WHERE a.organisation_id = o.id AND a.role_id = $1) AS investor
       FROM organisations o`,
    [investorRoleId],
  );
  const projects = await client.query<Omit<ProjectState, keyof Authorship>>(
    `SELECT id, title, description, stage, status, version FROM projects`,
  );
  const links = await client.query<Omit<ProjectLinkState, keyof Authorship>>(
    `SELECT id, project_id AS "projectId", organisation_id AS "organisationId",
            partnership_level_id AS "partnershipLevelId", note, status, version
       FROM project_organisations`,
  );
  const levels = await client.query<PartnershipLevelRow>(
    `SELECT id, slug, title FROM partnership_levels WHERE status = 'active'`,
  );
  const allLevels = await client.query<{ id: string }>(
    `SELECT id FROM partnership_levels`,
  );
  const carriedTo = async (
    table: string,
    rows: readonly { readonly id: string }[],
  ): Promise<ReadonlyMap<string, Carried>> => {
    const known = new Set(rows.map((r) => r.id));
    const carried = await readCarried(client, table);
    const lost = [...carried.values()].filter((c) => !known.has(c.targetId));
    if (lost.length > 0)
      throw new ImportRefusal(
        `${lost.length} crosswalk row(s) point at no row of ${table}`,
      );
    return carried;
  };
  const wrote = {
    organisations: await authorship(client, "organisations"),
    projects: await authorship(client, "projects"),
    links: await authorship(client, "project_organisations"),
  };
  return {
    investorRoleId,
    state: {
      organisations: organisations.rows.map((r) => ({
        ...r,
        ...wrote.organisations(r.id),
      })),
      projects: projects.rows.map((r) => ({ ...r, ...wrote.projects(r.id) })),
      links: links.rows.map((r) => ({ ...r, ...wrote.links(r.id) })),
      levels: levels.rows,
      carried: {
        organisations: await carriedTo("organisations", organisations.rows),
        projects: await carriedTo("projects", projects.rows),
        links: await carriedTo("project_organisations", links.rows),
        levels: await carriedTo("partnership_levels", allLevels.rows),
      },
    },
  };
}
