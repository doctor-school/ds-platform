import { Inject, Injectable } from "@nestjs/common";
import type pg from "pg";

import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import type { PeopleRule } from "../cleansing/people-level.js";
import { listDictionary } from "../cleansing/reference-level.js";
import {
  planPeople,
  type AccountRow,
  type PeoplePlan,
  type PlanInput,
} from "./people-plan.js";
import { peopleReport, type PeopleReport } from "./people-report.js";
import { readRawPeople } from "./raw-people.js";
import {
  buildSourceRecords,
  byCodeUnit,
  type RawPeople,
  type ReferenceLinks,
  type SourceRecords,
} from "./source-records.js";

export interface PeopleRunOptions {
  /** Raw schema prefix: `raw_` reads `raw_bubble` / `raw_directual`. */
  readonly rawPrefix: string;
}

/**
 * #4490 — the people import's planning run: reads the raw people, the value
 * crosswalk and the accounts already in DS in one READ ONLY snapshot, groups
 * the source records into persons and reports the plan. It writes nothing;
 * the writes are PR B2 of the Issue.
 */
@Injectable()
export class OldPlatformPeople {
  // Explicit @Inject token — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(@Inject(DRIZZLE_POOL) private readonly pool: pg.Pool) {}

  async dryRun(options: PeopleRunOptions): Promise<PeopleReport> {
    const { source, plan } = await this.plan(options);
    return peopleReport(source, plan, true);
  }

  async plan(
    options: PeopleRunOptions,
  ): Promise<{ source: SourceRecords; plan: PeoplePlan }> {
    const { source, ds } = await this.read(options.rawPrefix);
    return { source, plan: planPeople({ ...ds, records: source.records }) };
  }

  /**
   * Everything the plan needs, from one snapshot. The raw rows stay inside:
   * they are free again before the matching, the memory peak of the run.
   */
  private async read(prefix: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const raw = await readRawPeople(client, prefix);
      const links = await this.links(client, raw);
      const ds = await this.dsState(client);
      await client.query("COMMIT");
      return { source: buildSourceRecords(raw, links), ds };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  private async links(
    client: pg.ClientBase,
    raw: RawPeople,
  ): Promise<ReferenceLinks> {
    const { rows } = await client.query<{
      domain: "settlement" | "specialty";
      source_value: string;
      target_id: string;
    }>(
      `SELECT domain, source_value, target_id
         FROM value_crosswalk
        WHERE domain IN ('settlement', 'specialty')
          AND review_status IN ('auto-applied', 'confirmed')
          AND target_id IS NOT NULL`,
    );
    const of = (domain: string) =>
      new Map(
        rows
          .filter((r) => r.domain === domain)
          .map((r) => [r.source_value, r.target_id]),
      );
    // The same titles the cleansing run splits a specialty list on.
    const book = await client.query<{ name: string }>(
      `SELECT name FROM specialties_minzdrav`,
    );
    const titles = [
      ...raw.specialities.map((r) => r["title"] ?? ""),
      ...book.rows.map((r) => r.name),
    ];
    return {
      settlements: of("settlement"),
      specialties: of("specialty"),
      specialtyTitles: listDictionary([...new Set(titles)].sort(byCodeUnit)),
    };
  }

  private async dsState(
    client: pg.ClientBase,
  ): Promise<Omit<PlanInput, "records">> {
    const accounts = await client.query<AccountRow>(
      `SELECT id, email::text AS email, phone,
              email_verified AS "emailVerified",
              phone_verified AS "phoneVerified",
              display_name AS "displayName",
              birth_date::text AS "birthDate",
              (record_status = 'active' AND deactivated_at IS NULL) AS active
         FROM users
        ORDER BY id`,
    );
    // The crosswalk keeps the row a record became; an active merge leads from
    // it to the account that stands now (`PeopleMerge.resolvePerson`).
    const merges = await client.query<{ merged: string; survivor: string }>(
      `SELECT merged_id AS merged, survivor_id AS survivor
         FROM merge_log
        WHERE entity = 'person' AND undone_at IS NULL`,
    );
    const survivorOf = new Map(merges.rows.map((r) => [r.merged, r.survivor]));
    const standing = (userId: string) => {
      const seen = new Set<string>();
      let id = userId;
      while (survivorOf.has(id) && !seen.has(id)) {
        seen.add(id);
        id = survivorOf.get(id)!;
      }
      return id;
    };
    const crosswalk = await client.query<{ record: string; user: string }>(
      `SELECT source_system::text || ':' || source_entity || ':' || source_id AS record,
              target_id AS "user"
         FROM migration_crosswalk
        WHERE target_table = 'users'`,
    );
    const undone = await client.query<{
      survivorId: string;
      mergedId: string;
      rule: PeopleRule;
      confidence: number;
    }>(
      `SELECT survivor_id AS "survivorId", merged_id AS "mergedId", rule,
              confidence::float8 AS confidence
         FROM merge_log
        WHERE entity = 'person' AND undone_at IS NOT NULL
        ORDER BY id`,
    );
    const rejected = await client.query<{ a: string; b: string }>(
      `SELECT left_id AS a, right_id AS b
         FROM merge_candidates
        WHERE entity = 'person' AND status = 'rejected'
        ORDER BY id`,
    );
    return {
      accounts: accounts.rows,
      crosswalk: new Map(
        crosswalk.rows.map((r) => [r.record, standing(r.user)]),
      ),
      undoneMerges: undone.rows,
      rejectedPairs: rejected.rows,
    };
  }
}
