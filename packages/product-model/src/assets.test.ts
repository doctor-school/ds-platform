// @vitest-environment node
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { MODEL_FILE, PUBLISHED_FILES } from "./assets";
import { SCENE_PARTS } from "./scene/framing";
import { unpackModel } from "./scene/unpack";

const published = fileURLToPath(
  new URL("../../../apps/portal/public/model/", import.meta.url),
);

describe("the published files", () => {
  it("EARS-10: every name carries the hash of the content", () => {
    for (const name of PUBLISHED_FILES) {
      const hash = createHash("sha256")
        .update(readFileSync(published + name))
        .digest("hex")
        .slice(0, 16);
      expect(name.split(".")[1]).toBe(hash);
    }
  });

  it("EARS-10: the folder holds the named files and nothing else", () => {
    expect(readdirSync(published).sort()).toEqual([...PUBLISHED_FILES].sort());
  });

  // The whole model, 5.4 MB: seconds on a busy machine.
  it("EARS-2: the published model unpacks into every part of the scene", async () => {
    const parts = await unpackModel(readFileSync(published + MODEL_FILE));
    expect([...parts.keys()].sort()).toEqual([...SCENE_PARTS].sort());
  }, 30_000);
});
