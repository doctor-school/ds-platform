import type pg from "pg";

import { readAuthorships, readCarriedTo } from "../row-history.js";
import type {
  ExpertRow,
  OrganisationRow,
  PublishState,
} from "./publish-plan.js";

const STATUS = { status: "status" } as const;
type History = "made" | "statusEdited";

/** The stored experts and organisations, which of them the import carried, and who moved them. */
export async function readPublishState(
  client: pg.ClientBase,
): Promise<PublishState> {
  const wrote = await readAuthorships(client, {
    experts: STATUS,
    organisations: STATUS,
  });
  const withHistory = <R extends { readonly id: string }>(
    table: "experts" | "organisations",
    rows: readonly R[],
  ) =>
    rows.map((r) => {
      const { made, edited } = wrote(table, r.id);
      return { ...r, made, statusEdited: edited.has("status") };
    });

  const experts = await client.query<Omit<ExpertRow, History>>(
    `SELECT id, version, status, family_name AS "familyName", given_name AS "givenName",
            patronymic, professional_role AS "professionalRole", credentials,
            first_published_at IS NOT NULL AS "publishedBefore",
            content_removed_at IS NOT NULL AS "contentRemoved"
       FROM experts`,
  );
  const organisations = await client.query<Omit<OrganisationRow, History>>(
    `SELECT o.id, o.version, o.status,
            o.first_published_at IS NOT NULL AS "publishedBefore",
            coalesce((SELECT jsonb_agg(jsonb_build_object('status', r.status))
                        FROM organisation_role_assignments a
                        JOIN organisation_roles r ON r.id = a.role_id
                       WHERE a.organisation_id = o.id), '[]') AS roles
       FROM organisations o`,
  );
  const undecided = await client.query<{ id: string }>(
    `SELECT unnest(ARRAY[left_id, right_id]) AS id
       FROM merge_candidates
      WHERE entity = 'expert' AND status = 'queued'`,
  );
  const carriedTo = async (
    table: string,
    rows: readonly { readonly id: string }[],
  ) =>
    new Set(
      [...(await readCarriedTo(client, table, rows)).values()].map(
        (c) => c.targetId,
      ),
    );
  return {
    experts: withHistory("experts", experts.rows),
    carriedExperts: await carriedTo("experts", experts.rows),
    undecided: new Set(undecided.rows.map((r) => r.id)),
    organisations: withHistory("organisations", organisations.rows),
    carriedOrganisations: await carriedTo("organisations", organisations.rows),
  };
}
