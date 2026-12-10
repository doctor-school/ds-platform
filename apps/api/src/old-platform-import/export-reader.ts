import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { OldPlatformImportSource } from "@ds/schemas";

import { parseCsv } from "./csv.js";
import { OLD_PLATFORM_EXPORT_SOURCES } from "./export-sources.js";

/** One parsed export: its header and its rows keyed by column name. */
export interface ExportTable {
  readonly columns: readonly string[];
  readonly rows: ReadonlyArray<Readonly<Record<string, string>>>;
}

export type OldPlatformExports = Readonly<
  Record<OldPlatformImportSource, ExportTable>
>;

export type ExportRefusalCode =
  "unreadable-source" | "missing-file" | "ambiguous-file" | "missing-column";

/**
 * 043 EARS-1 — the run refuses to start. The message names the reason code,
 * the source and the expected column only: never a file's content (043-design
 * §9), so it is safe to print.
 */
export class OldPlatformExportRefusal extends Error {
  override readonly name = "OldPlatformExportRefusal";
  constructor(
    readonly code: ExportRefusalCode,
    readonly source: OldPlatformImportSource | null,
    readonly column: string | null = null,
  ) {
    super(
      source === null
        ? code
        : `${code}: ${source}${column === null ? "" : `.${column}`}`,
    );
  }
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
}

/**
 * 043 EARS-1 — finds and parses every required export of the source directory
 * and validates its required columns. It reads files only; any refusal comes
 * before the run opens a database or identity-provider connection.
 */
export async function readOldPlatformExports(
  sourceDir: string,
): Promise<OldPlatformExports> {
  let files: string[];
  try {
    files = await listFiles(sourceDir);
  } catch {
    throw new OldPlatformExportRefusal("unreadable-source", null);
  }

  const out: Partial<Record<OldPlatformImportSource, ExportTable>> = {};
  for (const source of OLD_PLATFORM_EXPORT_SOURCES) {
    const matches = files.filter((f) =>
      source.file.test(f.split(/[\\/]/).pop()!),
    );
    if (matches.length === 0)
      throw new OldPlatformExportRefusal("missing-file", source.key);
    if (matches.length > 1)
      throw new OldPlatformExportRefusal("ambiguous-file", source.key);

    const [header = [], ...records] = parseCsv(
      await readFile(matches[0]!, "utf8"),
      source.delimiter,
    );
    const columns = header.map((c) => c.trim());
    for (const column of source.requiredColumns)
      if (!columns.includes(column))
        throw new OldPlatformExportRefusal(
          "missing-column",
          source.key,
          column,
        );

    out[source.key] = {
      columns,
      rows: records.map((r) =>
        Object.fromEntries(columns.map((c, i) => [c, r[i] ?? ""])),
      ),
    };
  }
  return out as OldPlatformExports;
}
