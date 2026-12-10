import type { KeyedPerson } from "./person-key.js";
import {
  parseBubbleDate,
  parseDirectualDate,
} from "../old-platform-migration/cleansing/source-dates.js";

/**
 * One old-platform record a migrated account is traced to in
 * `migration_crosswalk` (ADR-0016 design §2.20): its source, its id there and
 * its own last change in the source.
 */
export interface ProvenanceRecord {
  readonly sourceSystem: "bubble" | "directual";
  readonly sourceEntity: "users" | "webuser";
  readonly sourceId: string;
  readonly sourceModifiedAt: Date | null;
}

/**
 * #4604 — every Bubble user and every `WebUser` row folded into the person,
 * each traced on its own row, so a merged person keeps every old id (§2.20).
 * `source_entity` names the raw-layer table. A record with no id is not
 * traced, and a record met twice is traced once (the crosswalk key is unique).
 */
export function provenanceRecords(
  person: KeyedPerson,
): readonly ProvenanceRecord[] {
  const records = new Map<string, ProvenanceRecord>();
  const add = (record: ProvenanceRecord) => {
    if (record.sourceId === "") return;
    const key = `${record.sourceSystem}/${record.sourceId}`;
    if (!records.has(key)) records.set(key, record);
  };
  for (const member of person.members) {
    if (member.bubbleRow !== null && member.bubbleUserId !== null)
      add({
        sourceSystem: "bubble",
        sourceEntity: "users",
        sourceId: member.bubbleUserId,
        sourceModifiedAt: parseBubbleDate(
          member.bubbleRow["Modified Date"] ?? "",
        ),
      });
    for (const row of member.webUserRows)
      add({
        sourceSystem: "directual",
        sourceEntity: "webuser",
        sourceId: row["id"] ?? "",
        sourceModifiedAt: parseDirectualDate(row["@dateChanged"] ?? ""),
      });
  }
  return [...records.values()];
}
