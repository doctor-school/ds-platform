import type { StoredFile } from "@ds/db";

import type { MigrationSourceSystem } from "../cleansing/people-level.js";
import type { RawTable } from "../raw-layer.js";

export type FileKind = StoredFile["kind"];

/** The rows an old file can be linked to; `./files-state.ts` names their columns. */
export const LINK_TARGETS = [
  "users",
  "experts",
  "organisations",
  "projects",
] as const;
export type LinkTarget = (typeof LINK_TARGETS)[number];

/** How the row that holds the address becomes a DS row, and how new its value is. */
export interface FileLink {
  readonly target: LinkTarget;
  /** `migration_crosswalk.source_system` of the row; its entity is the table. */
  readonly system: MigrationSourceSystem;
  readonly id: string;
  readonly modified: string;
  /** The title, where the list of `../projects/joined-partners.ts` names rows by it. */
  readonly title?: string;
}

export interface FileColumn {
  readonly schema: RawTable["schema"];
  readonly table: string;
  readonly column: string;
  readonly kind: FileKind;
  readonly link?: FileLink;
}

const bubble = (target: LinkTarget): FileLink => ({
  target,
  system: "bubble",
  id: "unique id",
  modified: "Modified Date",
});

const file = (
  schema: RawTable["schema"],
  table: string,
  column: string,
  kind: FileKind,
  link?: FileLink,
): FileColumn => ({
  schema,
  table,
  column,
  kind,
  ...(link === undefined ? {} : { link }),
});

/**
 * #4606 — which raw column holds addresses of which kind of file, and the DS
 * row it is linked to (the mapping register, `tools/old-platform/mapping`).
 * The one place that gives a file its kind: a file no column here holds is an
 * `attachment` (`./files-plan.ts`).
 */
export const FILE_COLUMNS: readonly FileColumn[] = [
  file("bubble", "users", "profilePhoto", "person_photo", bubble("users")),
  file("directual", "webuser", "profilePhoto", "person_photo", {
    target: "users",
    system: "directual",
    id: "id",
    modified: "@dateChanged_2",
  }),
  file("directual", "all_users", "avatar", "person_photo", {
    target: "users",
    system: "intake-2024",
    id: "id",
    modified: "@dateChanged",
  }),
  file("bubble", "speakers", "photo", "expert_photo", bubble("experts")),
  file("bubble", "partners", "logo", "logo", {
    ...bubble("organisations"),
    title: "title",
  }),
  file("bubble", "projects", "cover", "cover", bubble("projects")),
  // No link here: `../programmes/` links the posters and the programme files and
  // finds the file through `readOldFiles` (`./old-files.ts`).
  file("bubble", "events", "place_image", "poster"),
  file("directual", "event", "place_image", "poster"),
  file("bubble", "eventprogramfiles", "file", "programme_file"),
  file("bubble", "events", "program_file", "programme_file"),
  file("directual", "event", "program_file", "programme_file"),
  // No link here either: the same import fills `event_photos`.
  file("bubble", "events", "report_photos", "event_photo"),
  file("directual", "event", "report_photos", "event_photo"),
  // Kept without an owner (register: park).
  file("bubble", "events", "logo", "logo"),
  file("bubble", "projects", "logo", "logo"),
  file("directual", "event", "logo", "logo"),
  file("directual", "partner", "logo", "logo"),
  file("directual", "project", "logo", "logo"),
  file("bubble", "news", "newsCover", "cover"),
  file("directual", "project", "cover", "cover"),
];

/** The kind of a file used under several: the first of them here. */
export const KIND_PRECEDENCE: readonly FileKind[] = [
  "expert_photo",
  "person_photo",
  "logo",
  "cover",
  "poster",
  "programme_file",
  "event_photo",
  "document",
  "attachment",
];

export const rawTableKey = (t: Pick<FileColumn, "schema" | "table">) =>
  `${t.schema}.${t.table}`;

/** The raw tables of `FILE_COLUMNS`, each once, with the columns the run reads. */
export const RAW_FILE_TABLES: Readonly<Record<string, RawTable>> = (() => {
  const columns = new Map<string, Set<string>>();
  for (const c of FILE_COLUMNS) {
    const held = columns.get(rawTableKey(c)) ?? new Set<string>();
    held.add(c.column);
    if (c.link !== undefined) {
      held.add(c.link.id).add(c.link.modified);
      if (c.link.title !== undefined) held.add(c.link.title);
      // The zone of a Bubble export is read from it (`../cleansing/source-dates.ts`).
      if (c.schema === "bubble") held.add("Creation Date");
    }
    columns.set(rawTableKey(c), held);
  }
  return Object.fromEntries(
    FILE_COLUMNS.map((c) => [
      rawTableKey(c),
      {
        schema: c.schema,
        table: c.table,
        columns: [...columns.get(rawTableKey(c))!],
      },
    ]),
  );
})();
