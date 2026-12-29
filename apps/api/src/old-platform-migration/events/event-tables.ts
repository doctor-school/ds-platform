import { readFileSync } from "node:fs";

/**
 * #4612 — two tables the lead made from the old programme files and the video
 * hosts (Issue comment of 2026-12-29); the export does not hold these facts.
 * They stand beside the import and reach the image as build assets
 * (`nest-cli.json`).
 */
export interface EventTables {
  /** Event id → the start of an in-person event outside Moscow time. */
  readonly starts: ReadonlyMap<string, Date>;
  /** Event id → its recording. */
  readonly recordings: ReadonlyMap<string, KnownRecording>;
}
/** The injection token of the committed tables. */
export const EVENT_TABLES = Symbol("EVENT_TABLES");

export interface KnownRecording {
  /** Null: the video is gone, and its length with it. */
  readonly durationSec: number | null;
  /** An embedded player plays it. */
  readonly playable: boolean;
  /** `<provider> <embed ref>` of the video that was measured. Undefined: `old-recording-refs.csv` has no line. */
  readonly video: string | undefined;
}

/** The rows of a table without its header line; no cell holds a comma or a quote. */
export const tableRows = (name: string): string[][] =>
  readFileSync(new URL(`./${name}`, import.meta.url), "utf8")
    .trimEnd()
    .split("\n")
    .slice(1)
    .map((line) => line.split(","));

export function readEventTables(): EventTables {
  const videos = new Map(
    tableRows("old-recording-refs.csv").map(([id, provider, ref]) => [
      id!,
      `${provider} ${ref}`,
    ]),
  );
  return {
    starts: new Map(
      tableRows("old-event-starts.csv").map(([id, at]) => [id!, new Date(at!)]),
    ),
    recordings: new Map(
      tableRows("old-recordings.csv").map(([id, duration, playable]) => [
        id!,
        {
          durationSec: duration === "" ? null : Number(duration),
          playable: playable === "yes",
          video: videos.get(id!),
        },
      ]),
    ),
  };
}
