import { Injectable } from "@nestjs/common";
import {
  OLD_PLATFORM_IMPORT_SOURCES,
  OldPlatformImportReportSchema,
  emptyOldPlatformImportReport,
  type OldPlatformImportReport,
} from "@ds/schemas";

import type { OldPlatformExports } from "./export-reader.js";
import { joinPeople } from "./join.js";
import { keyPeople } from "./person-key.js";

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
 *   - the per-person plan against the current database and its apply step,
 *     taken only when `dryRun` is false — #4362 (EARS-5), #4363 (EARS-6),
 *     #4370 (EARS-13), then the per-field writers #4364…#4369 (EARS-7…12);
 *   - the reconciliation identity and the abort codes — #4371 (EARS-14).
 */
@Injectable()
export class OldPlatformImport {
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

    const { mergedByKey, skipped } = keyPeople(people);
    report.merged.byKey = mergedByKey;
    report.skipped["no-email"] = skipped["no-email"];
    report.skipped["invalid-email"] = skipped["invalid-email"];
    return OldPlatformImportReportSchema.parse(report);
  }
}
