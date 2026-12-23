import { randomUUID } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import { applications } from "@ds/db";
import type pg from "pg";

import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import { readAccountMatcher } from "../account-match.js";
import { ImportRefusal, runImport, type ImportOptions } from "../import-run.js";
import { readCarried, writeTraces } from "../source-traces.js";
import { buildRequests, readRawRequests } from "./request-records.js";
import {
  planRequests,
  type CarriedRequest,
  type RequestsPlan,
} from "./requests-plan.js";
import { requestsReport, type RequestsReport } from "./requests-report.js";

export const REQUESTS_COMMAND = "old-platform:requests";
/** Rows of one INSERT: about 15 parameters each. */
const INSERT_ROWS = 500;

/**
 * #4613 — the old support requests → `applications` of the kind `support`. One
 * transaction (`runImport`); no notice is sent. The same input a second time
 * writes nothing.
 */
@Injectable()
export class OldPlatformRequests {
  // Explicit @Inject token — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(@Inject(DRIZZLE_POOL) private readonly pool: pg.Pool) {}

  /** A throw means nothing was written. */
  run({ rawPrefix, dryRun }: ImportOptions): Promise<RequestsReport> {
    return runImport(
      this.pool,
      REQUESTS_COMMAND,
      dryRun,
      async (client, tx) => {
        const plan = planRequests({
          requests: buildRequests(await readRawRequests(client, rawPrefix)),
          accounts: await readAccountMatcher(client, {
            system: "bubble",
            entity: "users",
          }),
          carried: await carriedRequests(client),
        });
        if (!dryRun) {
          const rows = plan.rows.map((r) => ({ ...r, id: randomUUID() }));
          for (let i = 0; i < rows.length; i += INSERT_ROWS)
            await tx
              .insert(applications)
              .values(
                rows
                  .slice(i, i + INSERT_ROWS)
                  .map(({ id, values }) => ({ ...values, id })),
              );
          await setApplicants(client, plan.applicants);
          await writeTraces(
            client,
            "applications",
            rows.map((r) => ({ record: r.request, targetId: r.id })),
            plan.touched,
          );
        }
        return requestsReport(plan, dryRun);
      },
    );
  }
}

/** What earlier runs carried, with the state of the application now. */
async function carriedRequests(
  client: pg.ClientBase,
): Promise<Map<string, CarriedRequest>> {
  const carried = await readCarried(client, "applications");
  const { rows } = await client.query<{
    id: string;
    applicantUserId: string | null;
    erased: boolean;
  }>(
    `SELECT id, applicant_user_id AS "applicantUserId",
            pd_erased_at IS NOT NULL AS erased
       FROM applications
      WHERE kind = 'support'`,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const found = new Map<string, CarriedRequest>();
  for (const [key, c] of carried) {
    const row = byId.get(c.targetId);
    if (row !== undefined) found.set(key, { ...c, ...row });
  }
  if (found.size < carried.size)
    throw new ImportRefusal(
      `${carried.size - found.size} crosswalk row(s) point at no support request`,
    );
  return found;
}

async function setApplicants(
  client: pg.ClientBase,
  applicants: RequestsPlan["applicants"],
): Promise<void> {
  if (applicants.length === 0) return;
  await client.query(
    `UPDATE applications a
        SET applicant_user_id = s.person, version = a.version + 1
       FROM unnest($1::uuid[], $2::uuid[]) AS s(id, person)
      WHERE a.id = s.id AND a.applicant_user_id IS NULL AND a.pd_erased_at IS NULL`,
    [applicants.map((a) => a.applicationId), applicants.map((a) => a.userId)],
  );
}
