import { Inject, Injectable } from "@nestjs/common";
import type { DrizzleHandle } from "@ds/db";
import { expertDisplayName } from "@ds/schemas";
import { drizzle } from "drizzle-orm/node-postgres";
import type pg from "pg";

import { auditContextStore } from "../../audit/audit-context.js";
import {
  withRequestAuditContext,
  type AuditedTransaction,
} from "../../audit/audit-context.tx.js";
import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import { ExpertsRepository } from "../../taxonomy/experts.repository.js";
import {
  allocateTaxonomySlug,
  taxonomySlugBase,
} from "../../taxonomy/taxonomy-slug.js";
import { queuePairs } from "../cleansing/merge-candidates.js";
import { mergeSurvivors } from "../merge-survivors.js";
import { BULK_STATEMENT_TIMEOUT } from "../people/people-state.js";
import {
  buildSpeakers,
  readRawSpeakers,
  SpeakersRefusal,
} from "./speaker-records.js";
import {
  planSpeakers,
  type ExpertRow,
  type PlanInput,
  type SpeakersPlan,
  type TargetPlan,
} from "./speakers-plan.js";
import { speakersReport, type SpeakersReport } from "./speakers-report.js";

export interface SpeakersRunOptions {
  /** Raw schema prefix: `raw_` reads `raw_bubble` / `raw_directual`. */
  readonly rawPrefix: string;
  /** Report the changes; write nothing. */
  readonly dryRun: boolean;
}

/** One writing run at a time: a transaction advisory lock on this name. */
export const SPEAKERS_LOCK = "old-platform:speakers";
/** `merge_candidates.first_seen_run`. */
const RUN = "old-platform:speakers";

/**
 * #4611 — the speakers import: old speakers → experts and their account links.
 * One REPEATABLE READ transaction reads, plans and writes everything, so a run
 * is whole or leaves nothing; a row it writes, changed by somebody meanwhile, fails
 * it with a serialization error, and it is run again. The same input a second
 * time writes nothing.
 */
@Injectable()
export class OldPlatformSpeakers {
  // Explicit @Inject tokens — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(
    @Inject(DRIZZLE_POOL) private readonly pool: pg.Pool,
    @Inject(ExpertsRepository) private readonly experts: ExpertsRepository,
  ) {}

  /** A throw means nothing was written. */
  async run({
    rawPrefix,
    dryRun,
  }: SpeakersRunOptions): Promise<SpeakersReport> {
    const client = await this.pool.connect();
    let broken = false;
    // Without a listener a dropped connection ends the process.
    const onError = () => (broken = true);
    client.on("error", onError);
    try {
      // The repository and the plain SQL of the migration share one transaction.
      const db = drizzle(client) as unknown as DrizzleHandle["db"];
      return await auditContextStore.run(
        { actorSub: null, source: "migration" },
        () =>
          withRequestAuditContext(
            db,
            (tx) => this.execute(client, tx, rawPrefix, dryRun),
            {
              isolationLevel: "repeatable read",
              accessMode: dryRun ? "read only" : "read write",
            },
          ),
      );
    } finally {
      client.off("error", onError);
      client.release(broken);
    }
  }

  private async execute(
    client: pg.ClientBase,
    tx: AuditedTransaction,
    rawPrefix: string,
    dryRun: boolean,
  ): Promise<SpeakersReport> {
    if (!dryRun) {
      const { rows } = await client.query<{ taken: boolean }>(
        `SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS taken`,
        [SPEAKERS_LOCK],
      );
      if (!rows[0]!.taken)
        throw new SpeakersRefusal("another speakers import is running");
    }
    await client.query(
      `SET LOCAL statement_timeout = '${BULK_STATEMENT_TIMEOUT}'`,
    );
    const speakers = buildSpeakers(await readRawSpeakers(client, rawPrefix));
    const plan = planSpeakers({ speakers, ...(await dsState(client)) });
    const read = { speakers: speakers.length };
    return speakersReport(
      read,
      plan,
      dryRun,
      dryRun
        ? { pairs: await newPairs(client, plan) }
        : await this.write(client, tx, plan),
    );
  }

  private async write(
    client: pg.ClientBase,
    tx: AuditedTransaction,
    plan: SpeakersPlan,
  ) {
    const ids: string[] = [];
    const expertOf = new Map<string, string>();
    for (const t of plan.targets) {
      const id = await this.writeExpert(tx, t);
      ids.push(id);
      for (const s of t.traces) expertOf.set(s.id, id);
    }
    const traces = plan.targets.flatMap((t) => t.traces);
    await client.query(
      `INSERT INTO migration_crosswalk
         (source_system, source_entity, source_id, target_table, target_id,
          source_modified_at, first_run_at, last_run_at)
       SELECT 'bubble', 'speakers', s.id, 'experts', s.expert, s.modified, now(), now()
         FROM unnest($1::text[], $2::uuid[], $3::timestamptz[]) AS s(id, expert, modified)`,
      [
        traces.map((s) => s.id),
        traces.map((s) => expertOf.get(s.id)!),
        traces.map((s) => s.modifiedAt),
      ],
    );
    await client.query(
      `UPDATE migration_crosswalk c
          SET source_modified_at = s.modified, last_run_at = now()
         FROM unnest($1::text[], $2::timestamptz[]) AS s(id, modified)
        WHERE c.source_system = 'bubble' AND c.source_entity = 'speakers'
          AND c.source_id = s.id`,
      [plan.touched.map((s) => s.id), plan.touched.map((s) => s.modifiedAt)],
    );
    const pairs = await queuePairs(
      client,
      "expert",
      plan.pairs.map(({ a, b, ...reason }) => {
        const [x, y] = [ids[a]!, ids[b]!];
        return { ...reason, a: x < y ? x : y, b: x < y ? y : x };
      }),
      RUN,
    );
    return { pairs, expertOf };
  }

  /** The draft made, or the missing fields and the link written. Returns the expert's id. */
  private async writeExpert(
    tx: AuditedTransaction,
    t: TargetPlan,
  ): Promise<string> {
    if (t.link !== null) {
      const link = await this.experts.lockUserAndFindOwner(
        tx,
        t.link,
        t.expert?.id,
      );
      if (!link.exists || link.owned)
        throw new SpeakersRefusal("an account is gone or already linked");
    }
    if (t.expert === null) {
      const name = {
        familyName: t.name!.surname,
        givenName: t.name!.given,
        patronymic: t.name!.patronymic || null,
      };
      const base = taxonomySlugBase(expertDisplayName(name)!, "expert");
      await this.experts.lockSlugSequence(tx, base);
      const slug = await allocateTaxonomySlug(base, "expert", (candidate) =>
        this.experts.slugTaken(tx, candidate),
      );
      const row = await this.experts.insert(tx, {
        slug,
        ...name,
        userId: t.link,
        professionalRole: null,
        credentials: t.credentials,
        affiliation: null,
        bio: null,
        photoRef: null,
        photoFileId: null,
        ...(t.createdAt === null ? {} : { createdAt: t.createdAt }),
        ...(t.updatedAt === null ? {} : { updatedAt: t.updatedAt }),
      });
      return row.id;
    }
    const { id, version } = t.expert;
    const patch = {
      ...t.fill,
      ...(t.link === null ? {} : { userId: t.link }),
    };
    if (
      Object.keys(patch).length > 0 &&
      (await this.experts.updateVersioned(tx, id, version, patch)) === null
    )
      throw new SpeakersRefusal("an expert changed during the run");
    return id;
  }
}

