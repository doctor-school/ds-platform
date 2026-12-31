import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  courseById,
  evaluateLoaded,
  type LearningServerDeps,
  loadCourseTree,
  loadFacts,
  loadLayersFor,
  scopesOf,
} from "@ds/learning/server";
import { LEARNING_DEPS } from "../../src/learning/learning.module.js";
import {
  admin,
  answersFor,
  bootHarness,
  call,
  doctor,
  eventId,
  type Harness,
} from "./harness.js";
import {
  KEPT_LESSON,
  KEPT_MODULE,
  LIVE_COURSE,
  LIVE_SHAPE,
  LIVE_VIDEO_SEC,
  removeLiveCourse,
  seedLiveCourse,
  type LiveCourse,
  type LiveStep,
} from "./live-course.js";

// #5257 (024 EARS-1, EARS-7, EARS-11, EARS-12, EARS-24, EARS-31) — migration 0125 on
// a copy of the live course with its ids and shape. The doctors take it over HTTP,
// before and after the move, on the real evaluator, projector and points engine.
const MIGRATION = readFileSync(
  resolve(__dirname, "../../drizzle/0125_5257_one_lesson_course.sql"),
  "utf8",
);

type Attempt = {
  attemptId: string;
  questions: { id: string; options?: { id: string }[] }[];
};
type Doctor = Awaited<ReturnType<typeof doctor>>;
interface PathRead {
  course: {
    description: string;
    lessonCount: number;
    rulesSummary: string;
    state: { status: string };
  };
  modules: {
    id: string;
    title: string;
    position: number;
    state: { status: string };
    lessons: {
      id: string;
      number: number;
      title: string;
      stepCount: number;
      state: { status: string };
      statusReason?: unknown;
      steps: { id: string; title: string; state: { status: string } }[];
    }[];
  }[];
  current: { stepId: string; lessonId: string } | null;
}

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "5257 the live course becomes one lesson — migration 0125 (e2e)",
  () => {
    let h: Harness;
    let live: LiveCourse;
    let linkId: string | undefined;
    let specialty: string;
    let emptyWrote: string | null;

    // ── The doctors ────────────────────────────────────────────────────────

    const sent = async (
      d: Doctor,
      stepId: string,
      kind: string,
      data: Record<string, unknown>,
    ) => {
      const r = await call(h, "POST", "/me/learning/facts", d.headers, {
        eventId: eventId(),
        source: "web",
        stepId,
        kind,
        data,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    };

    const start = async (d: Doctor, step: LiveStep): Promise<Attempt> => {
      const r = await call<Attempt>(
        h,
        "POST",
        `/me/learning/tests/${step.id}/attempts`,
        d.headers,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body;
    };

    const submit = async (
      d: Doctor,
      step: LiveStep,
      attempt: Attempt,
      right: boolean,
    ) => {
      const r = await call(
        h,
        "POST",
        `/me/learning/attempts/${attempt.attemptId}/submit`,
        d.headers,
        { answers: answersFor(step, attempt, right) },
      );
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    };

    /** The doctor does one step to its end; an entry test may be failed. */
    const take = async (d: Doctor, step: LiveStep, right = true) => {
      const positionSec = LIVE_VIDEO_SEC;
      if (step.kind === "video")
        return sent(d, step.id, "position", { positionSec });
      if (step.kind === "download") return sent(d, step.id, "opened", {});
      if (step.kind === "series") {
        await sent(d, step.id, "branch-chosen", { partId: step.branch });
        return sent(d, step.id, "position", {
          positionSec,
          partId: step.branch,
        });
      }
      return submit(d, step, await start(d, step), right);
    };

    const takeFirst = async (d: Doctor, n: number) => {
      for (const step of live.steps.slice(0, n)) await take(d, step);
    };

    // ── The reads ──────────────────────────────────────────────────────────

    const pathOf = async (d?: Doctor): Promise<PathRead> => {
      const r = await call<PathRead>(
        h,
        "GET",
        `/learning/courses/${live.courseSlug}/path`,
        d?.headers,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    const lessonsOf = (p: PathRead) => p.modules.flatMap((m) => m.lessons);
    const stepsOf = (p: PathRead) => lessonsOf(p).flatMap((l) => l.steps);

    /** Every step's status, by its place on the path. */
    const statuses = (p: PathRead) => stepsOf(p).map((s) => s.state.status);
    /** The statuses of a doctor who has the first `done` steps. */
    const inOrder = (done: number) =>
      live.steps.map((_, n) =>
        n < done ? "done" : n === done ? "current" : "locked",
      );

    const credits = async (d: Doctor) =>
      (
        await h.pool.query<{ type: string; ref_id: string }>(
          `SELECT type, ref_id FROM points_facts
            WHERE person_id = $1 AND type IN ('lesson.completed', 'module.completed')
            ORDER BY type, ref_id`,
          [d.personId],
        )
      ).rows.map((r) => `${r.type}:${r.ref_id}`);

    /** Everything the points engine and the facts hold of a doctor. */
    const ledger = async (d: Doctor) =>
      JSON.stringify(
        (
          await h.pool.query(
            `SELECT (SELECT jsonb_agg(to_jsonb(f) ORDER BY f.event_id) FROM points_facts f WHERE f.person_id = $1) AS points_facts,
                    (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM points_postings p
                       JOIN points_accounts a ON a.id IN (p.credit_account_id, p.debit_account_id)
                      WHERE a.subject_id = $1) AS postings,
                    (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM learning_facts l WHERE l.person_id = $1) AS learning_facts,
                    (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM learning_attempts t WHERE t.person_id = $1) AS attempts`,
            [d.personId],
          )
        ).rows[0],
      );

    /** The projected rows of a doctor on the course, and what the evaluator says now. */
    const projection = async (d: Doctor) => {
      const { db } = h.app.get<LearningServerDeps>(LEARNING_DEPS, {
        strict: false,
      });
      const loaded = await loadCourseTree(
        db,
        (await courseById(db, LIVE_COURSE))!,
        true,
      );
      const { evaluation } = evaluateLoaded({
        loaded,
        layers: await loadLayersFor(db, scopesOf(loaded)),
        facts: await loadFacts(db, d.personId, loaded),
        now: new Date(),
      });
      const { rows } = await h.pool.query<{ item_id: string; status: string }>(
        "SELECT item_id, status FROM learning_node_status WHERE person_id = $1",
        [d.personId],
      );
      return {
        projected: Object.fromEntries(rows.map((r) => [r.item_id, r.status])),
        evaluated: Object.fromEntries(
          [...evaluation.states].map(([id, s]) => [id, s.status]),
        ),
      };
    };

    /** Every row of the course, its rules and its doctors' statuses and ratings. */
    const courseRows = async (c: Pick<pg.ClientBase, "query"> = h.pool) =>
      JSON.stringify(
        (
          await c.query(
            `WITH m AS (SELECT * FROM learning_modules WHERE course_id = $1),
                  l AS (SELECT * FROM learning_lessons WHERE module_id IN (SELECT id FROM m)),
                  s AS (SELECT * FROM learning_steps WHERE lesson_id IN (SELECT id FROM l)),
                  i AS (SELECT $1::uuid AS id UNION ALL SELECT id FROM m UNION ALL SELECT id FROM l UNION ALL SELECT id FROM s)
             SELECT (SELECT to_jsonb(c) FROM learning_courses c WHERE c.id = $1) AS course,
                    (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM m) AS modules,
                    (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM l) AS lessons,
                    (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM s) AS steps,
                    (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM learning_rule_layers r WHERE r.scope_id IN (SELECT id::text FROM i)) AS rules,
                    (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.person_id, n.item_id) FROM learning_node_status n WHERE n.item_id IN (SELECT id FROM i)) AS statuses,
                    (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.person_id) FROM learning_lesson_ratings g WHERE g.lesson_id IN (SELECT id FROM i)) AS ratings`,
            [LIVE_COURSE],
          )
        ).rows[0],
      );

    /** The migration and `body` in one transaction that is rolled back. */
    const tried = async <T>(
      prepare: (c: pg.PoolClient) => Promise<unknown>,
      body: (c: pg.PoolClient) => Promise<T>,
    ): Promise<T> => {
      const c = await h.pool.connect();
      try {
        await c.query("BEGIN");
        await prepare(c);
        await c.query(MIGRATION);
        return await body(c);
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
    };

    beforeAll(async () => {
      h = await bootHarness();
      await removeLiveCourse(h.pool);
      // A transaction that wrote nothing has no id.
      emptyWrote = await tried(
        () => Promise.resolve(),
        async (c) =>
          (
            await c.query<{ xid: string | null }>(
              "SELECT pg_current_xact_id_if_assigned()::text AS xid",
            )
          ).rows[0]!.xid,
      );
      live = await seedLiveCourse(h.pool);
      const { rows } = await h.pool.query<{ id: string; code: string }>(
        `SELECT s.id, s.code FROM specialties_minzdrav s
          WHERE s.is_other = false
            AND NOT EXISTS (SELECT 1 FROM direction_specialties ds WHERE ds.specialty_minzdrav_id = s.id)
          ORDER BY random() LIMIT 1`,
      );
      specialty = rows[0]!.code;
      linkId = randomUUID();
      await h.pool.query(
        "INSERT INTO direction_specialties (id, direction_id, specialty_minzdrav_id, status) VALUES ($1, $2, $3, 'active')",
        [linkId, live.directionId, rows[0]!.id],
      );
    }, 120_000);

    afterAll(async () => {
      if (linkId)
        await h.pool.query("DELETE FROM direction_specialties WHERE id = $1", [
          linkId,
        ]);
      if (h) await removeLiveCourse(h.pool);
      await h?.close();
    });

    it("5257: a database without the course is left untouched", () => {
      expect(emptyWrote).toBeNull();
    });

    it("5257: the copy has the shape of production — 4 modules, 12 lessons, 20 steps, the brochure in the middle, a test at the end", async () => {
      const p = await pathOf();
      expect(p.modules.map((m) => m.lessons.map((l) => l.stepCount))).toEqual([
        [1, 1],
        [2, 2, 2, 2],
        [2, 1, 1, 2, 2],
        [2],
      ]);
      expect(stepsOf(p).map((s) => s.id)).toEqual(live.steps.map((s) => s.id));
      expect(live.steps.map((s) => s.kind)).toEqual(LIVE_SHAPE.flat(2));
      expect(p.modules.at(-1)!.id).toBe(KEPT_MODULE);
      expect(lessonsOf(p).at(-1)!.id).toBe(KEPT_LESSON);
      const { rows } = await h.pool.query<{ scope_id: string }>(
        "SELECT scope_id FROM learning_rule_layers WHERE scope_kind = 'lesson' AND scope_id = ANY($1::text[])",
        [live.lessons],
      );
      expect(rows.map((r) => r.scope_id).sort()).toEqual(
        [0, 1, 7].map((n) => live.lessons[n]!).sort(),
      );
    });

    // ── What stops the migration ─────────────────────────────────────────────

    const EVENT = `INSERT INTO events (slug, title, school, starts_at, duration_min, kind_id, audience)
      SELECT 'live-' || gen_random_uuid(), 'Клуб', 'Школа', now(), 60, (SELECT id FROM event_kinds LIMIT 1), 'doctors' RETURNING id`;
    it.each<[string, string, (c: pg.PoolClient) => Promise<unknown>]>([
      [
        "a lesson event",
        "has an event",
        (c) =>
          c.query(
            `WITH e AS (${EVENT}) INSERT INTO learning_lesson_events (lesson_id, event_id, position) SELECT $1, id, 1 FROM e`,
            [live.lessons[4]],
          ),
      ],
      [
        "a module's club",
        "has an event",
        (c) =>
          c.query(
            `WITH e AS (${EVENT}) UPDATE learning_modules SET club_event_id = e.id FROM e WHERE learning_modules.id = $1`,
            [live.modules[1]],
          ),
      ],
      [
        "a test-out test",
        "test-out",
        (c) =>
          c.query(
            "INSERT INTO learning_tests (scope_item, kind) VALUES ($1, 'test-out')",
            [live.lessons[4]],
          ),
      ],
      [
        "an unpublished lesson",
        "unpublished",
        (c) =>
          c.query("UPDATE learning_lessons SET state = 'draft' WHERE id = $1", [
            live.lessons[4],
          ]),
      ],
      [
        "a lesson after the last one",
        "not the last",
        (c) =>
          c.query(
            `INSERT INTO learning_lessons (module_id, project_id, position, title, state)
             SELECT module_id, project_id, 9, 'Новый', 'published' FROM learning_lessons WHERE id = $1`,
            [KEPT_LESSON],
          ),
      ],
      [
        "a rule of a lesson",
        "a rule is set",
        (c) =>
          c.query(
            `INSERT INTO learning_rule_layers (scope_kind, scope_id, "values") VALUES ('lesson', $1, '{"test.threshold": 70}')`,
            [live.lessons[4]],
          ),
      ],
      [
        "a rule that names a module",
        "a rule is set",
        (c) =>
          c.query(
            `UPDATE learning_rule_layers SET "values" = "values" || jsonb_build_object('completion.course', jsonb_build_object('condition', 'club-attended', 'module', $1::text))
              WHERE scope_id = $2`,
            [live.modules[0], LIVE_COURSE],
          ),
      ],
      [
        "a required entry test of the course",
        "requires the entry test",
        (c) =>
          c.query(
            `UPDATE learning_rule_layers SET "values" = "values" || '{"test.entryRequired": true}' WHERE scope_id = $1`,
            [LIVE_COURSE],
          ),
      ],
      [
        "a required entry test of the platform",
        "requires the entry test",
        (c) =>
          c.query(
            `UPDATE learning_rule_layers SET "values" = "values" || '{"test.entryRequired": true}' WHERE scope_kind = 'platform'`,
          ),
      ],
    ])(
      "5257: %s that staff added stops it, and nothing changes",
      async (_what, message, prepare) => {
        const before = await courseRows();
        await expect(tried(prepare, () => Promise.resolve())).rejects.toThrow(
          message,
        );
        expect(await courseRows()).toBe(before);
      },
    );

    it("5257: a required entry test that the course's own rule turns off does not stop it", async () => {
      const lessons = await tried(
        (c) =>
          c.query(
            `UPDATE learning_rule_layers SET "values" = "values" || jsonb_build_object('test.entryRequired', scope_kind = 'platform')
              WHERE scope_kind = 'platform' OR scope_id = $1`,
            [LIVE_COURSE],
          ),
        (c) =>
          c.query("SELECT 1 FROM learning_lessons WHERE module_id = $1", [
            KEPT_MODULE,
          ]),
      );
      expect(lessons.rowCount).toBe(1);
    });

    it("5257: a removed step moves too, after the live ones, and stays removed", async () => {
      const removed = randomUUID();
      const rows = await tried(
        (c) =>
          c.query(
            `INSERT INTO learning_steps (id, lesson_id, position, type, title, duration_min, removed_at)
             VALUES ($1, $2, 1, 'video', 'Снятый', 1, now())`,
            [removed, live.lessons[0]],
          ),
        async (c) =>
          (
            await c.query<{ id: string; removed: boolean }>(
              "SELECT id, removed_at IS NOT NULL AS removed FROM learning_steps WHERE lesson_id = $1 ORDER BY position",
              [KEPT_LESSON],
            )
          ).rows,
      );
      expect(rows.map((r) => r.id)).toEqual([
        ...live.steps.map((s) => s.id),
        removed,
      ]);
      expect(rows.filter((r) => r.removed)).toHaveLength(1);
    });

    // ── The move ─────────────────────────────────────────────────────────────

    describe("with doctors at different points of the course", () => {
      /** Each doctor with the number of steps done before the move. */
      const POINTS = {
        nothing: 0,
        first: 1,
        entryFailed: 2,
        middle: 9,
        everything: 20,
        /** Finishes the last step while the migration starts. */
        inFlight: 19,
      } as const;
      type Name = keyof typeof POINTS;
      const NAMES = Object.keys(POINTS) as Name[];
      /** Those with something left after the move. */
      const LEFT = ["nothing", "first", "entryFailed", "middle"] as const;
      const doctors = {} as Record<Name, Doctor>;
      const pathBefore = {} as Record<Name, PathRead>;
      const ledgerBefore = {} as Record<Name, string>;
      const creditsBefore = {} as Record<Name, string[]>;
      let openAttempt: Attempt;
      let migrationWaited: boolean;
      let versionBefore: Map<string, number>;
      let ruleChanges: string;

      const versions = async () =>
        new Map(
          (
            await h.pool.query<{ id: string; version: number }>(
              `SELECT id, version FROM learning_steps WHERE id = ANY($1::uuid[])
               UNION ALL SELECT id, version FROM learning_courses WHERE id = $2
               UNION ALL SELECT id, version FROM learning_modules WHERE id = $3
               UNION ALL SELECT id, version FROM learning_lessons WHERE id = $4`,
              [
                live.steps.map((s) => s.id),
                LIVE_COURSE,
                KEPT_MODULE,
                KEPT_LESSON,
              ],
            )
          ).rows.map((r) => [r.id, r.version]),
        );
      const ruleChangeCount = async () =>
        (
          await h.pool.query<{ n: string }>(
            "SELECT count(*) AS n FROM learning_rule_changes",
          )
        ).rows[0]!.n;
      const rate = async (d: Doctor, lessonId: string, stars: number) => {
        const r = await call(
          h,
          "PUT",
          `/me/learning/lessons/${lessonId}/rating`,
          d.headers,
          { stars },
        );
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        h.advanceClock(1);
      };

      const migrate = async () => {
        const c = await h.pool.connect();
        try {
          await c.query("BEGIN");
          await c.query(MIGRATION);
          await c.query("COMMIT");
        } catch (error) {
          await c.query("ROLLBACK");
          throw error;
        } finally {
          c.release();
        }
      };

      /** The migration, begun while a doctor's last step is written but not committed. */
      const migrateDuring = async (write: () => Promise<unknown>) => {
        const deps = h.app.get<LearningServerDeps>(LEARNING_DEPS, {
          strict: false,
        });
        const transaction = deps.transaction;
        let commit!: () => void;
        const mayCommit = new Promise<void>((done) => (commit = done));
        let written!: () => void;
        const isWritten = new Promise<void>((done) => (written = done));
        deps.transaction = (fn) =>
          transaction(async (tx) => {
            const result = await fn(tx);
            written();
            await mayCommit;
            return result;
          });
        try {
          const writing = write();
          await isWritten;
          let finished = false;
          const migrating = migrate().finally(() => (finished = true));
          await new Promise((r) => setTimeout(r, 500));
          migrationWaited = !finished;
          commit();
          await Promise.all([writing, migrating]);
        } finally {
          deps.transaction = transaction;
        }
      };

      beforeAll(async () => {
        for (const name of NAMES) doctors[name] = await doctor(h);
        await takeFirst(doctors.first, 1);
        await takeFirst(doctors.entryFailed, 1);
        await take(doctors.entryFailed, live.steps[1]!, false);
        await takeFirst(doctors.middle, 9);
        // The tenth step is a test: failed once, and begun again before the move.
        await take(doctors.middle, live.steps[9]!, false);
        openAttempt = await start(doctors.middle, live.steps[9]!);
        await takeFirst(doctors.everything, 20);
        await takeFirst(doctors.inFlight, 19);
        await rate(doctors.middle, live.lessons[0]!, 2);
        await rate(doctors.middle, live.lessons[2]!, 5);
        await rate(doctors.everything, live.lessons[0]!, 3);
        await rate(doctors.everything, KEPT_LESSON, 4);

        for (const name of NAMES) {
          pathBefore[name] = await pathOf(doctors[name]);
          ledgerBefore[name] = await ledger(doctors[name]);
          creditsBefore[name] = await credits(doctors[name]);
        }
        versionBefore = await versions();
        ruleChanges = await ruleChangeCount();
        const last = live.steps[19]!;
        const attempt = await start(doctors.inFlight, last);
        await migrateDuring(() =>
          submit(doctors.inFlight, last, attempt, true),
        );
      }, 300_000);

      it("5257: the doctors stood where the test says", () => {
        for (const name of NAMES)
          expect(statuses(pathBefore[name]), name).toEqual(
            inOrder(POINTS[name]),
          );
        // Whoever had done the first lesson was credited for it.
        expect(creditsBefore.first).toEqual([
          `lesson.completed:${live.lessons[0]}`,
        ]);
        expect(creditsBefore.everything).toHaveLength(12 + 4);
      });

      it("024 EARS-1: the course is one module with one lesson and the same 20 steps, and nothing of the others is left", async () => {
        const p = await pathOf();
        expect(p.modules).toHaveLength(1);
        expect(p.modules[0]).toMatchObject({ id: KEPT_MODULE, position: 1 });
        expect(lessonsOf(p)).toEqual([
          expect.objectContaining({
            id: KEPT_LESSON,
            number: 1,
            title: "Опасная игра",
            stepCount: 20,
          }),
        ]);
        expect(stepsOf(p).map((s) => [s.id, s.title])).toEqual(
          live.steps.map((s) => [
            s.id,
            s.kind === "entry" ? "Входной тест" : s.title,
          ]),
        );
        const { rows } = await h.pool.query(
          `SELECT position FROM learning_steps WHERE lesson_id = $1 ORDER BY position`,
          [KEPT_LESSON],
        );
        expect(rows.map((r: { position: number }) => r.position)).toEqual(
          live.steps.map((_, n) => n + 1),
        );
        const gone = [...live.modules, ...live.lessons].filter(
          (id) => id !== KEPT_MODULE && id !== KEPT_LESSON,
        );
        const left = await h.pool.query(
          `SELECT id::text FROM learning_modules WHERE id = ANY($1::uuid[])
           UNION ALL SELECT id::text FROM learning_lessons WHERE id = ANY($1::uuid[])
           UNION ALL SELECT item_id::text FROM learning_node_status WHERE item_id = ANY($1::uuid[])
           UNION ALL SELECT scope_id FROM learning_rule_layers WHERE scope_id = ANY($1::text[]) OR scope_id = $2`,
          [gone, KEPT_LESSON],
        );
        expect(left.rows).toEqual([]);
      });

      it("023 EARS-1, EARS-11: the description counts microlectures and no modules, the rules line speaks of steps", async () => {
        const { course } = await pathOf();
        expect(course.description).toContain(
          "Отдельно разобрана PRP: технология",
        );
        expect(course.description).toContain(
          "В курсе входной тест, 8 микролекций и тест после каждой.",
        );
        expect(course.description).not.toMatch(/модул|видеоурок/);
        expect(course.rulesSummary).toBe(
          "Следующий шаг открывается, когда пройден предыдущий. Курс засчитывается, когда пройдены все шаги.",
        );
      });

      it("023 EARS-3, 018 EARS-5, EARS-6: the school, its feed card and the lesson of the day say one lesson", async () => {
        const school = await call<{ courses: { lessonCount: number }[] }>(
          h,
          "GET",
          `/learning/schools/${live.schoolSlug}`,
        );
        expect(school.body.courses.map((c) => c.lessonCount)).toEqual([1]);
        const feed = await call<{ items: { lessonCount: number }[] }>(
          h,
          "GET",
          `/storefront/feed/${specialty}/schools`,
        );
        expect(feed.status).toBe(200);
        expect(feed.body.items.map((i) => i.lessonCount)).toEqual([1, 1]);
        const day = await call(
          h,
          "GET",
          `/storefront/feed/${specialty}/lessons`,
        );
        expect(JSON.stringify(day.body)).toContain("Опасная игра");
        const lesson = await call(h, "GET", `/learning/lessons/${KEPT_LESSON}`);
        expect(lesson.body).toMatchObject({
          lesson: { number: 1, stepCount: 20, firstStepId: live.steps[0]!.id },
        });
        expect(
          (await call(h, "GET", `/learning/lessons/${live.lessons[0]}`)).status,
        ).toBe(404);
        const staff = await admin<{ steps: unknown[] }>(
          h,
          "GET",
          `/lessons/${KEPT_LESSON}`,
        );
        expect(staff.body.steps).toHaveLength(20);
      });

      it.each(LEFT)(
        "024 EARS-11, EARS-24: every step done before is done after, the current step is the same and no reason appears — %s",
        async (name) => {
          const after = await pathOf(doctors[name]);
          expect(statuses(after)).toEqual(inOrder(POINTS[name]));
          expect(after.current).toEqual({
            stepId: pathBefore[name].current!.stepId,
            lessonId: KEPT_LESSON,
          });
          expect(JSON.stringify(after)).not.toContain("statusReason");
          expect(lessonsOf(after)[0]!.state.status).toBe("current");
          expect(after.modules[0]!.state.status).toBe("current");
        },
      );

      it.each(["everything", "inFlight"] as const)(
        "024 EARS-11: whoever has every step done has the lesson, the module and the course done — %s",
        async (name) => {
          const after = await pathOf(doctors[name]);
          expect(statuses(after)).toEqual(inOrder(20));
          expect(after.current).toBeNull();
          expect([
            lessonsOf(after)[0]!.state.status,
            after.modules[0]!.state.status,
            after.course.state.status,
          ]).toEqual(["done", "done", "done"]);
          expect(JSON.stringify(after)).not.toContain("statusReason");
        },
      );

      it("024 EARS-11: the evaluator's statuses equal the projected rows, and a doctor who had none still has none", async () => {
        for (const name of NAMES) {
          const { projected, evaluated } = await projection(doctors[name]);
          expect(projected, name).toEqual(name === "nothing" ? {} : evaluated);
        }
        const { rows } = await h.pool.query(
          "SELECT DISTINCT cause_kind, reason_rule_change_id FROM learning_node_status WHERE item_id IN ($1, $2)",
          [KEPT_LESSON, KEPT_MODULE],
        );
        expect(rows).toEqual([
          { cause_kind: "fact", reason_rule_change_id: null },
        ]);
      });

      it("024 EARS-10, EARS-12, EARS-31: the move changes no fact, attempt or posting and writes no rule change", async () => {
        for (const name of NAMES.filter((n) => n !== "inFlight"))
          expect(await ledger(doctors[name]), name).toBe(ledgerBefore[name]);
        expect(await ruleChangeCount()).toBe(ruleChanges);
      });

      it("024 EARS-12: the migration waits for a doctor's write in flight and keeps its completion", async () => {
        expect(migrationWaited).toBe(true);
        expect(
          (await credits(doctors.inFlight)).filter(
            (c) => !creditsBefore.inFlight.includes(c),
          ),
        ).toEqual([
          `lesson.completed:${KEPT_LESSON}`,
          `module.completed:${KEPT_MODULE}`,
        ]);
      });

      it("024 EARS-23: the kept lesson has each doctor's latest rating", async () => {
        const { rows } = await h.pool.query<{
          person_id: string;
          lesson_id: string;
          stars: number;
        }>(
          "SELECT person_id, lesson_id, stars FROM learning_lesson_ratings WHERE person_id = ANY($1::uuid[])",
          [NAMES.map((n) => doctors[n].personId)],
        );
        expect(
          new Map(rows.map((r) => [r.person_id, [r.lesson_id, r.stars]])),
        ).toEqual(
          new Map([
            [doctors.middle.personId, [KEPT_LESSON, 5]],
            [doctors.everything.personId, [KEPT_LESSON, 4]],
          ]),
        );
        expect(rows).toHaveLength(2);
      });

      it("5257: a form opened before the move is refused as stale", async () => {
        const now = await versions();
        for (const [id, version] of versionBefore)
          expect(now.get(id), id).toBe(version + 1);
        const stale = await admin(h, "PATCH", `/courses/${LIVE_COURSE}`, {
          payload: { title: "Старая форма" },
          ifMatch: `W/"${versionBefore.get(LIVE_COURSE)}"`,
        });
        expect(stale.status).toBe(412);
      });

      it("5257: a second run changes nothing", async () => {
        const before = await courseRows();
        await migrate();
        expect(await courseRows()).toBe(before);
      });

      it.each(LEFT)(
        "024 EARS-7, EARS-12: the next steps open one after another, and the end is credited exactly once — %s",
        async (name) => {
          const d = doctors[name];
          for (let n = POINTS[name]; n < 20; n += 1) {
            expect(statuses(await pathOf(d))).toEqual(inOrder(n));
            expect(await credits(d)).toEqual(creditsBefore[name]);
            // The attempt begun before the move is submitted after it.
            if (name === "middle" && n === 9)
              await submit(d, live.steps[9]!, openAttempt, true);
            else await take(d, live.steps[n]!);
          }
          expect(statuses(await pathOf(d))).toEqual(inOrder(20));
          const gained = async () =>
            (await credits(d)).filter((c) => !creditsBefore[name].includes(c));
          const once = [
            `lesson.completed:${KEPT_LESSON}`,
            `module.completed:${KEPT_MODULE}`,
          ];
          expect(await gained()).toEqual(once);
          const after = await ledger(d);
          await take(d, live.steps[19]!);
          expect(await gained()).toEqual(once);
          expect(JSON.parse(await ledger(d)).postings).toEqual(
            JSON.parse(after).postings,
          );
          const { projected, evaluated } = await projection(d);
          expect(projected).toEqual(evaluated);
        },
        120_000,
      );

      it("024 EARS-12: the doctor who had finished everything is credited nothing new, also after the next fact", async () => {
        const d = doctors.everything;
        await take(d, live.steps[2]!);
        await take(d, live.steps[3]!);
        await take(d, live.steps[19]!);
        expect(await credits(d)).toEqual(creditsBefore.everything);
        const postings = (s: string) => JSON.parse(s).postings;
        expect(postings(await ledger(d))).toEqual(
          postings(ledgerBefore.everything),
        );
      });
    });
  },
);
