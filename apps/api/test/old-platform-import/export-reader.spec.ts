import { cp, mkdtemp, readFile, rm, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { parseCsv } from "../../src/old-platform-import/csv.js";
import {
  OldPlatformExportRefusal,
  readOldPlatformExports,
} from "../../src/old-platform-import/export-reader.js";

/**
 * 043 EARS-1 — the export reader: it finds the four person exports and the two
 * specialty dictionaries in the source directory, parses them (Bubble `,`,
 * Directual `;` with a UTF-8 BOM) and refuses the run on a missing file or a
 * missing required column. Fixtures are synthetic (`./fixtures/minimal`).
 */
const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "minimal",
);

const dirs: string[] = [];
async function copyFixture(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "old-platform-import-"));
  dirs.push(dir);
  await cp(FIXTURE, dir, { recursive: true });
  return dir;
}

afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function refusal(dir: string): Promise<OldPlatformExportRefusal> {
  const err = await readOldPlatformExports(dir).then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(OldPlatformExportRefusal);
  return err as OldPlatformExportRefusal;
}

describe("043 EARS-1 — export reader", () => {
  it("EARS-1: reads every required export of the source directory with its own delimiter and counts its rows", async () => {
    const exports = await readOldPlatformExports(FIXTURE);
    expect(exports.bubbleUsers.rows).toHaveLength(2);
    expect(exports.webUsers.rows).toHaveLength(4);
    expect(exports.additionalEmails.rows).toHaveLength(1);
    expect(exports.additionalPhones.rows).toHaveLength(1);
    expect(exports.bubbleSpecialties.rows).toHaveLength(1);
    expect(exports.directualSpecialities.rows).toHaveLength(2);
    // The BOM does not leak into the first Directual column name.
    expect(exports.webUsers.columns[0]).toBe("id");
    expect(exports.webUsers.rows[0]!["bubble_id"]).toBe(
      exports.bubbleUsers.rows[0]!["unique id"],
    );
  });

  it("EARS-1: when a required file is missing, the reader refuses with the missing-file code naming the source", async () => {
    const dir = await copyFixture();
    await unlink(join(dir, "directual", "WebUser.csv"));
    const err = await refusal(dir);
    expect(err.code).toBe("missing-file");
    expect(err.source).toBe("webUsers");
  });

  it("EARS-1: when a required column is absent, the reader refuses with the missing-column code naming the column", async () => {
    const dir = await copyFixture();
    const file = join(
      dir,
      "bubble",
      "export_All-Users_2026-01-01_00-00-00.csv",
    );
    const text = await readFile(file, "utf8");
    await writeFile(file, text.replace("Modified Date", "Changed"));
    const err = await refusal(dir);
    expect(err.code).toBe("missing-column");
    expect(err.source).toBe("bubbleUsers");
    expect(err.column).toBe("Modified Date");
  });

  it("EARS-1: when two files match one source, the reader refuses rather than guess", async () => {
    const dir = await copyFixture();
    await cp(
      join(dir, "bubble", "export_All-Users_2026-01-01_00-00-00.csv"),
      join(dir, "bubble", "export_All-Users_2026-02-01_00-00-00.csv"),
    );
    const err = await refusal(dir);
    expect(err.code).toBe("ambiguous-file");
    expect(err.source).toBe("bubbleUsers");
  });

  it("EARS-1: a missing source directory is refused as unreadable", async () => {
    const err = await refusal(join(tmpdir(), "old-platform-import-absent-dir"));
    expect(err.code).toBe("unreadable-source");
  });

  it("EARS-1: the refusal message carries the code, the source and the column only — no row value", async () => {
    const dir = await copyFixture();
    const file = join(dir, "directual", "WebUser.csv");
    const text = await readFile(file, "utf8");
    await writeFile(file, text.replace("bubble_id", "bubble"));
    const err = await refusal(dir);
    expect(err.message).toBe("missing-column: webUsers.bubble_id");
    expect(err.message).not.toMatch(/example\.test|Синтетиков/);
  });
});

describe("043 EARS-1 — CSV parsing", () => {
  it("EARS-1: quoted fields keep their delimiter, doubled quotes and line breaks; CRLF and a final newline end rows", () => {
    expect(
      parseCsv('a,b\r\n"x, y","say ""hi"""\r\n"line1\nline2",z\r\n', ","),
    ).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
      ["line1\nline2", "z"],
    ]);
  });

  it("EARS-1: a leading BOM is dropped and blank lines are no rows", () => {
    expect(parseCsv("﻿id;v\n1;2\n\n", ";")).toEqual([
      ["id", "v"],
      ["1", "2"],
    ]);
  });
});
