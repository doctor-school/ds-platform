import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { Inject, Injectable } from "@nestjs/common";
import type pg from "pg";

import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import {
  FakeObjectStorage,
  OBJECT_STORAGE,
  ObjectAlreadyExistsError,
  type ObjectStorage,
} from "../../storage/index.js";
import { StillImageNormalizer } from "../../taxonomy/media/still-image-normalizer.js";
import { parseImportArgs } from "../import-cli.js";
import { ImportRefusal, runImport, type ImportOptions } from "../import-run.js";
import { writeTraces } from "../source-traces.js";
import { eachOf } from "./each-of.js";
import { LINK_TARGETS, type LinkTarget } from "./file-columns.js";
import { readFilesInput, type ManifestEntry } from "./files-input.js";
import {
  planContents,
  planFiles,
  planLinks,
  sourceRowKey,
  type Content,
  type NewFile,
  type OwnerState,
  type LinkSource,
  type Prepared,
} from "./files-plan.js";
import { filesReport, type FilesReport } from "./files-report.js";
import {
  fileUses,
  readOwners,
  readRawFiles,
  writeLinks,
  type RawFileUses,
} from "./files-state.js";
import { readOldFiles } from "./old-files.js";
import { storedForm } from "./stored-form.js";

export const FILES_COMMAND = "old-platform:files";

/** Images decoded, and objects sent or looked up, at one time. */
const WIDTH = 4;

export interface FilesRunOptions extends ImportOptions {
  /** The directory of `files-manifest.csv` and `blobs/`. */
  readonly files: string;
}

/** `--files <dir>` or `--files=<dir>`, and the arguments every import takes. */
export function parseFilesArgs(argv: readonly string[]): FilesRunOptions {
  const flag = "--files";
  const rest = [...argv];
  const at = rest.findIndex((a) => a === flag || a.startsWith(`${flag}=`));
  const files =
    at < 0
      ? undefined
      : rest[at] === flag
        ? rest.splice(at, 2)[1]
        : rest.splice(at, 1)[0]!.slice(flag.length + 1);
  try {
    if (!files || files.startsWith("--")) throw new Error();
    return { files, ...parseImportArgs(FILES_COMMAND, rest) };
  } catch {
    throw new Error(
      `usage: ${FILES_COMMAND} --files <dir> [--raw-prefix <prefix>] [--dry-run]`,
    );
  }
}

/**
 * #4606 — the old platform's files → object storage, `files` and the links.
 * The objects go first, outside a transaction, under a key made of their bytes;
 * then one transaction (`runImport`) reads the state again, looks every object
 * up and writes the rows. A run that died in between is run again. The same
 * input a second time writes nothing.
 */
