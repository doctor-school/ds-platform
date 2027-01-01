import { CANONICAL_IMAGE_MIME } from "@ds/schemas";

import {
  survive,
  type MigrationSourceSystem,
} from "../cleansing/people-level.js";
import type { SourceRecordKey } from "../source-traces.js";
import {
  KIND_PRECEDENCE,
  type FileKind,
  type LinkTarget,
} from "./file-columns.js";
import type { ManifestEntry } from "./files-input.js";
import { FILE_ENTITY, type OldFile } from "./old-files.js";
import type { StoredForm, Undecodable } from "./stored-form.js";

// ── contents ──────────────────────────────────────────────────────────────────

/** What the raw columns say of an address. */
export interface AddressUse {
  readonly kinds: ReadonlySet<FileKind>;
  /** Whose table holds it; `bubble` where both do. */
  readonly system: "bubble" | "directual";
}

/** One distinct downloaded content. */
export interface Content {
  readonly sha256: string;
  readonly path: string;
  /** In the order of the manifest. */
  readonly addresses: readonly string[];
  /** `attachment`: no column with a kind names any of its addresses. */
  readonly kind: FileKind;
  /**
   * `new` — to be stored; `carried` — an earlier run stored it; `removed` — it
   * did, and an editor has replaced or removed the file since: it does not
   * come back, under a new address either.
   */
  readonly state: "new" | "carried" | "removed";
  readonly file: OldFile | null;
}

/** The manifest, the raw columns and the earlier runs → the contents. Pure. */
export function planContents(
  manifest: readonly ManifestEntry[],
  uses: ReadonlyMap<string, AddressUse>,
  carried: ReadonlyMap<string, OldFile>,
): Content[] {
  const bySha = new Map<string, { path: string; addresses: string[] }>();
  for (const e of manifest) {
    if (e.sha256 === null) continue;
    const c = bySha.get(e.sha256) ?? { path: e.path, addresses: [] };
    c.addresses.push(e.address);
    bySha.set(e.sha256, c);
  }
  return [...bySha].map(([sha256, { path, addresses }]) => {
    const kinds = new Set(
      addresses.flatMap((a) => [...(uses.get(a)?.kinds ?? [])]),
    );
    const known = addresses.flatMap((a) => carried.get(a) ?? []);
    const file = known.find((f) => f.held !== null) ?? known[0] ?? null;
    const kind =
      file?.held?.kind ??
      KIND_PRECEDENCE.find((k) => kinds.has(k)) ??
      "attachment";
    const state =
      file === null ? "new" : file.held === null ? "removed" : "carried";
    return { sha256, path, addresses, kind, state, file };
  });
}

// ── files ─────────────────────────────────────────────────────────────────────

/** A stored form without its bytes, or why there is none. */
export type Prepared = Omit<StoredForm, "body"> | Undecodable;

export interface NewFile extends Omit<StoredForm, "body"> {
  readonly id: string;
  readonly kind: FileKind;
  readonly sourceUrl: string;
}

export type AddressOutcome =
  | "stored"
  | "carried"
  | "removed"
  | "missing"
  | "notInManifest"
  | "undecodable";

/** The file an address stands for. */
export interface AddressFile {
  readonly fileId: string;
  /** Every browser shows it; not so a HEIC picture or a PDF. */
  readonly picture: boolean;
}

const addressFile = (fileId: string, mimeType: string): AddressFile => ({
  fileId,
  picture: mimeType === CANONICAL_IMAGE_MIME,
});

export interface FilesPlan {
  readonly files: readonly NewFile[];
  readonly traces: readonly {
    readonly record: SourceRecordKey;
    readonly targetId: string;
  }[];
  /** Every address of the manifest and of the raw columns, once. */
  readonly addresses: readonly {
    readonly address: string;
    readonly outcome: AddressOutcome;
    readonly reason?: string;
  }[];
  readonly contents: readonly {
    readonly kind: FileKind;
    readonly outcome: "stored" | "carried" | "removed" | "undecodable";
    readonly reason?: Undecodable;
  }[];
  /** Address → the file it now stands for. */
  readonly fileOf: ReadonlyMap<string, AddressFile>;
}

