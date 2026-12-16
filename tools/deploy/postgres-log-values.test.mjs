// tools/deploy/postgres-log-values.test.mjs — Issue #4865.
//
// The regression this locks: the production Postgres wrote a taken username into its
// log (`DETAIL:  Key (…)=(…)` of a unique violation), and from there into Loki. What
// the settings do on a running server is proved by the fixture-cluster test «4865» in
// ds-deploy-entrypoint.test.mjs; this file pins the settings and their place.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { DATA_PATH } from "./postgres-guard.mjs";

const REPO_ROOT = join(import.meta.dirname, "..", "..");
const read = (path) => readFileSync(join(REPO_ROOT, path), "utf8");
const SETTINGS = {
  log_error_verbosity: "terse",
  log_parameter_max_length: "0",
  log_parameter_max_length_on_error: "0",
};
/** Each `name = value` of the text, the last one winning as in Postgres; comments off. */
const settings = (text, pattern) =>
  Object.fromEntries(
    [...text.matchAll(pattern)].map(([, name, value]) => [
      name,
      value.replaceAll("'", ""),
    ]),
  );

test("4865: the data box sets the three log settings cluster-wide, outside the image inputs", () => {
  const sql = read(`${DATA_PATH}pg-boundary/log-without-values.sql`);
  assert.deepEqual(
    settings(sql, /^ALTER SYSTEM SET (\w+) = (\S+);$/gm),
    SETTINGS,
  );
});

test("4865: the role of prod:sql and the glitchtip database log no statement text", () => {
  const sql = read(`${DATA_PATH}pg-boundary/log-without-values.sql`);
  for (const scope of ["ROLE agent_ro", "DATABASE glitchtip"])
    assert.deepEqual(
      settings(
        sql,
        new RegExp(`^ +ALTER ${scope} SET (\\w+) = (\\S+);$`, "gm"),
      ),
      { log_min_error_statement: "panic", log_min_duration_statement: "-1" },
      scope,
    );
});

test("4865: the staging server carries the same three settings", () => {
  const conf = settings(
    read("infra/deploy/compose/stg-infra/postgres/postgresql.conf"),
    /^(\w+)\s*=\s*([^#\r\n]*?)\s*(?:#.*)?$/gm,
  );
  for (const [name, value] of Object.entries(SETTINGS))
    assert.equal(conf[name], value, name);
});
