import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  readEventTables,
  tableRows,
  videoFingerprint,
} from "../../src/old-platform-migration/events/event-tables.js";

const ID = /^\d{13}x\d+$/;
const sha = (name: string) =>
  createHash("sha256")
    .update(
      readFileSync(
        new URL(
          `../../src/old-platform-migration/events/${name}`,
          import.meta.url,
        ),
      ),
    )
    .digest("hex");
const countOf = (cells: readonly string[]) =>
  Object.fromEntries(
    [...new Set(cells)].map((c) => [c, cells.filter((x) => x === c).length]),
  );

/** #4612 — the tables are the ones of the Issue comment of 2026-12-29. */
describe("#4612 the committed tables of the old events", () => {
  it("#4612: 52 starts, each of its own event and a valid instant with a zone", () => {
    const rows = tableRows("old-event-starts.csv");
    expect(sha("old-event-starts.csv")).toBe(
      "11a552fc3e7c716179492262831ed284c1e602f872f07767d9b7bdd6742c69a8",
    );
    expect(rows).toHaveLength(52);
    for (const [id, at] of rows) {
      expect(id).toMatch(ID);
      expect(at).toMatch(
        /^202\d-\d{2}-\d{2}T\d{2}:\d{2}:00\+(02|04|05|06|07|08|10):00$/,
      );
      expect(Number.isNaN(Date.parse(at!))).toBe(false);
    }
    expect(countOf(rows.map((r) => r[2]!))).toEqual({
      "local-time": 28,
      instant: 14,
      evidence: 10,
    });
    expect(countOf(rows.map((r) => r[3]!))).toEqual({
      "programme-file": 48,
      description: 3,
      programme: 1,
    });
    expect(readEventTables().starts.size).toBe(52);
  });

  it("#4612: 978 recordings, each of its own event; 21 do not play, 8 of them are gone", () => {
    const rows = tableRows("old-recordings.csv");
    expect(sha("old-recordings.csv")).toBe(
      "b55c6e36e0b29c026493117c126aeccb0f03fc92faac735bd5ce0ea894f2eb01",
    );
    expect(rows).toHaveLength(978);
    for (const [id, video, duration, playable] of rows) {
      expect(id).toMatch(ID);
      expect(video).toMatch(/^[0-9a-f]{12}$/);
      // Only a video that is gone has no length.
      expect(duration).toMatch(playable === "yes" ? /^[1-9]\d*$/ : /^\d*$/);
    }
    expect(countOf(rows.map((r) => r[3]!))).toEqual({ yes: 957, no: 21 });
    expect(rows.filter((r) => r[2] === "")).toHaveLength(8);
    // The definition of the fingerprint, as `printf '%s' youtube:abcdefghi_1 | sha256sum` gives it.
    expect(videoFingerprint("youtube", "abcdefghi_1")).toBe("f471213926bd");
    const { recordings } = readEventTables();
    expect(recordings.size).toBe(978);
    for (const { durationSec } of recordings.values())
      if (durationSec !== null) expect(durationSec).toBeLessThan(86_400);
  });
});
