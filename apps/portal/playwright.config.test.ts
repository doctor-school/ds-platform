// @vitest-environment node
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import standConfig from "./playwright.config";

const matches = (path: string, patterns: unknown) =>
  [patterns].flat().some((p) => p instanceof RegExp && p.test(path));

it("EARS-23: the stand config selects no spec built on the live-room doubles (#5287)", () => {
  const root = fileURLToPath(new URL("./", import.meta.url));
  const onDoubles = globSync("e2e/**/*.spec.ts", { cwd: root }).filter((spec) =>
    /["']@ds\/e2e\/(live-room|kinescope-room)["']/.test(
      readFileSync(`${root}${spec}`, "utf8"),
    ),
  );
  // Both rooms are served by the CI tier's session double only.
  expect(onDoubles).not.toEqual([]);

  const selected = standConfig
    .projects!.filter((project) => project.testDir === "./e2e")
    .flatMap((project) =>
      onDoubles.filter(
        (spec) =>
          matches(`/${spec}`, project.testMatch) &&
          !matches(`/${spec}`, project.testIgnore),
      ),
    );
  expect(selected).toEqual([]);
});
