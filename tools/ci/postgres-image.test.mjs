import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

it("5054: the dev, stage and CI image pins the pg_partman worker fix for PostgreSQL 17.12", () => {
  const dockerfile = readFileSync(new URL("../../infra/dev-stand/postgres/Dockerfile", import.meta.url), "utf8");
  const commands = dockerfile.replace(/\\\r?\n/g, " ").split(/\r?\n/);
  const install = commands.find((line) => /^RUN .*apt-get install\b.*postgresql-17-partman\b/.test(line));
  assert.ok(install, "the stand image must install pg_partman");
  assert.match(install, /\spostgresql-17-partman=5\.5\.1-1\.pgdg12\+1(?:\s|$)/);
});
