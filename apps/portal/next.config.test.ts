// @vitest-environment node
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { describe, expect, it } from "vitest";

import config from "./next.config";

const files = readdirSync(
  fileURLToPath(new URL("./public/model/", import.meta.url)),
);

async function cacheControl(path: string): Promise<string | undefined> {
  const rules = (await config.headers?.()) ?? [];
  return rules
    .filter((rule) => getPathMatch(rule.source, { strict: true })(path))
    .flatMap((rule) => rule.headers)
    .find((header) => header.key === "Cache-Control")?.value;
}

describe("the cache of the 3D model page (053)", () => {
  it("EARS-10: every file with a hash in its name is cached for good", async () => {
    // The model, its two posters and the shadows of the nine places.
    expect(files).toHaveLength(12);
    for (const file of files)
      expect(await cacheControl(`/model/${file}`)).toBe(
        "public, max-age=31536000, immutable",
      );
  });

  it("EARS-10: the page itself and a file this build does not have are not", async () => {
    for (const path of [
      "/model",
      "/model/",
      "/model/model.bin",
      "/model/poster.webp",
      "/model/model.0123456789abcdef.bin",
      "/",
    ])
      expect(await cacheControl(path)).toBeUndefined();
  });
});