@Injectable()
export class OldPlatformFiles {
  // Explicit @Inject tokens — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(
    @Inject(DRIZZLE_POOL) private readonly pool: pg.Pool,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(StillImageNormalizer)
    private readonly normalizer: StillImageNormalizer,
  ) {}

  /** A throw means no row was written. */
  async run({
    files: dir,
    rawPrefix,
    dryRun,
  }: FilesRunOptions): Promise<FilesReport> {
    if (!dryRun && this.storage instanceof FakeObjectStorage)
      throw new ImportRefusal(
        "object storage is not configured (S3_ENDPOINT, bucket and keys)",
      );
    const manifest = await readFilesInput(dir);
    const { raw, contents } = await runImport(
      this.pool,
      FILES_COMMAND,
      true,
      async (client) => {
        const raw = fileUses(await readRawFiles(client, rawPrefix));
        const carried = await readOldFiles(client);
        return { raw, contents: planContents(manifest, raw.uses, carried) };
      },
    );
    const { prepared, objects } = await this.prepare(contents, dryRun);
    return runImport(this.pool, FILES_COMMAND, dryRun, (client) =>
      this.record(client, { manifest, raw, prepared, objects, dryRun }),
    );
  }

  /** The stored form of every new content; a writing run sends its bytes to the store. */
  private async prepare(contents: readonly Content[], dryRun: boolean) {
    const prepared = new Map<string, Prepared>();
    const sent = new Map<string, Promise<boolean>>();
    await eachOf(
      contents.filter((c) => c.state === "new"),
      WIDTH,
      async ({ sha256, path }) => {
        const stored = await storedForm(this.normalizer, await readFile(path));
        if (typeof stored === "string") {
          prepared.set(sha256, stored);
          return;
        }
        const { body, ...row } = stored;
        if (!dryRun) {
          // Two contents can be one picture once stored.
          const sending =
            sent.get(row.storageKey) ??
            this.upload(row.storageKey, body, row.mimeType);
          sent.set(row.storageKey, sending);
          await sending;
        }
        prepared.set(sha256, row);
      },
    );
    const uploaded = await Promise.all(sent.values());
    return {
      prepared,
      objects: {
        uploaded: uploaded.filter(Boolean).length,
        present: uploaded.filter((u) => !u).length,
      },
    };
  }

  /** `false`: the object is there already; its key is the hash of its bytes. */
  private async upload(key: string, body: Buffer, contentType: string) {
    try {
      await this.storage.put({ key, body, contentType, onlyIfAbsent: true });
      return true;
    } catch (err) {
      if (err instanceof ObjectAlreadyExistsError) return false;
      throw err;
    }
  }

  /**
   * The media cleanup can delete an object between its upload and this
   * transaction. A key sent by this run is checked too: the job may have
   * repeated a delete it had not completed.
   */
  private async assertStored(keys: readonly string[]): Promise<void> {
    let absent = 0;
    await eachOf([...new Set(keys)], WIDTH, async (key) => {
      if (!(await this.storage.exists(key))) absent++;
    });
    if (absent > 0)
      throw new ImportRefusal(
        `${absent} of the objects are gone from the store since the upload; run again`,
      );
  }

  private async record(
    client: pg.ClientBase,
    input: {
      readonly manifest: readonly ManifestEntry[];
      readonly raw: RawFileUses;
      readonly prepared: ReadonlyMap<string, Prepared>;
      readonly objects: FilesReport["objects"];
      readonly dryRun: boolean;
    },
  ): Promise<FilesReport> {
    const { manifest, raw, prepared, objects, dryRun } = input;
    const carried = await readOldFiles(client);
    const contents = planContents(manifest, raw.uses, carried);
    if (contents.some((c) => c.state === "new" && !prepared.has(c.sha256)))
      throw new ImportRefusal("the crosswalk changed during the run");
    const keys = [...prepared.values()].flatMap((p) =>
      typeof p === "string" ? [] : [p.storageKey],
    );
    await assertNotBeingDeleted(client, keys);
    // Only after it: a job that is not active any more has deleted its object.
    if (!dryRun) await this.assertStored(keys);
    const held = await client.query<{ key: string; id: string }>(
      `SELECT storage_key AS key, id FROM files WHERE storage_key = ANY($1::text[])`,
      [keys],
    );
    const plan = planFiles({
      manifest,
      uses: raw.uses,
      carried,
      contents,
      prepared,
      byKey: new Map(held.rows.map((r) => [r.key, r.id])),
      newId: randomUUID,
    });
    const owners = await readOwners(client);
    const links = planLinks(raw.sources, owners, plan.fileOf);
    if (!dryRun) {
      await insertFiles(client, plan.files);
      await writeTraces(client, "files", plan.traces, []);
      await writeLinks(client, links.links);
    }
    return filesReport({
      dryRun,
      expected: {
        addresses: new Set([
          ...manifest.map((e) => e.address),
          ...raw.uses.keys(),
        ]).size,
        contents: new Set(manifest.flatMap((e) => e.sha256 ?? [])).size,
        links: expectedLinks(raw.sources, owners),
      },
      plan,
      links,
      objects,
      writes: {
        files: plan.files.length,
        crosswalk: plan.traces.length,
        links: links.links.length,
      },
    });
  }
}

/** The DS rows the sources stand for, plus the source rows that stand for none. */
function expectedLinks(
  sources: readonly LinkSource[],
  owners: Readonly<Record<LinkTarget, OwnerState>>,
): Record<LinkTarget, number> {
  return Object.fromEntries(
    LINK_TARGETS.map((t) => {
      const { ownerOf, owners: rows } = owners[t];
      const mine = sources.filter((s) => s.target === t);
      const found = mine.flatMap((s) => {
        const id = ownerOf.get(sourceRowKey(s));
        return id !== undefined && rows.has(id) ? [id] : [];
      });
      return [t, new Set(found).size + mine.length - found.length];
    }),
  ) as Record<LinkTarget, number>;
}

/** A cleanup job that still has to delete one of the objects would leave a row without it. */
async function assertNotBeingDeleted(
  client: pg.ClientBase,
  keys: readonly string[],
): Promise<void> {
  const { rows } = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM media_cleanup_jobs
      WHERE status = 'active' AND object_key = ANY($1::text[])`,
    [keys],
  );
  if (rows[0]!.n > 0)
    throw new ImportRefusal(
      `${rows[0]!.n} of the objects are being deleted by the media cleanup; run again after it`,
    );
}

async function insertFiles(
  client: pg.ClientBase,
  files: readonly NewFile[],
): Promise<void> {
  await client.query(
    `INSERT INTO files (id, storage_key, kind, mime_type, size_bytes, checksum, source_url)
     SELECT s.id, s.key, s.kind::file_kind, s.mime, s.size, s.checksum, s.source
       FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::bigint[],
                   $6::text[], $7::text[])
         AS s(id, key, kind, mime, size, checksum, source)`,
    [
      files.map((f) => f.id),
      files.map((f) => f.storageKey),
      files.map((f) => f.kind),
      files.map((f) => f.mimeType),
      files.map((f) => f.sizeBytes),
      files.map((f) => f.checksum),
      files.map((f) => f.sourceUrl),
    ],
  );
}
