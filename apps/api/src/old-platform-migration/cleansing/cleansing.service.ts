import { SEED_ORGANISATION_ROLES, specialtyIdentityName } from "@ds/db";
import { Inject, Injectable } from "@nestjs/common";
import type pg from "pg";

import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import { BULK_STATEMENT_TIMEOUT } from "../people/people-state.js";
import {
  associationsByKey,
  type AssociationOrganisation,
} from "./association-book.js";
import { CLEANSING_FEEDS, feedName, type CleansingFeed } from "./feeds.js";
import {
  CROSSWALK_DOMAINS,
  SIMILARITY_THRESHOLD,
  decideAssociation,
  decideMedOrganisation,
  decidePosition,
  decideReference,
  decideSettlement,
  domainKey,
  listDictionary,
  planRow,
  positionValue,
  splitList,
  type CrosswalkDomain,
  type CrosswalkFields,
  type Decision,
  type DomainKey,
  type ListDictionary,
  type MatchOutcome,
  type MedOrganisationCandidate,
  type ReferenceCandidate,
  type RowPlan,
  type SimilarCandidate,
} from "./reference-level.js";

/**
 * #4604 ADR-0016 design §2.20 — the cleansing run over the raw layer: every
 * feed's distinct values → value rules → normalised key → match → upsert of
 * `value_crosswalk` on `(domain, source_value)`, a reviewer's `confirmed` /
 * `rejected` row never overwritten. Raw is only read. One transaction; a dry
 * run rolls it back. The report carries counts and rule ids only.
 */
export interface CleansingFeedReport {
  readonly feed: string;
  readonly domain: CrosswalkDomain;
  /** Non-empty cells read. */
  readonly cells: number;
  /** Values the cells hold (a list cell holds several). */
  readonly values: number;
  /** Of `values`: items a known comma-bearing title kept whole (list feeds; 0 otherwise). */
  readonly dictionaryItems: number;
}

export interface CleansingDomainReport {
  /** Distinct source values. */
  readonly distinct: number;
  /** Distinct non-empty normalised keys. */
  readonly groups: number;
  readonly autoApplied: number;
  readonly queued: number;
  /** The run's decision per distinct value, reviewed rows excluded. */
  readonly outcomes: Readonly<Record<MatchOutcome, number>>;
  /** Values the run writes no row for, by reason. */
  readonly dropped: { readonly serviceJunk: number };
  /** Rows a reviewer decided; the run leaves them as they are. */
  readonly reviewed: { readonly confirmed: number; readonly rejected: number };
}

export interface CleansingReport {
  readonly dryRun: boolean;
  readonly feeds: readonly CleansingFeedReport[];
  /** Per rule id: distinct (domain, source value) pairs the rule changed. */
  readonly rules: Readonly<Record<string, number>>;
  readonly domains: Readonly<Record<CrosswalkDomain, CleansingDomainReport>>;
  /** `value_crosswalk` rows inserted / updated / left equal / kept as reviewed. */
  readonly rows: {
    readonly written: number;
    readonly updated: number;
    readonly unchanged: number;
    readonly keptReviewed: number;
  };
}

export interface CleansingRunOptions {
  /** Raw schema prefix: `raw_` reads `raw_bubble` / `raw_directual`. */
  readonly rawPrefix: string;
  readonly dryRun: boolean;
}

/** The raw layer lacks a feed's table or column; nothing is written. */
export class CleansingRefusal extends Error {
  override readonly name = "CleansingRefusal";
}

type Client = pg.PoolClient;

const OUTCOMES: readonly MatchOutcome[] = [
  "exact",
  "normalised-key",
  "only-city",
  "normalised-value",
  "similarity",
  "ambiguous",
  "contradicted",
  "too-generic",
  "unmatched",
  "no-reference-book",
];

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;
const BATCH = 1000;

interface Planned {
  readonly source: string;
  readonly fields: CrosswalkFields;
  readonly plan: RowPlan;
}

@Injectable()
export class OldPlatformCleansing {
  // Explicit @Inject token — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(@Inject(DRIZZLE_POOL) private readonly pool: pg.Pool) {}

