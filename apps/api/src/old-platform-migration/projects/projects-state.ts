import type pg from "pg";

import {
  readAuthorship,
  readCarriedTo,
  type Authorship,
} from "../row-history.js";
import { ImportRefusal } from "../import-run.js";
import type { PartnershipLevelRow } from "./partnership-level.js";
import type {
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
  const wrote = {
    organisations: await readAuthorship(
      client,
      "organisations",
      FIELDS.organisations,
    ),
    projects: await readAuthorship(client, "projects", FIELDS.projects),
    links: await readAuthorship(
      client,
      "project_organisations",
      FIELDS.project_organisations,
    ),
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
        organisations: await readCarriedTo(
          client,
          "organisations",
          organisations.rows,
        ),
        projects: await readCarriedTo(client, "projects", projects.rows),
        links: await readCarriedTo(client, "project_organisations", links.rows),
        levels: await readCarriedTo(
          client,
          "partnership_levels",
          allLevels.rows,
        ),
      },
    },
  };
}
