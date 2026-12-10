import { describe, expect, it } from "vitest";

import { JOINED_FIELDS, type JoinedField, type JoinedPerson } from "./join.js";
import type { KeyedPerson } from "./person-key.js";
import { provenanceRecords } from "./provenance.js";

/**
 * #4604 (ADR-0016 §2.20) — the old-platform records a keyed person is traced
 * to in `migration_crosswalk`. Every value is synthetic (made-up ids).
 */
const fields = Object.fromEntries(
  Object.keys(JOINED_FIELDS).map((f) => [f, ""]),
) as Record<JoinedField, string>;

const member = (
  bubble: Record<string, string> | null,
  webUsers: Record<string, string>[],
): JoinedPerson => ({
  bubbleUserId: bubble?.["unique id"] ?? null,
  webUserIds: webUsers.map((r) => r["id"] ?? ""),
  fields,
  createdAt: null,
  modifiedAt: null,
  bubbleRow: bubble,
  webUserRows: webUsers,
});

const keyed = (...members: JoinedPerson[]): KeyedPerson => ({
  key: "person@example.test",
  members,
  fields,
  createdAt: null,
  modifiedAt: null,
  bubbleUserIds: members.flatMap((m) =>
    m.bubbleUserId === null ? [] : [m.bubbleUserId],
  ),
  webUserIds: members.flatMap((m) => m.webUserIds),
});

describe("#4604 provenance records of a keyed person", () => {
  it("§2.20: every Bubble user and every WebUser row of every member is one record, each with its own last change in the source", () => {
    const records = provenanceRecords(
      keyed(
        member(
          { "unique id": "b-1", "Modified Date": "Sep 01, 2023 10:00 am" },
          [
            { id: "w-1", "@dateChanged": "Fri Sep 01 10:00:00 UTC 2023" },
            { id: "w-3", "@dateChanged": "Wed Oct 02 10:00:00 UTC 2024" },
          ],
        ),
        member(null, [{ id: "w-2", "@dateChanged": "" }]),
      ),
    );
    expect(
      records.map((r) => [
        r.sourceSystem,
        r.sourceEntity,
        r.sourceId,
        r.sourceModifiedAt?.toISOString() ?? null,
      ]),
    ).toEqual([
      ["bubble", "users", "b-1", "2023-09-01T10:00:00.000Z"],
      ["directual", "webuser", "w-1", "2023-09-01T10:00:00.000Z"],
      ["directual", "webuser", "w-3", "2024-10-02T10:00:00.000Z"],
      ["directual", "webuser", "w-2", null],
    ]);
  });

  it("§2.20: a record without an id, or met twice, is traced once or not at all", () => {
    const records = provenanceRecords(
      keyed(
        member(null, [{ id: "" }, { id: "w-1" }]),
        member(null, [{ id: "w-1" }]),
      ),
    );
    expect(records.map((r) => r.sourceId)).toEqual(["w-1"]);
  });
});
