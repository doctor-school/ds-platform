import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import { deadlockEntries } from "./postgres-deadlocks.mjs";

const LOG = [
  "2026-12-24 09:00:00.000 UTC [70] ERROR:  duplicate key value violates unique constraint",
  "2026-12-24 09:00:00.000 UTC [70] DETAIL:  Key (email)=(private@example.test) already exists.",
  "2026-12-24 09:00:01.000 UTC [81] ERROR:  deadlock detected",
  "2026-12-24 09:00:01.000 UTC [81] DETAIL:  Process 81 waits for AccessExclusiveLock on relation 16500 of database 16384; blocked by process 95.",
  "\tProcess 95 waits for ShareLock on transaction 900; blocked by process 81.",
  '\tProcess 81: ALTER TABLE "events" ADD COLUMN "partner_ref" text',
  "\tProcess 95: UPDATE users SET email = 'private@example.test', note = 'it''s'",
  "\t\t WHERE id = 1",
  "2026-12-24 09:00:01.000 UTC [81] HINT:  See server log for query details.",
  '2026-12-24 09:00:01.000 UTC [81] STATEMENT:  ALTER TABLE "events" ADD COLUMN "partner_ref" text',
  "2026-12-24 09:00:02.000 UTC [70] LOG:  checkpoint starting: time token=secret",
].join("\n");

test("#5048: a deadlock entry is printed with both statements and nothing else of the log", () => {
  const entries = deadlockEntries(LOG);
  assert.equal(entries.length, 1);
  assert.match(entries[0], /Process 81: ALTER TABLE "events"/);
  assert.match(entries[0], /Process 95: UPDATE users SET email = '…'/);
  assert.match(entries[0], /WHERE id = 1/);
  assert.match(entries[0], /STATEMENT: {2}ALTER TABLE/);
  assert.doesNotMatch(entries[0], /private|secret|duplicate|checkpoint|it's/);
});

test("#5048: interleaved lines of another process stay out, two deadlocks give two entries", () => {
  const other = "2026-12-24 09:00:01.000 UTC [70] ERROR:  other token=secret";
  const lines = LOG.split("\n");
  lines.splice(8, 0, other);
  const entries = deadlockEntries([...lines, ...lines].join("\n"));
  assert.equal(entries.length, 2);
  for (const entry of entries) {
    assert.match(entry, /HINT/);
    assert.doesNotMatch(entry, /secret/);
  }
  assert.deepEqual(deadlockEntries("nothing here"), []);
});

test("#5048: an apostrophe in a comment or a cut literal hides no statement and shows no value", () => {
  for (const first of [
    "UPDATE a SET b = 1 -- the person's source",
    "UPDATE a SET b = 1 /* the person's source */",
    "UPDATE a SET b = 'private cut by the serv",
  ]) {
    const [entry] = deadlockEntries(
      [
        "2026-12-24 09:00:01.000 UTC [10] ERROR:  deadlock detected",
        "2026-12-24 09:00:01.000 UTC [10] DETAIL:  Process 10 waits for ShareLock; blocked by process 11.",
        `\tProcess 10: ${first}`,
        "\tProcess 11: UPDATE users SET email = 'private@example.test' WHERE id = 1",
        "2026-12-24 09:00:01.000 UTC [10] HINT:  See server log for query details.",
        `2026-12-24 09:00:01.000 UTC [10] STATEMENT:  ${first}`,
      ].join("\n"),
    );
    assert.match(entry, /Process 10: UPDATE a SET b = /);
    assert.match(
      entry,
      /Process 11: UPDATE users SET email = '…' WHERE id = 1/,
    );
    assert.match(entry, /HINT/);
    assert.match(entry, /STATEMENT: {2}UPDATE a SET b = /);
    assert.doesNotMatch(entry, /private/);
  }
});

test("#5048: every api-e2e leg prints the deadlocks after a failed test tier", () => {
  const { steps } = parse(
    readFileSync(
      new URL("../../.github/workflows/ci.yml", import.meta.url),
      "utf8",
    ),
  ).jobs["api-e2e"];
  const tier = steps.findIndex((s) => s.name === "Run the api test tier");
  const print = steps.findIndex(
    (s) => s.run === "node tools/ci/postgres-deadlocks.mjs ds-postgres",
  );
  assert.ok(tier >= 0 && print > tier);
  assert.equal(steps[print].if, "failure()");
});