/** Contents + their stored forms → the `files` and crosswalk rows. Pure but for the new ids. */
export function planFiles(input: {
  readonly manifest: readonly ManifestEntry[];
  readonly uses: ReadonlyMap<string, AddressUse>;
  readonly carried: ReadonlyMap<string, OldFile>;
  readonly contents: readonly Content[];
  /** By the sha256 of the content; one for every `new` content. */
  readonly prepared: ReadonlyMap<string, Prepared>;
  /** `files` rows of earlier runs by storage key. */
  readonly byKey: ReadonlyMap<string, string>;
  readonly newId: () => string;
}): FilesPlan {
  const { manifest, uses, carried, contents, prepared, byKey, newId } = input;
  const files = new Map<string, NewFile>();
  const traces: FilesPlan["traces"][number][] = [];
  const fileOf = new Map<string, AddressFile>();
  const contentOf = new Map<string, FilesPlan["contents"][number]>();

  for (const [address, { fileId, held }] of carried)
    if (held !== null) fileOf.set(address, addressFile(fileId, held.mimeType));

  for (const c of contents) {
    let file: AddressFile | null = null;
    if (c.state === "carried" && c.file?.held)
      file = addressFile(c.file.fileId, c.file.held.mimeType);
    if (c.state === "new") {
      const p = prepared.get(c.sha256)!;
      if (typeof p === "string") {
        contentOf.set(c.sha256, {
          kind: c.kind,
          outcome: "undecodable",
          reason: p,
        });
        continue;
      }
      // Two contents can be one picture once stored: one row, the first kind.
      const twin = files.get(p.storageKey);
      const id = twin?.id ?? byKey.get(p.storageKey) ?? newId();
      if (!byKey.has(p.storageKey))
        files.set(p.storageKey, {
          ...p,
          id,
          kind: KIND_PRECEDENCE.find((k) => k === twin?.kind || k === c.kind)!,
          sourceUrl: twin?.sourceUrl ?? c.addresses[0]!,
        });
      file = addressFile(id, p.mimeType);
    }
    contentOf.set(c.sha256, {
      kind: c.kind,
      outcome: c.state === "new" ? "stored" : c.state,
    });
    if (file === null) continue;
    for (const address of c.addresses) {
      if (carried.has(address)) continue;
      fileOf.set(address, file);
      traces.push({
        record: {
          // Bubble's too where no column names it, whatever host it is on.
          system: uses.get(address)?.system ?? "bubble",
          entity: FILE_ENTITY,
          id: address,
          modifiedAt: null,
        },
        targetId: file.fileId,
      });
    }
  }

  const listed = new Set(manifest.map((e) => e.address));
  const known = (address: string): "carried" | "removed" | undefined => {
    const file = carried.get(address);
    return file && (file.held === null ? "removed" : "carried");
  };
  return {
    files: [...files.values()],
    traces,
    contents: [...contentOf.values()],
    fileOf,
    addresses: [
      ...manifest.map((e): FilesPlan["addresses"][number] => {
        const { address } = e;
        const outcome = known(address);
        if (outcome) return { address, outcome };
        if (e.sha256 === null)
          return { address, outcome: "missing", reason: e.reason };
        const c = contentOf.get(e.sha256)!;
        // A new address of a carried content is traced by this run.
        return {
          address,
          outcome: c.outcome === "carried" ? "stored" : c.outcome,
        };
      }),
      ...[...uses.keys()]
        .filter((address) => !listed.has(address))
        .map((address): FilesPlan["addresses"][number] => ({
          address,
          outcome: known(address) ?? "notInManifest",
        })),
    ],
  };
}

// ── links ─────────────────────────────────────────────────────────────────────

/** One raw row whose column of a link target holds an address. */
export interface LinkSource {
  readonly target: LinkTarget;
  readonly system: MigrationSourceSystem;
  /** `migration_crosswalk.source_entity`. */
  readonly entity: string;
  readonly id: string;
  readonly addresses: readonly string[];
  readonly modifiedAt: Date | null;
  /** #5331: of one company under several old titles, the row of the one that stays. */
  readonly titleStays?: boolean;
}

