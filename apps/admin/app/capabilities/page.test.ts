import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { CapabilityMapProps } from "@/components/capability-map";

vi.mock("@/components/capability-map", () => ({ CapabilityMap: () => null }));

const contentDir = fileURLToPath(
  new URL("../../../../packages/capabilities/content", import.meta.url),
);

interface StoredRecord {
  source: { rules: string[]; code: string[]; live_check?: string };
}

describe("051 EARS-3 what the page hands to the browser", () => {
  it("051 EARS-3: no source field and no code path, rule or live check of any record", async () => {
    const { default: CapabilitiesPage } = await import("./page");
    const props = CapabilitiesPage().props as CapabilityMapProps;
    const handed = JSON.stringify(props);

    const stored = readdirSync(contentDir)
      .filter((file) => file !== "topics.json")
      .flatMap(
        (file) =>
          JSON.parse(
            readFileSync(path.join(contentDir, file), "utf8"),
          ) as StoredRecord[],
      );
    expect(props.map.records).toHaveLength(stored.length);
    expect(handed).not.toContain('"source"');
    expect(handed).not.toMatch(/EARS-\d|#\d{3,}/);
    for (const { source } of stored)
      for (const text of [...source.code, source.live_check ?? "live_check"])
        expect(handed).not.toContain(text);
  });
});
