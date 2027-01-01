import type pg from "pg";

import { bubbleExport, type BubbleExport } from "../cleansing/source-dates.js";
import { sourceDate } from "../cleansing/value-rules.js";
import { ImportRefusal } from "../import-run.js";
import { mergeSurvivors } from "../merge-survivors.js";
import { isTitleThatStays } from "../projects/joined-partners.js";
import {
  missingRawColumns,
  readRawTable,
  type RawCells,
} from "../raw-layer.js";
import { titleKey } from "../source-values.js";
import {
  FILE_COLUMNS,
  LINK_TARGETS,
  RAW_FILE_TABLES,
  rawTableKey,
  type FileKind,
  type LinkTarget,
} from "./file-columns.js";
import {
  sourceRowKey,
  type AddressUse,
  type LinkSource,
  type OwnerRow,
  type OwnerState,
  type PlannedLink,
} from "./files-plan.js";
import { addressesIn } from "./old-files.js";

type Client = Pick<pg.ClientBase, "query">;

/** What the raw columns of `FILE_COLUMNS` say: address → its use, and the rows a link is made from. */
export interface RawFileUses {
  readonly uses: ReadonlyMap<string, AddressUse>;
  readonly sources: readonly LinkSource[];
}

/** Refuses when a raw table or column is missing. */
export async function readRawFiles(
  client: pg.ClientBase,
  prefix: string,
): Promise<Map<string, RawCells[]>> {
  const missing = await missingRawColumns(
    client,
    prefix,
    Object.values(RAW_FILE_TABLES),
  );
  if (missing.length > 0)
    throw new ImportRefusal(`missing raw column(s): ${missing.join(", ")}`);
  const raw = new Map<string, RawCells[]>();
  for (const [key, table] of Object.entries(RAW_FILE_TABLES))
    raw.set(key, await readRawTable(client, prefix, table));
  return raw;
}

/** Pure. */
export function fileUses(
  raw: ReadonlyMap<string, readonly RawCells[]>,
): RawFileUses {
  const uses = new Map<
    string,
    { kinds: Set<FileKind>; system: "bubble" | "directual" }
  >();
  const sources: LinkSource[] = [];
  const zones = new Map<string, BubbleExport>();
  for (const { schema, table, column, kind, link } of FILE_COLUMNS) {
    const key = rawTableKey({ schema, table });
    const rows = raw.get(key) ?? [];
    if (link !== undefined && schema === "bubble" && !zones.has(key))
      zones.set(key, bubbleExport(`raw_${key}`, rows, ImportRefusal));
    for (const row of rows) {
      const addresses = addressesIn(row[column] ?? "");
      for (const a of addresses) {
        const use = uses.get(a) ?? { kinds: new Set(), system: schema };
        use.kinds.add(kind);
        if (schema === "bubble") use.system = "bubble";
        uses.set(a, use);
      }
      if (link !== undefined && addresses.length > 0)
        sources.push({
          target: link.target,
          system: link.system,
          entity: table,
          id: row[link.id] ?? "",
          addresses,
          modifiedAt: sourceDate(
            zones.get(key) ?? "directual",
            row[link.modified] ?? "",
          ).result,
          ...(link.title !== undefined &&
          isTitleThatStays(titleKey(row[link.title] ?? ""))
            ? { titleStays: true }
            : {}),
        });
    }
  }
  return { uses, sources };
}

/** The columns of a link target. */
const TARGETS: Readonly<
  Record<
    LinkTarget,
    {
      readonly link: string;
      /**
       * The names a picture of the row has in the audit ledger: the link and,
       * for a row older than migration 0110, the text key alone. The keys leave
       * the code and the tables, the ledger keeps them.
       */
      readonly ledgerColumns: readonly string[];
      readonly open: string;
      readonly merges: "person" | "expert" | null;
      readonly versioned: boolean;
      /** Whether visitors see the row, and so a new picture at once. */
      readonly published: string;
      /** The names of the table in the audit ledger, a former one included. */
      readonly ledger: readonly string[];
    }
  >
