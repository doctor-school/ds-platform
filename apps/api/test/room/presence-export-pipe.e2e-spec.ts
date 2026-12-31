import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { text } from "node:stream/consumers";
import { EventPresenceSchema } from "@ds/schemas";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";

// 006 EARS-5 (#5290) — what the operator gets from `presence:export` through a
// pipe. The command runs under pnpm and tsx, behind a shell pipe; without
// `--filter`, which turns every failure code into 1. No Node pipe here:
// the stdio "pipe" of Node is a socket with a larger buffer, which hides the cut.
// Runs on the stand's Postgres; skips when DATABASE_URL or IDP_ISSUER is absent.
const API_DIR = resolve(__dirname, "../..");
const PEOPLE = 400;
/** What a pipe holds before its reader takes anything. */
const PIPE_BUFFER = 65_536;

/** Waits after the first byte, so that the writer meets a full pipe. */
const SLOW_READER = "{ head -c 1; sleep 1; cat; }";
const READER_THAT_LEAVES = "head -c 1";

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

async function presenceExport(
  args: readonly string[],
  reader = SLOW_READER,
): Promise<Run> {
  const child = spawn(
    "sh",
    [
      "-c",
      `{ pnpm presence:export "$@"; echo $? >&3; } | ${reader}`,
      "sh",
      ...args,
    ],
    { cwd: API_DIR, stdio: ["ignore", "pipe", "pipe", "pipe"] },
  );
  const [stdout, stderr, code] = await Promise.all([
    text(child.stdout!),
    text(child.stderr!),
    text(child.stdio[3] as NodeJS.ReadableStream),
  ]);
  return { code: Number(code), stdout, stderr };
}

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "006 EARS-5 presence:export through a pipe (e2e)",
  () => {
    const eventId = randomUUID();
    const subs = `export-pipe-${eventId}-`;
    let pool: pg.Pool;

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      await pool.query(
        `INSERT INTO events (id, slug, title, school, starts_at, duration_min, state, participation_format, kind_id, audience)
         VALUES ($1, $2, 'Событие', 'Школа', now() - interval '3 hours', 100, 'ended', 'online', ${eventClassificationSql()})`,
        [eventId, `export-pipe-${eventId.slice(0, 8)}`],
      );
      await pool.query(
        `WITH people AS (
           INSERT INTO users (zitadel_sub, email, role)
           SELECT $2::text || i, $2::text || i || '@ds.test', 'doctor_guest'
             FROM generate_series(1, $3::int) i
           RETURNING id
         ), signed_up AS (
           INSERT INTO registrations (user_id, event_id)
           SELECT id, $1::uuid FROM people
           RETURNING id
         )
         INSERT INTO participation_outcomes (registration_id, attended, minutes, completed, basis, rule_version)
         SELECT id, true, 73, true, 'computed', 1 FROM signed_up`,
        [eventId, subs, PEOPLE],
      );
    });

    afterAll(async () => {
      await deleteEventFixture(pool, eventId);
      await pool.query("DELETE FROM users WHERE starts_with(zitadel_sub, $1)", [
        subs,
      ]);
      await pool.end();
    });

    it("EARS-5: a slow reader gets the whole JSON and nothing else, and the code is 0", async () => {
      const { code, stdout, stderr } = await presenceExport(["--", eventId]);

      expect(Buffer.byteLength(stdout)).toBeGreaterThan(PIPE_BUFFER);
      const presence = EventPresenceSchema.parse(JSON.parse(stdout));
      expect(presence.eventId).toBe(eventId);
      expect(presence.doctors).toHaveLength(PEOPLE);
      expect(stdout).toBe(`${JSON.stringify(presence, null, 2)}\n`);
      expect(stderr).toContain(`${PEOPLE} doctor(s)`);
      expect(code).toBe(0);
    }, 60_000);

    it("EARS-5: a reader that closes early gives the failure code, not a silent success", async () => {
      const { code, stderr } = await presenceExport(
        ["--", eventId],
        READER_THAT_LEAVES,
      );
      expect(stderr).toContain("[presence:export] FAILED");
      expect(code).toBe(1);
    }, 60_000);

    it("EARS-5: an unknown event ends with 1 and a wrong call with 2, both with an empty stdout", async () => {
      const [unknown, usage] = await Promise.all([
        presenceExport(["--", randomUUID()]),
        presenceExport([]),
      ]);
      expect(unknown).toMatchObject({ code: 1, stdout: "" });
      expect(unknown.stderr).toContain("event not found");
      expect(usage).toMatchObject({ code: 2, stdout: "" });
      expect(usage.stderr).toContain("usage: presence:export");
    }, 60_000);
  },
);
