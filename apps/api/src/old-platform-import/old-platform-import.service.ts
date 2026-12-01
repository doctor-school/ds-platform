import { Inject, Injectable } from "@nestjs/common";
import { oldPlatformPeople, users, type DrizzleHandle } from "@ds/db";
import { isNotNull, sql } from "drizzle-orm";
import {
  OLD_PLATFORM_IMPORT_SOURCES,
  OldPlatformImportReportSchema,
  emptyOldPlatformImportReport,
  type OldPlatformImportReport,
} from "@ds/schemas";

import type { OldPlatformExports } from "./export-reader.js";
import { joinPeople } from "./join.js";
import { keyPeople, type KeyedPerson } from "./person-key.js";
import { AuthService } from "../auth/auth.service.js";
import type { AuditedTransaction } from "../audit/audit-context.tx.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";

type Db = DrizzleHandle["db"];

/**
 * 043-design §2 — how many people are written at once: a small fixed number,
 * so the identity provider is never flooded by a 10k-person run.
 */
export const OLD_PLATFORM_IMPORT_CONCURRENCY = 4;

export interface OldPlatformImportOptions {
  /** EARS-1: compute every decision, write nothing (no DB, IdP or object write). */
  readonly dryRun: boolean;
}

/**
 * 043 — the import of the old platform's people (043-design §2). `run` takes
 * exports the reader has already validated (EARS-1) and returns the counts-only
 * report the CLI prints.
 *
 * The pipeline grows one EARS slice at a time; until a slice lands its counters
 * stay at zero and nothing is written in either mode:
 *   - join (EARS-2) — `joinPeople`: the people of the union, the join and
 *     the `WebUser`-row merge counts;
 *   - skip, then key + merge (EARS-4, EARS-3) — `keyPeople`: a person with
 *     no key or an invalid one is skipped, the rest are grouped by key and
 *     each group is folded into one person; the merge and skip counts;
 *   - plan, then create (EARS-5) — `plan` reads the `users` mirror e-mails
 *     once and classifies each keyed person: a key no account holds is
 *     created through `AuthService.createPasswordlessAccount` (the 044 path)
 *     with the `old_platform_people` row written by its callback in the same
 *     transaction; `created` counts them (the dry run counts the would-be
 *     created and writes nothing, calling no identity provider);
 *   - the existing-account fill and its counts — #4363 (EARS-6): until it
 *     lands a person whose key the mirror holds is neither written nor
 *     counted, and an account the IdP holds but the mirror missed is left
 *     untouched by the create callback; #4370 (EARS-13), then the per-field
 *     writers #4364…#4369 (EARS-7…12);
 *   - the reconciliation identity and the abort codes — #4371 (EARS-14).
 */
@Injectable()
export class OldPlatformImport {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    private readonly auth: AuthService,
  ) {}

  async run(
    exports: OldPlatformExports,
    opts: OldPlatformImportOptions,
  ): Promise<OldPlatformImportReport> {
    const report = emptyOldPlatformImportReport({ dryRun: opts.dryRun });
    for (const source of OLD_PLATFORM_IMPORT_SOURCES)
      report.read[source] = exports[source].rows.length;

    const { people, joined, mergedWebUserRows } = joinPeople(
      exports.bubbleUsers.rows,
      exports.webUsers.rows,
    );
    report.joined = { ...joined };
    report.union = people.length;
    report.merged.webUserRows = mergedWebUserRows;

    const { persons, mergedByKey, skipped } = keyPeople(people);
    report.merged.byKey = mergedByKey;
    report.skipped["no-email"] = skipped["no-email"];
    report.skipped["invalid-email"] = skipped["invalid-email"];

    const { create } = await this.plan(persons);
    if (opts.dryRun) {
      report.created = create.length;
    } else {
      const importedAt = new Date();
      const outcomes = await mapBounded(
        create,
        OLD_PLATFORM_IMPORT_CONCURRENCY,
        (person) => this.createAccount(person, importedAt),
      );
      report.created = outcomes.filter(Boolean).length;
    }
    return OldPlatformImportReportSchema.parse(report);
  }

  /**
   * 043-design §2 — the per-person plan, by the `users` mirror e-mail (no
   * identity-provider call, so the dry run needs none): a key no mirror row
   * holds, compared case-insensitively, is to be created (EARS-5).
   */
  private async plan(
    persons: readonly KeyedPerson[],
  ): Promise<{ create: readonly KeyedPerson[] }> {
    const rows = await this.db
      .select({ email: sql<string>`lower(${users.email})` })
      .from(users)
      .where(isNotNull(users.email));
    const held = new Set(rows.map((r) => r.email));
    return { create: persons.filter((p) => !held.has(p.key)) };
  }

  /**
   * 043 EARS-5 — create one person's account through the 044 path: no name is
   * carried by this slice and no consent is recorded (`consent: []`, so the
   * `Registered` ledger row names none). The callback is the only writer and
   * runs inside the account transaction, so the `users` row and the
   * `old_platform_people` row commit or fail together. True when created.
   */
  private async createAccount(
    person: KeyedPerson,
    importedAt: Date,
  ): Promise<boolean> {
    const result = await this.auth.createPasswordlessAccount(
      { email: person.key, consent: [] },
      async (tx: AuditedTransaction, userId, alreadyExisted) => {
        // An account the IdP already holds while the mirror did not (the
        // IdP↔mirror divergence) is an existing account: EARS-6 (#4363).
        if (alreadyExisted) return;
        await tx.insert(oldPlatformPeople).values({
          userId,
          webuserId: person.webUserIds[0] ?? null,
          bubbleUserId: person.bubbleUserIds[0] ?? null,
          sourceModifiedAt: person.modifiedAt,
          firstImportedAt: importedAt,
          lastImportedAt: importedAt,
        });
      },
    );
    return !result.alreadyExisted;
  }
}

/**
 * Runs `fn` over `items` with at most `limit` calls in flight. The first
 * failure rejects the whole map and no further item is started (the run fails
 * loud; the per-person `write-failed` count is #4371, EARS-14).
 */
async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]!);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}
