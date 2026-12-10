import * as schema from "@ds/db/schema";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import {
  NOT_PERSON_REFERENCES,
  PERSON_REFERENCES_WITHOUT_FK,
} from "./people-merge.service.js";

/**
 * #4604 — a merge refuses a merged row that other rows reference. Foreign keys
 * to `users.id` are found by catalog introspection; a person reference with no
 * foreign key is only found through the hand list, so this scan of the Drizzle
 * schema fails when a uuid column named `*person_id` / `*user_id` /
 * `subject_id` has no foreign key to `users` and is in neither list.
 */
const PERSON_COLUMN = /(^|_)(person_id|user_id)$|^subject_id$/;

function unlinkedPersonColumns(): string[] {
  const out: string[] = [];
  for (const value of Object.values(schema)) {
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value);
    const linked = new Set(
      config.foreignKeys.flatMap((fk) => {
        const ref = fk.reference();
        return getTableConfig(ref.foreignTable).name === "users"
          ? ref.columns.map((c) => c.name)
          : [];
      }),
    );
    for (const column of config.columns)
      if (
        column.getSQLType() === "uuid" &&
        PERSON_COLUMN.test(column.name) &&
        !linked.has(column.name)
      )
        out.push(`${config.name}.${column.name}`);
  }
  return out.sort();
}

describe("#4604 people: person references without a foreign key", () => {
  it("#4604 people: every uuid person column without a foreign key to users is listed — a reference the merge checks, or an exclusion with its reason", () => {
    const listed = [
      ...PERSON_REFERENCES_WITHOUT_FK.map((r) => `${r.table}.${r.column}`),
      ...NOT_PERSON_REFERENCES.map((r) => `${r.table}.${r.column}`),
    ].sort();
    expect(listed).toEqual(unlinkedPersonColumns());
    expect(
      PERSON_REFERENCES_WITHOUT_FK.map((r) => `${r.table}.${r.column}`),
    ).toEqual(
      expect.arrayContaining([
        "points_accounts.subject_id",
        "points_facts.person_id",
      ]),
    );
    for (const r of NOT_PERSON_REFERENCES) expect(r.reason).not.toBe("");
  });
});
