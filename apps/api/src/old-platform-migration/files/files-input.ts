import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { ImportRefusal } from "../import-run.js";
import { eachOf } from "./each-of.js";
import { normalizeAddress } from "./old-files.js";

export const MANIFEST = "files-manifest.csv";
export const BLOBS = "blobs";

const COLUMNS = [
  "source_url",
  "status",
  "file",
  "size_bytes",
  "sha256",
] as const;

/** One address of the manifest: the content it gave, or why it gave none. */
export type ManifestEntry = { readonly address: string } & (
  | { readonly sha256: string; readonly path: string }
  | { readonly sha256: null; readonly reason: string }
);

/** RFC 4180: `,`-separated, a quoted field doubles its quotes. */
function csvRecords(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  const field = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r?\n|$)/y;
  while (field.lastIndex < text.length) {
    const m = field.exec(text);
    if (m === null) throw new ImportRefusal(`${MANIFEST} is not a CSV file`);
    const value = m[1]!;
    record.push(
      value.startsWith('"') ? value.slice(1, -1).replace(/""/g, '"') : value,
    );
    if (m[2] === ",") {
      // A comma at the very end leaves one empty field behind it.
      if (field.lastIndex === text.length) record.push("");
      continue;
    }
    if (record.length > 1 || record[0] !== "") records.push(record);
    record = [];
  }
  if (record.length > 0) records.push(record);
  return records;
}

/** A download's reason as the report prints it: a word, never a text that can hold an address. */
const reasonOf = (status: string) =>
  /^[\w:.-]{1,40}$/.test(status) && !/https?:/i.test(status) ? status : "other";

/** The rows of the manifest under `dir`; refuses what cannot be read whole. */
export function parseManifest(text: string, dir: string) {
  const [header = [], ...rows] = csvRecords(text.replace(/^\uFEFF/, ""));
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0)
    throw new ImportRefusal(
      `missing column(s) in ${MANIFEST}: ${missing.join(", ")}`,
    );
  const entries: ManifestEntry[] = [];
  const contents = new Map<string, { path: string; sizeBytes: number }>();
  const seen = new Set<string>();
  let broken = 0;
  for (const row of rows) {
    const cell = (c: (typeof COLUMNS)[number]) => row[header.indexOf(c)] ?? "";
    const address = normalizeAddress(cell("source_url"));
    if (row.length !== header.length || address === "" || seen.has(address)) {
      broken++;
      continue;
    }
    seen.add(address);
    if (cell("status") !== "ok") {
      entries.push({ address, sha256: null, reason: reasonOf(cell("status")) });
      continue;
    }
    const sha256 = cell("sha256");
    const sizeBytes = Number(cell("size_bytes"));
    const path = join(dir, BLOBS, basename(cell("file")));
    const held = contents.get(sha256);
    if (
      !/^[0-9a-f]{64}$/.test(sha256) ||
      !Number.isSafeInteger(sizeBytes) ||
      cell("file") === "" ||
      (held !== undefined && held.sizeBytes !== sizeBytes)
    ) {
      broken++;
      continue;
    }
    contents.set(sha256, held ?? { path, sizeBytes });
    entries.push({ address, sha256, path: held?.path ?? path });
  }
  if (broken > 0)
    throw new ImportRefusal(
      `${broken} row(s) of ${MANIFEST} are incomplete, repeat an address or contradict each other`,
    );
  return { entries, contents };
}

/** The manifest of `dir`, every blob it names read and compared with it. */
export async function readFilesInput(
  dir: string,
): Promise<readonly ManifestEntry[]> {
  const text = await readFile(join(dir, MANIFEST), "utf8").catch(() => {
    throw new ImportRefusal(`${MANIFEST} cannot be read`);
  });
  const { entries, contents } = parseManifest(text, dir);
  let absent = 0;
  let differs = 0;
  await eachOf([...contents], 4, async ([sha256, { path, sizeBytes }]) => {
    const body = await readFile(path).catch(() => null);
    if (body === null) absent++;
    else if (
      body.length !== sizeBytes ||
      createHash("sha256").update(body).digest("hex") !== sha256
    )
      differs++;
  });
  if (absent + differs > 0)
    throw new ImportRefusal(
      `the files do not match ${MANIFEST}: ${absent} missing, ${differs} with another size or sha256`,
    );
  return entries;
}
