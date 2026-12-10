import type { OldPlatformImportSource } from "@ds/schemas";

/**
 * 043 EARS-1 — the exports a run requires, how each is recognised in the
 * source directory (at any depth: the archive keeps `bubble/` and
 * `directual/` side by side), its delimiter and the columns the run cannot do
 * without. File names follow the old platforms' own export naming: Bubble
 * writes `export_All-<Type>s_<date>_<time>.csv` with `,`, Directual writes
 * `<structure>.csv` with `;` and a UTF-8 BOM. Column names are the exports'
 * header names (legacy recon §3), never a person's value.
 *
 * `requiredColumns` holds the columns the merged pipeline reads; each sibling
 * slice adds the columns it starts reading (seams: #4366 reads the
 * dictionaries' titles, #4368 reads the additional-contact columns). The
 * `WebUser` export repeats `@dateCreated` / `@dateChanged` (first and last
 * columns); the reader keeps the last, the filled one.
 */
export interface ExportSource {
  readonly key: OldPlatformImportSource;
  readonly file: RegExp;
  readonly delimiter: "," | ";";
  readonly requiredColumns: readonly string[];
}

export const OLD_PLATFORM_EXPORT_SOURCES: readonly ExportSource[] = [
  {
    key: "bubbleUsers",
    file: /^export_All-Users_.*\.csv$/i,
    delimiter: ",",
    requiredColumns: ["unique id", "email", "Creation Date", "Modified Date"],
  },
  {
    key: "webUsers",
    file: /^WebUser\.csv$/i,
    delimiter: ";",
    requiredColumns: [
      "id",
      "bubble_id",
      "email",
      "@dateCreated",
      "@dateChanged",
    ],
  },
  {
    key: "additionalEmails",
    file: /^export_All-additionalUserEmails_.*\.csv$/i,
    delimiter: ",",
    requiredColumns: ["unique id"],
  },
  {
    key: "additionalPhones",
    file: /^export_All-additionalUserPhones_.*\.csv$/i,
    delimiter: ",",
    requiredColumns: ["unique id"],
  },
  {
    key: "bubbleSpecialties",
    file: /^export_All-specialt[a-z]*_.*\.csv$/i,
    delimiter: ",",
    requiredColumns: ["unique id"],
  },
  {
    key: "directualSpecialities",
    file: /^speciality\.csv$/i,
    delimiter: ";",
    requiredColumns: ["id"],
  },
];
