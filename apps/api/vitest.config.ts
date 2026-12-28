import { readFileSync } from "node:fs";

import { defineConfig } from "vitest/config";

// CI runs this tier in parts (#5085, tools/ci/test-parts.mjs): a JSON array of the
// files one process owns. Unset, the whole tier runs.
const partFiles = process.env.API_TEST_FILES;

export default defineConfig({
  test: {
    environment: "node",
    // `test/**/*.spec.ts` as well as the e2e suffix: a pure-unit spec whose
    // FIXTURES must not ship in the api build lives under `test/` (tsconfig
    // includes `src/**/*` and excludes `test`), and it is still a unit test — so
    // it keeps the plain `.spec.ts` name rather than pretending to be an e2e.
    include: partFiles
      ? (JSON.parse(readFileSync(partFiles, "utf8")) as string[])
      : ["test/**/*.e2e-spec.ts", "test/**/*.spec.ts", "src/**/*.spec.ts"],
    globals: false,
    globalSetup: ["./test/setup/migrate.ts"],
    // Per-file environment every suite shares (see the file for why).
    setupFiles: ["./test/setup/test-env.ts"],
    // The e2e suites boot DatabaseModule and write/read/delete rows against a
    // single shared Postgres (the dev-stand locally, the `api-e2e` service
    // container on CI). Running files in parallel processes contends on that one
    // database (transaction locks, pool pressure) and makes write-heavy suites
    // like auth (003 F1) flaky even with per-test-unique identifiers. Serialize
    // file execution — the suites are small and fast — so the shared DB sees one
    // file at a time. CI runs several such processes, each on a database of its own
    // (#5085). Pure-unit `*.spec.ts` are unaffected by the slowdown.
    fileParallelism: false,
  },
});