/** The experts, the accounts of the old users and what earlier runs wrote. */
async function dsState(
  client: pg.ClientBase,
): Promise<Omit<PlanInput, "speakers">> {
  const account = await mergeSurvivors(client, "person");
  const survivor = await mergeSurvivors(client, "expert");
  const experts = await client.query<ExpertRow>(
    `SELECT id, family_name AS "familyName", given_name AS "givenName",
            patronymic, credentials, status, version, user_id AS "accountId"
       FROM experts`,
  );
  const users = await client.query<{
    id: string;
    surname: string;
    given: string;
    open: boolean;
  }>(
    `SELECT id, coalesce(surname, '') AS surname,
            coalesce(first_name, '') AS given,
            (record_status = 'active' AND deactivated_at IS NULL) AS open
       FROM users`,
  );
  const userById = new Map(users.rows.map((u) => [u.id, u]));
  const crosswalk = await client.query<{
    entity: string;
    source: string;
    target: string;
    modifiedAt: Date | null;
  }>(
    `SELECT source_entity AS entity, source_id AS source, target_id AS target,
            source_modified_at AS "modifiedAt"
       FROM migration_crosswalk
      WHERE source_system = 'bubble'
        AND ((source_entity = 'users' AND target_table = 'users')
          OR (source_entity = 'speakers' AND target_table = 'experts'))`,
  );
  const accounts = new Map<
    string,
    NonNullable<ReturnType<typeof userById.get>>
  >();
  const carried = new Map<
    string,
    { expertId: string; modifiedAt: Date | null }
  >();
  const known = new Set(experts.rows.map((e) => e.id));
  let lost = 0;
  for (const r of crosswalk.rows)
    if (r.entity === "users") {
      const user = userById.get(account(r.target));
      if (user !== undefined) accounts.set(r.source, user);
    } else {
      const expertId = survivor(r.target);
      if (!known.has(expertId)) lost++;
      carried.set(r.source, { expertId, modifiedAt: r.modifiedAt });
    }
  if (lost > 0)
    throw new SpeakersRefusal(
      `${lost} crosswalk rows of speakers point at no expert`,
    );
  // Every state of a row is in the ledger: the trigger writes an insert with
  // all its columns and an update with the changed ones, whoever made it.
  const linked = await client.query<{ id: string }>(
    `SELECT DISTINCT metadata->'pk'->>'id' AS id
       FROM audit_ledger
      WHERE event_type IN ('data.experts.insert', 'data.experts.update')
        AND (metadata->'diff'->'user_id'->>'new' IS NOT NULL
          OR metadata->'diff'->'user_id'->>'old' IS NOT NULL)`,
  );
  return {
    accounts,
    experts: experts.rows.map((e) => ({
      ...e,
      accountId: e.accountId === null ? null : account(e.accountId),
    })),
    carried,
    linkedBefore: new Set(linked.rows.map((r) => r.id)),
  };
}

/** The pairs of the plan the register does not hold; a new draft has none there. */
async function newPairs(
  client: pg.ClientBase,
  plan: SpeakersPlan,
): Promise<number> {
  const { rows } = await client.query<{ a: string; b: string }>(
    `SELECT left_id AS a, right_id AS b
       FROM merge_candidates WHERE entity = 'expert'`,
  );
  const held = new Set(rows.flatMap(({ a, b }) => [`${a} ${b}`, `${b} ${a}`]));
  return plan.pairs.filter((p) => {
    const [x, y] = [plan.targets[p.a]!.expert, plan.targets[p.b]!.expert];
    return x === null || y === null || !held.has(`${x.id} ${y.id}`);
  }).length;
}