export const sourceRowKey = (r: Pick<LinkSource, "system" | "entity" | "id">) =>
  `${r.system}:${r.entity}:${r.id}`;

/** A row a file can be linked to. */
export interface OwnerRow {
  readonly id: string;
  /** Not retired; an account not deactivated either. */
  readonly open: boolean;
  readonly linked: boolean;
  /** Visitors see the row. */
  readonly published: boolean;
}

export interface OwnerState {
  readonly owners: ReadonlyMap<string, OwnerRow>;
  /** `sourceRowKey` → the DS row that stands for it now. */
  readonly ownerOf: ReadonlyMap<string, string>;
  /** The rows that ever had a file, from the audit ledger. */
  readonly linkedBefore: ReadonlySet<string>;
}

export const LINK_OUTCOMES = [
  "set",
  "alreadyLinked",
  /** It had a file and an editor or the person took it away. */
  "linkCleared",
  "ownerClosed",
  /** The source row has no DS row yet; a later run sets the link. */
  "ownerNotCarried",
  /** Its only files are no picture a page can show, a HEIC photo for one. */
  "notAPicture",
  "noFile",
] as const;
export type LinkOutcome = (typeof LINK_OUTCOMES)[number];

export interface PlannedLink {
  readonly target: LinkTarget;
  readonly ownerId: string;
  /** Visitors see the picture as soon as the run commits. */
  readonly published: boolean;
  readonly fileId: string;
}

export interface LinksPlan {
  readonly links: readonly PlannedLink[];
  /** One per DS row, and one per source row that has none. */
  readonly outcomes: readonly {
    readonly target: LinkTarget;
    readonly outcome: LinkOutcome;
  }[];
}

/**
 * A link fills a gap: the row stands, has no file and never had one. The
 * winner among the photos of one row is the people import's comparison
 * (`survive`, ADR-0016 design §2.20); an address with no file, or
 * with one no browser shows, is an empty value. The logo of a title that stays
 * (`../projects/joined-partners.ts`) goes before the date, as a confirmed value.
 */
export function planLinks(
  sources: readonly LinkSource[],
  stateOf: Readonly<Record<LinkTarget, OwnerState>>,
  fileOf: FilesPlan["fileOf"],
): LinksPlan {
  const links: PlannedLink[] = [];
  const outcomes: LinksPlan["outcomes"][number][] = [];
  const byOwner = new Map<
    string,
    { target: LinkTarget; owner: OwnerRow; rows: LinkSource[] }
  >();
  for (const row of sources) {
    const { target } = row;
    const id = stateOf[target].ownerOf.get(sourceRowKey(row));
    const owner = id === undefined ? undefined : stateOf[target].owners.get(id);
    if (owner === undefined) {
      outcomes.push({ target, outcome: "ownerNotCarried" });
      continue;
    }
    const key = `${target}:${owner.id}`;
    const held = byOwner.get(key) ?? { target, owner, rows: [] };
    held.rows.push(row);
    byOwner.set(key, held);
  }
  for (const { target, owner, rows } of byOwner.values()) {
    const outcome = ((): LinkOutcome => {
      if (!owner.open) return "ownerClosed";
      if (owner.linked) return "alreadyLinked";
      if (stateOf[target].linkedBefore.has(owner.id)) return "linkCleared";
      const filesOf = (r: LinkSource) =>
        r.addresses.flatMap((a) => fileOf.get(a) ?? []);
      const { winner } = survive(
        rows.map((r) => ({
          value: filesOf(r).find((f) => f.picture)?.fileId ?? null,
          confirmed: r.titleStays === true,
          modifiedAt: r.modifiedAt,
          source: r.system,
          rowId: r.id,
        })),
        {
          key: (f) => f ?? "",
          completeness: () => 0,
          isEmpty: (f) => f === null,
        },
      );
      if (!winner?.value)
        return rows.some((r) => filesOf(r).length > 0)
          ? "notAPicture"
          : "noFile";
      const { id: ownerId, published } = owner;
      links.push({ target, ownerId, published, fileId: winner.value });
      return "set";
    })();
    outcomes.push({ target, outcome });
  }
  return { links, outcomes };
}