> = {
  users: {
    link: "avatar_file_id",
    ledgerColumns: ["avatar_file_id"],
    open: "record_status = 'active' AND deactivated_at IS NULL",
    merges: "person",
    versioned: false,
    published: "false",
    ledger: ["users"],
  },
  experts: {
    link: "photo_file_id",
    ledgerColumns: ["photo_file_id", "photo_ref"],
    open: "status <> 'retired'",
    merges: "expert",
    versioned: true,
    published: "status = 'published'",
    ledger: ["experts"],
  },
  organisations: {
    link: "logo_file_id",
    ledgerColumns: ["logo_file_id", "logo_ref"],
    open: "status <> 'retired'",
    merges: null,
    versioned: true,
    published: "status = 'published'",
    // Migration 0054 renamed the table and left the older ledger rows as they were.
    ledger: ["organisations", "partners"],
  },
  projects: {
    link: "cover_file_id",
    ledgerColumns: ["cover_file_id", "cover_ref"],
    open: "status <> 'retired'",
    merges: null,
    versioned: true,
    published: "status = 'published'",
    ledger: ["projects"],
  },
};

async function ownerState(
  client: Client,
  target: LinkTarget,
): Promise<OwnerState> {
  const t = TARGETS[target];
  const owners = await client.query<OwnerRow>(
    `SELECT id, (${t.open}) AS open, (${t.published}) AS published,
            (${t.link} IS NOT NULL) AS linked
       FROM ${target}`,
  );
  const crosswalk = await client.query<{
    system: LinkSource["system"];
    entity: string;
    id: string;
    target: string;
  }>(
    `SELECT source_system AS system, source_entity AS entity, source_id AS id,
            target_id AS target
       FROM migration_crosswalk WHERE target_table = $1`,
    [target],
  );
  // Every state of a row is in the ledger, under the name its table had then:
  // the trigger writes an insert with all its columns and an update with the
  // changed ones, whoever made it.
  const before = await client.query<{ id: string }>(
    `SELECT DISTINCT metadata->'pk'->>'id' AS id
       FROM audit_ledger, unnest($2::text[]) AS c(name)
      WHERE event_type = ANY($1::text[])
        AND (metadata->'diff'->c.name->>'new' IS NOT NULL
          OR metadata->'diff'->c.name->>'old' IS NOT NULL)`,
    [
      t.ledger.flatMap((n) => [`data.${n}.insert`, `data.${n}.update`]),
      t.ledgerColumns,
    ],
  );
  const survivor =
    t.merges === null
      ? (id: string) => id
      : await mergeSurvivors(client, t.merges);
  return {
    owners: new Map(owners.rows.map((o) => [o.id, o])),
    ownerOf: new Map(
      crosswalk.rows.map((r) => [sourceRowKey(r), survivor(r.target)]),
    ),
    linkedBefore: new Set(before.rows.map((r) => r.id)),
  };
}

export async function readOwners(
  client: Client,
): Promise<Record<LinkTarget, OwnerState>> {
  const states = {} as Record<LinkTarget, OwnerState>;
  for (const t of LINK_TARGETS) states[t] = await ownerState(client, t);
  return states;
}

/** Sets the planned links; a row that got a file meanwhile fails the transaction. */
export async function writeLinks(
  client: Client,
  links: readonly PlannedLink[],
): Promise<void> {
  for (const target of LINK_TARGETS) {
    const rows = links.filter((l) => l.target === target);
    if (rows.length === 0) continue;
    const { link, versioned } = TARGETS[target];
    const { rowCount } = await client.query(
      `UPDATE ${target} o
          SET ${link} = s.file, updated_at = now()
              ${versioned ? ", version = o.version + 1" : ""}
         FROM unnest($1::uuid[], $2::uuid[]) AS s(id, file)
        WHERE o.id = s.id AND o.${link} IS NULL`,
      [rows.map((r) => r.ownerId), rows.map((r) => r.fileId)],
    );
    if (rowCount !== rows.length)
      throw new ImportRefusal(`a row of ${target} changed during the run`);
  }
}