  async run(options: CleansingRunOptions): Promise<CleansingReport> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `SET LOCAL statement_timeout = '${BULK_STATEMENT_TIMEOUT}'`,
      );
      await this.assertFeeds(client, options.rawPrefix);
      const { feeds, occurrences } = await this.readFeeds(
        client,
        options.rawPrefix,
      );

      const rules = new Map<string, number>();
      const rows = { written: 0, updated: 0, unchanged: 0, keptReviewed: 0 };
      const domains = {} as Record<CrosswalkDomain, CleansingDomainReport>;
      for (const domain of CROSSWALK_DOMAINS) {
        const { report, planned } = await this.cleanseDomain(
          client,
          domain,
          occurrences.get(domain) ?? new Map(),
          rules,
        );
        domains[domain] = report;
        for (const p of planned)
          if (p.plan === "insert") rows.written++;
          else if (p.plan === "update") rows.updated++;
          else if (p.plan === "unchanged") rows.unchanged++;
          else rows.keptReviewed++;
        if (!options.dryRun) await this.write(client, domain, planned);
      }

      await client.query(options.dryRun ? "ROLLBACK" : "COMMIT");
      return {
        dryRun: options.dryRun,
        feeds,
        rules: Object.fromEntries(
          [...rules].sort(([a], [b]) => byCodeUnit(a, b)),
        ),
        domains,
        rows,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /** Every feed's table and column must exist before anything is read. */
  private async assertFeeds(client: Client, prefix: string): Promise<void> {
    const { rows } = await client.query<{ s: string; t: string; c: string }>(
      `SELECT table_schema AS s, table_name AS t, column_name AS c
         FROM information_schema.columns
        WHERE table_schema = ANY($1::text[])`,
      [[`${prefix}bubble`, `${prefix}directual`]],
    );
    const present = new Set(rows.map((r) => `${r.s}.${r.t}.${r.c}`));
    const missing = CLEANSING_FEEDS.filter(
      (f) => !present.has(`${prefix}${f.schema}.${f.table}.${f.column}`),
    );
    if (missing.length > 0)
      throw new CleansingRefusal(
        `missing raw feed column(s): ${missing.map(feedName).join(", ")}`,
      );
  }

  private async readFeeds(client: Client, prefix: string) {
    const read: { f: CleansingFeed; rows: { v: string; n: number }[] }[] = [];
    for (const f of CLEANSING_FEEDS) {
      const { rows } = await client.query<{ v: string; n: number }>(
        `SELECT ${ident(f.column)} AS v, count(*)::int AS n
           FROM ${ident(prefix + f.schema)}.${ident(f.table)}
          WHERE ${ident(f.column)} IS NOT NULL AND ${ident(f.column)} <> ''
          GROUP BY 1 ORDER BY 1`,
      );
      read.push({ f, rows });
    }
    const dictionaries = await this.listDictionaries(client, read);

    const feeds: CleansingFeedReport[] = [];
    const occurrences = new Map<CrosswalkDomain, Map<string, number>>();
    for (const { f, rows } of read) {
      const byValue = occurrences.get(f.domain) ?? new Map<string, number>();
      occurrences.set(f.domain, byValue);
      let cells = 0;
      let values = 0;
      let dictionaryItems = 0;
      for (const { v, n } of rows) {
        const { items, dictionaryItems: whole } = f.list
          ? splitList(v, dictionaries.get(f.domain))
          : { items: [v], dictionaryItems: 0 };
        cells += n;
        values += n * items.length;
        dictionaryItems += n * whole;
        for (const item of items)
          byValue.set(item, (byValue.get(item) ?? 0) + n);
      }
      feeds.push({
        feed: feedName(f),
        domain: f.domain,
        cells,
        values,
        dictionaryItems,
      });
    }
    return { feeds, occurrences };
  }

  /**
   * Per domain, the known titles a list cell is matched against before the
   * comma split: the domain's own title feeds (its non-list feeds) and, for
   * specialty, the Minzdrav book's names.
   */
  private async listDictionaries(
    client: Client,
    read: readonly { f: CleansingFeed; rows: readonly { v: string }[] }[],
  ): Promise<Map<CrosswalkDomain, ListDictionary>> {
    const titles = new Map<CrosswalkDomain, string[]>();
    for (const { f, rows } of read) {
      if (f.list) continue;
      const list = titles.get(f.domain) ?? [];
      titles.set(f.domain, list);
      list.push(...rows.map((r) => r.v));
    }
    const { rows: book } = await client.query<{ name: string }>(
      `SELECT name FROM specialties_minzdrav ORDER BY name`,
    );
    titles.set("specialty", [
      ...(titles.get("specialty") ?? []),
      ...book.map((r) => r.name),
    ]);
    return new Map(
      [...titles].map(([domain, list]) => [
        domain,
        listDictionary([...new Set(list)].sort(byCodeUnit)),
      ]),
    );
  }

  private async cleanseDomain(
    client: Client,
    domain: CrosswalkDomain,
    occurrences: ReadonlyMap<string, number>,
    rules: Map<string, number>,
  ): Promise<{ report: CleansingDomainReport; planned: Planned[] }> {
    const sources = [...occurrences.keys()].sort(byCodeUnit);
    const keyed: { source: string; k: DomainKey }[] = [];
    let serviceJunk = 0;
    for (const source of sources) {
      const k = domainKey(domain, source);
      for (const t of k.traces)
        if (t.result !== t.source)
          rules.set(t.rule, (rules.get(t.rule) ?? 0) + 1);
        else if (!rules.has(t.rule)) rules.set(t.rule, 0);
      if (k.key === "") serviceJunk++;
      else keyed.push({ source, k });
    }

    const decisions = await this.decide(client, domain, keyed, occurrences);
    const existing = await this.existing(client, domain);

    const outcomes = Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<
      MatchOutcome,
      number
    >;
    const reviewed = { confirmed: 0, rejected: 0 };
    let autoApplied = 0;
    let queued = 0;
    const planned: Planned[] = keyed.map(({ source, k }) => {
      const d = decisions.get(source)!;
      const fields: CrosswalkFields = {
        normalisedKey: k.key,
        targetId: d.targetId,
        targetValue: d.targetValue,
        method: d.method,
        confidence: d.confidence,
        reviewStatus: d.reviewStatus,
      };
      const before = existing.get(source);
      const plan = planRow(before, fields);
      if (plan === "kept-reviewed")
        reviewed[before!.reviewStatus as "confirmed" | "rejected"]++;
      else {
        outcomes[d.outcome]++;
        if (d.reviewStatus === "auto-applied") autoApplied++;
        else queued++;
      }
      return { source, fields, plan };
    });

    return {
      report: {
        distinct: sources.length,
        groups: new Set(keyed.map(({ k }) => k.key)).size,
        autoApplied,
        queued,
        outcomes,
        dropped: { serviceJunk },
        reviewed,
      },
      planned,
    };
  }

  private async decide(
    client: Client,
    domain: CrosswalkDomain,
    keyed: readonly { source: string; k: DomainKey }[],
    occurrences: ReadonlyMap<string, number>,
  ): Promise<Map<string, Decision>> {
    const out = new Map<string, Decision>();
    if (domain === "settlement" || domain === "specialty") {
      const threshold = SIMILARITY_THRESHOLD[domain];
      const keys = [...new Set(keyed.map(({ k }) => k.key))].sort(byCodeUnit);
      const book =
        domain === "settlement"
          ? await this.settlementsByKey(client, keys)
          : await this.specialtyBook(client);
      const similar = new Map<string, SimilarCandidate | null>();
      if (domain === "settlement")
        await client.query(
          `SELECT set_config('pg_trgm.similarity_threshold', $1, true)`,
          [String(threshold)],
        );
      for (const { source, k } of keyed) {
        const matches = book.byKey.get(k.key) ?? [];
        let candidate: SimilarCandidate | null = null;
        if (matches.length === 0) {
          if (!similar.has(k.key))
            similar.set(
              k.key,
              domain === "settlement"
                ? await this.similarSettlement(client, k.key)
                : await this.similarSpecialty(client, k.key, book.entries),
            );
          candidate = similar.get(k.key)!;
        }
        out.set(
          source,
          domain === "settlement"
            ? decideSettlement(source, k, matches, candidate, threshold)
            : decideReference(source, matches, candidate, threshold),
        );
      }
      return out;
    }

    if (domain === "med-organisation") {
      const byKey = await this.medOrganisationsByKey(
        client,
        new Set(keyed.map(({ k }) => k.key)),
      );
      for (const { source, k } of keyed)
        out.set(
          source,
          decideMedOrganisation(source, k.key, byKey.get(k.key) ?? []),
        );
      return out;
    }

    if (domain === "position") {
      const spellings = new Map<string, Map<string, number>>();
      for (const { source, k } of keyed) {
        const group = spellings.get(k.key) ?? new Map<string, number>();
        spellings.set(k.key, group);
        group.set(
          k.display,
          (group.get(k.display) ?? 0) + occurrences.get(source)!,
        );
      }
      for (const { source, k } of keyed)
        out.set(source, decidePosition(positionValue(spellings.get(k.key)!)));
      return out;
    }

    const book = associationsByKey(await this.associations(client));
    for (const { source, k } of keyed)
      out.set(source, decideAssociation(source, k.key, book));
    return out;
  }

  /** The organisations of the kind «professional association», drafts included, retired ones not. */
  private async associations(
    client: Client,
  ): Promise<AssociationOrganisation[]> {
    const { rows } = await client.query<AssociationOrganisation>(
      `SELECT o.id, o.slug, o.title
         FROM organisations o
         JOIN organisation_role_assignments a ON a.organisation_id = o.id
         JOIN organisation_roles r ON r.id = a.role_id
        WHERE r.slug = $1 AND o.status <> 'retired'
        ORDER BY o.id`,
      [SEED_ORGANISATION_ROLES.professionalAssociation.slug],
    );
    return rows;
  }

  /**
   * FRMO organisations, closed ones included, whose short or full name has one of the keys. The
   * names are keyed here, by the function the sources are keyed with, once per
   * run; only the rows of a wanted key are kept.
   */
  private async medOrganisationsByKey(
    client: Client,
    keys: ReadonlySet<string>,
  ): Promise<Map<string, MedOrganisationCandidate[]>> {
    const byKey = new Map<string, MedOrganisationCandidate[]>();
    if (keys.size === 0) return byKey;
    const { rows } = await client.query<{
      id: string;
      title: string;
      short_title: string | null;
      inn: string | null;
      retired: boolean;
    }>(
      `SELECT id, title, short_title, inn, retired_at IS NOT NULL AS retired
         FROM med_organisations ORDER BY id`,
    );
    for (const r of rows) {
      const names =
        r.short_title === null ? [r.title] : [r.title, r.short_title];
      const own = new Set(
        names.map((n) => domainKey("med-organisation", n).key),
      );
      for (const key of own) {
        if (!keys.has(key)) continue;
        const list = byKey.get(key) ?? [];
        byKey.set(key, list);
        list.push({
          id: r.id,
          title: r.title,
          shortTitle: r.short_title,
          inn: r.inn,
          retired: r.retired,
        });
      }
    }
    return byKey;
  }

  /** Active GAR settlements whose `search_title` equals a key. */
  private async settlementsByKey(client: Client, keys: readonly string[]) {
    const byKey = new Map<string, ReferenceCandidate[]>();
    const { rows } = await client.query<{
      id: string;
      title: string;
      kind: string;
      search_title: string;
      region_title: string;
    }>(
      `SELECT s.id, s.title, s.kind, s.search_title, r.title AS region_title
         FROM settlements s
         JOIN regions r ON r.id = s.region_id
        WHERE s.retired_at IS NULL AND s.search_title = ANY($1::text[])
        ORDER BY s.search_title, s.id`,
      [keys],
    );
    for (const r of rows) {
      const list = byKey.get(r.search_title) ?? [];
      byKey.set(r.search_title, list);
      list.push({
        id: r.id,
        title: r.title,
        kind: r.kind,
        regionTitle: r.region_title,
      });
    }
    return {
      byKey,
      entries: [] as { id: string; title: string; key: string }[],
    };
  }

  private async similarSettlement(
    client: Client,
    key: string,
  ): Promise<SimilarCandidate | null> {
    const { rows } = await client.query<{
      id: string;
      title: string;
      region_title: string;
      score: number;
    }>(
      `SELECT s.id, s.title, r.title AS region_title,
              similarity(s.search_title, $1) AS score
         FROM settlements s
         JOIN regions r ON r.id = s.region_id
        WHERE s.retired_at IS NULL AND s.search_title % $1
        ORDER BY score DESC, s.search_title, s.id
        LIMIT 1`,
      [key],
    );
    const r = rows[0];
    return r === undefined
      ? null
      : {
          candidate: { id: r.id, title: r.title, regionTitle: r.region_title },
          score: Number(r.score),
        };
  }

  /** The Minzdrav book keyed by the specialty key of each name. */
  private async specialtyBook(client: Client) {
    const { rows } = await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM specialties_minzdrav ORDER BY name, id`,
    );
    const byKey = new Map<string, ReferenceCandidate[]>();
    const entries = rows.map((r) => ({
      id: r.id,
      title: r.name,
      // The book prints the term of an entry inside its name.
      key: domainKey("specialty", specialtyIdentityName(r.name)).key,
    }));
    for (const e of entries) {
      const list = byKey.get(e.key) ?? [];
      byKey.set(e.key, list);
      list.push({ id: e.id, title: e.title });
    }
    return { byKey, entries };
  }

  private async similarSpecialty(
    client: Client,
    key: string,
    entries: readonly { id: string; title: string; key: string }[],
  ): Promise<SimilarCandidate | null> {
    if (entries.length === 0) return null;
    const { rows } = await client.query<{
      id: string;
      title: string;
      score: number;
    }>(
      `SELECT t.id, t.title, similarity($1, t.k) AS score
         FROM unnest($2::uuid[], $3::text[], $4::text[]) AS t(id, title, k)
        ORDER BY score DESC, t.k, t.id
        LIMIT 1`,
      [
        key,
        entries.map((e) => e.id),
        entries.map((e) => e.title),
        entries.map((e) => e.key),
      ],
    );
    const r = rows[0]!;
    return { candidate: { id: r.id, title: r.title }, score: Number(r.score) };
  }

  private async existing(
    client: Client,
    domain: CrosswalkDomain,
  ): Promise<Map<string, CrosswalkFields>> {
    const { rows } = await client.query<{
      source_value: string;
      normalised_key: string;
      target_id: string | null;
      target_value: string | null;
      method: CrosswalkFields["method"];
      confidence: string | null;
      review_status: CrosswalkFields["reviewStatus"];
    }>(
      `SELECT source_value, normalised_key, target_id, target_value, method,
              confidence, review_status
         FROM value_crosswalk
        WHERE domain = $1::value_crosswalk_domain
        FOR UPDATE`,
      [domain],
    );
    return new Map(
      rows.map((r) => [
        r.source_value,
        {
          normalisedKey: r.normalised_key,
          targetId: r.target_id,
          targetValue: r.target_value,
          method: r.method,
          confidence: r.confidence === null ? null : Number(r.confidence),
          reviewStatus: r.review_status,
        },
      ]),
    );
  }

  private async write(
    client: Client,
    domain: CrosswalkDomain,
    planned: readonly Planned[],
  ): Promise<void> {
    const columns = (batch: readonly Planned[]) => [
      domain,
      batch.map((p) => p.source),
      batch.map((p) => p.fields.normalisedKey),
      batch.map((p) => p.fields.targetId),
      batch.map((p) => p.fields.targetValue),
      batch.map((p) => p.fields.method),
      batch.map((p) =>
        p.fields.confidence === null ? null : String(p.fields.confidence),
      ),
      batch.map((p) => p.fields.reviewStatus),
    ];
    const rows = `unnest($2::text[], $3::text[], $4::uuid[], $5::text[], $6::text[], $7::numeric[], $8::text[])
                    AS t(sv, nk, tid, tv, m, c, rs)`;
    const inserts = planned.filter((p) => p.plan === "insert");
    const updates = planned.filter((p) => p.plan === "update");
    for (let i = 0; i < inserts.length; i += BATCH)
      await client.query(
        `INSERT INTO value_crosswalk
           (domain, source_value, normalised_key, target_id, target_value,
            method, confidence, review_status)
         SELECT $1::value_crosswalk_domain, t.sv, t.nk, t.tid, t.tv,
                t.m::value_crosswalk_method, t.c,
                t.rs::value_crosswalk_review_status
           FROM ${rows}`,
        columns(inserts.slice(i, i + BATCH)),
      );
    for (let i = 0; i < updates.length; i += BATCH)
      await client.query(
        `UPDATE value_crosswalk v
            SET normalised_key = t.nk, target_id = t.tid, target_value = t.tv,
                method = t.m::value_crosswalk_method, confidence = t.c,
                review_status = t.rs::value_crosswalk_review_status
           FROM ${rows}
          WHERE v.domain = $1::value_crosswalk_domain
            AND v.source_value = t.sv
            AND v.review_status NOT IN ('confirmed', 'rejected')`,
        columns(updates.slice(i, i + BATCH)),
      );
  }
}
