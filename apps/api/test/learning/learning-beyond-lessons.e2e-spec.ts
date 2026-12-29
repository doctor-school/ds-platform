import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type DoctorEventsFeed,
  encodeDoctorEventsFeedClubs,
  type LearningMentoringRequest,
  type LearningMentoringRequestList,
  type LearningSchoolRead,
} from "@ds/schemas";
import { SPECIALTY_CHOICE_COOKIE_NAME } from "../../src/storefront/specialty-choice.cookie.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import {
  bookSpecialty,
  linkEventSpecialties,
} from "../setup/specialty-fixtures.js";
import {
  admin,
  bootHarness,
  buildCourse,
  call,
  DEVICE,
  doctor,
  finishLesson,
  setRules,
  staffSession,
  type BuiltCourse,
  type Harness,
  type Problem,
} from "./harness.js";

// 023 EARS-15, EARS-16 (#4022) — the clubs of a school as the filter of the
// doctor feed, and the mentoring requests: who may send one under each value of
// `school.mentoringEligibility`, one open request per doctor and school, and
// the staff's list under the admin envelope.

type Headers = Record<string, string>;

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "023 learning — beyond lessons (e2e)",
  () => {
    let h: Harness;
    /** Both offers, the platform's `course-done`. */
    let c: BuiltCourse;

    const OFFERS = {
      mentoringOffer: "Разборы ваших случаев",
      internshipOffer: "Стажировка по итогам курса",
    };
    const open = async (built: BuiltCourse) => {
      await h.pool.query(
        "UPDATE learning_schools SET state = 'published' WHERE id = $1",
        [built.schoolId],
      );
      return built;
    };
    const school = async (
      built: BuiltCourse,
      headers: Headers = DEVICE,
    ): Promise<LearningSchoolRead> => {
      const r = await call<LearningSchoolRead>(
        h,
        "GET",
        `/learning/schools/school-${built.f.suffix}`,
        headers,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    const ask = (built: BuiltCourse, headers?: Headers) =>
      call<LearningMentoringRequest & Problem>(
        h,
        "POST",
        `/me/learning/schools/${built.schoolId}/mentoring-requests`,
        headers,
      );
    const stored = async (built: BuiltCourse, personId?: string) =>
      (
        await h.pool.query<{ id: string; state: string }>(
          "SELECT id, state FROM learning_mentoring_requests WHERE school_id = $1 AND ($2::uuid IS NULL OR person_id = $2)",
          [built.schoolId, personId ?? null],
        )
      ).rows;
    const list = (
      built: Pick<BuiltCourse, "schoolId">,
      query = "",
      sid?: string,
    ) =>
      admin<LearningMentoringRequestList & Problem>(
        h,
        "GET",
        `/schools/${built.schoolId}/mentoring-requests${query}`,
        { sid },
      );
    const graduate = async (built: BuiltCourse) => {
      const d = await doctor(h);
      for (const lesson of built.lessons)
        await finishLesson(h, lesson, d.headers);
      return d;
    };

    beforeAll(async () => {
      h = await bootHarness();
      c = await open(await buildCourse(h, { school: OFFERS }));
    });

    afterAll(async () => {
      await h?.close();
    });

    describe("the club filter of the feed", () => {
      const DAY = 86_400_000;
      /** In every title, so a search holds the general feed to this run. */
      const RUN = `клуб${randomUUID().slice(0, 8)}`;
      const events: string[] = [];
      // The feed suites count what the shared database holds.
      afterAll(async () => {
        for (const id of events) await deleteEventFixture(h.pool, id);
      });
      const club = async (
        inDays: number,
        over: {
          state?: string;
          audience?: "doctors" | "experts";
          removed?: boolean;
          specialtyId?: string;
        } = {},
      ): Promise<string> => {
        const id = randomUUID();
        events.push(id);
        await h.pool.query(
          `INSERT INTO events (id, slug, title, school, starts_at, duration_min, state, kind_id, audience, record_status, deleted_at)
           VALUES ($1, $2, $3, 'Школа', $4, 60, $5, ${eventClassificationSql(over.audience ?? "doctors")}, $6, $7)`,
          [
            id,
            `club-${id}`,
            `Клуб ${RUN}`,
            new Date(Date.now() + inDays * DAY),
            over.state ?? "published",
            over.removed ? "retired" : "active",
            over.removed ? new Date() : null,
          ],
        );
        if (over.specialtyId)
          await linkEventSpecialties(h.pool, id, [over.specialtyId]);
        return id;
      };
      const feed = async (
        clubs: string | null,
        opts: { specialty?: string; tense?: string } = {},
      ) => {
        const query = new URLSearchParams({
          tense: opts.tense ?? "upcoming",
          ...(clubs === null ? { q: RUN } : { clubs }),
        });
        const r = await call<DoctorEventsFeed & Problem>(
          h,
          "GET",
          `/storefront/doctor/events?${query}`,
          opts.specialty
            ? {
                ...DEVICE,
                cookie: `${SPECIALTY_CHOICE_COOKIE_NAME}=${opts.specialty}`,
              }
            : DEVICE,
        );
        return {
          status: r.status,
          ids: r.body.days?.flatMap((d) => d.items.map((i) => i.id)) ?? [],
          body: r.body,
        };
      };
      const of = (...ids: string[]) => encodeDoctorEventsFeedClubs(ids)[1];

      it("023 EARS-15: a club of another specialty is listed, nearest first, where the doctor's own targeting hides it", async () => {
        const [own, other] = [
          await bookSpecialty(h.pool, "Колопроктология"),
          await bookSpecialty(h.pool, "Аллергология и иммунология"),
        ];
        const mine = await club(3, { specialtyId: own.id });
        const [late, soon] = [
          await club(9, { specialtyId: other.id }),
          await club(4, { specialtyId: other.id }),
        ];
        const general = await feed(null, { specialty: own.code });
        expect(general.ids).toContain(mine);
        expect(general.ids).not.toContain(soon);
        const filtered = await feed(of(late, soon), { specialty: own.code });
        expect(filtered.status).toBe(200);
        expect(filtered.ids).toEqual([soon, late]);
        expect(filtered.body.remaining).toBe(0);
      });

      it("023 EARS-15: an empty list is no events, in both tenses; only a missing parameter is the general feed", async () => {
        await club(5);
        await club(-5, { state: "ended" });
        for (const tense of ["upcoming", "past"]) {
          expect((await feed("", { tense })).ids).toEqual([]);
          expect((await feed("", { tense })).body.remaining).toBe(0);
          expect((await feed(null, { tense })).ids.length).toBeGreaterThan(0);
        }
      });

      it("023 EARS-15: the filter never widens the feed — a draft, a hidden, a removed and an Academy event stay out", async () => {
        const shown = await club(6);
        const unseen = [
          await club(6, { state: "draft" }),
          await club(6, { state: "hidden" }),
          await club(6, { removed: true }),
          await club(6, { audience: "experts" }),
        ];
        expect((await feed(of(shown, ...unseen))).ids).toEqual([shown]);
        expect((await feed(of(...unseen), { tense: "past" })).ids).toEqual([]);
      });

      it("023 EARS-15: the past tense lists the school's own ended clubs, the latest first", async () => {
        const [older, latest, ahead] = [
          await club(-400, { state: "ended" }),
          await club(-200, { state: "ended" }),
          await club(7),
        ];
        const clubs = of(older, latest, ahead);
        expect((await feed(clubs, { tense: "past" })).ids).toEqual([
          latest,
          older,
        ]);
        expect((await feed(clubs)).ids).toEqual([ahead]);
      });

      it("023 EARS-15: a value that is no event id is refused, never read as no filter", async () => {
        for (const clubs of ["x", `${randomUUID()},`, ","])
          expect((await feed(clubs)).status).toBe(400);
      });

      it("023 EARS-15: the school read names the clubs of its published modules only, each once", async () => {
        const [seen, draftClub] = [await club(8), await club(8)];
        const s = await open(await buildCourse(h));
        const twin = await buildCourse(h, { into: s });
        const draft = await buildCourse(h, { into: s, publish: false });
        expect((await school(s)).clubEventIds).toEqual([]);
        for (const [moduleId, eventId] of [
          [s.moduleId, seen],
          [twin.moduleId, seen],
          [draft.moduleId, draftClub],
        ])
          await h.pool.query(
            "UPDATE learning_modules SET club_event_id = $2 WHERE id = $1",
            [moduleId, eventId],
          );
        expect((await school(s)).clubEventIds).toEqual([seen]);
      });

      it("023 EARS-15: the school read names only the clubs the doctor feed can show", async () => {
        const s = await open(await buildCourse(h));
        for (const over of [
          { state: "draft" },
          { state: "hidden" },
          { removed: true },
          { audience: "experts" as const },
        ]) {
          await h.pool.query(
            "UPDATE learning_modules SET club_event_id = $2 WHERE id = $1",
            [s.moduleId, await club(8, over)],
          );
          expect((await school(s)).clubEventIds, JSON.stringify(over)).toEqual(
            [],
          );
        }
        const ended = await club(-8, { state: "ended" });
        await h.pool.query(
          "UPDATE learning_modules SET club_event_id = $2 WHERE id = $1",
          [s.moduleId, ended],
        );
        expect((await school(s)).clubEventIds).toEqual([ended]);
      });
    });

    describe("the mentoring request", () => {
      it("023 EARS-16: under `course-done` a guest gets 401 and a doctor without a done course 403, and nothing is stored", async () => {
        expect((await school(c)).mentoring).toEqual({
          eligibility: "course-done",
          eligible: null,
          request: null,
        });
        expect((await ask(c)).status).toBe(401);
        const d = await doctor(h);
        expect((await school(c, d.headers)).mentoring).toMatchObject({
          eligible: false,
          request: null,
        });
        const refused = await ask(c, d.headers);
        expect(refused.status).toBe(403);
        expect(refused.body.errorCode).toBe("MENTORING_NOT_ELIGIBLE");
        expect(await stored(c, d.personId)).toEqual([]);
      });

      it("023 EARS-16: a graduate's request is stored once and read back; a repeat answers the open one", async () => {
        const d = await graduate(c);
        expect((await school(c, d.headers)).mentoring).toMatchObject({
          eligible: true,
          request: null,
        });
        const first = await ask(c, d.headers);
        expect(first.status, JSON.stringify(first.body)).toBe(200);
        expect(first.body.schoolId).toBe(c.schoolId);
        h.advanceClock(5);
        const again = await ask(c, d.headers);
        expect(again.status).toBe(200);
        expect(again.body).toEqual(first.body);
        expect(await stored(c, d.personId)).toEqual([
          { id: first.body.id, state: "open" },
        ]);
        expect((await school(c, d.headers)).mentoring!.request).toEqual(
          first.body,
        );
        // Another reader sees neither the request nor that one exists.
        expect((await school(c)).mentoring!.request).toBeNull();
      });

      it("023 EARS-16: the school's `any-doctor` opens mentoring to every doctor; two parallel sends make one open request", async () => {
        const s = await open(await buildCourse(h, { school: OFFERS }));
        const set = await setRules(h, "school", s.schoolId, {
          "school.mentoringEligibility": "any-doctor",
        });
        expect(set.status, JSON.stringify(set.body)).toBe(200);
        const d = await doctor(h);
        expect((await school(s, d.headers)).mentoring).toMatchObject({
          eligibility: "any-doctor",
          eligible: true,
        });
        expect((await school(s)).mentoring).toMatchObject({
          eligibility: "any-doctor",
          eligible: null,
        });
        const sends = await Promise.all(
          Array.from({ length: 4 }, () => ask(s, d.headers)),
        );
        expect(sends.map((r) => r.status)).toEqual([200, 200, 200, 200]);
        expect(new Set(sends.map((r) => r.body.id)).size).toBe(1);
        expect(await stored(s, d.personId)).toHaveLength(1);
        expect((await ask(s)).status).toBe(401);
      });

      it("023 EARS-16: the setting belongs to the platform and the school; another level and another value are refused", async () => {
        for (const [kind, id, value] of [
          ["course", c.courseId, "any-doctor"],
          ["school", c.schoolId, "everyone"],
        ] as const)
          expect(
            (
              await setRules(h, kind, id, {
                "school.mentoringEligibility": value,
              })
            ).status,
          ).toBe(400);
      });

      it("023 EARS-16: a school without an offer has no mentoring and takes no request; an unpublished or unknown school is 404", async () => {
        const s = await open(await buildCourse(h));
        const d = await graduate(s);
        expect((await school(s, d.headers)).mentoring).toBeNull();
        const refused = await ask(s, d.headers);
        expect(refused.status).toBe(409);
        expect(refused.body.errorCode).toBe("INVALID_TRANSITION");
        await h.pool.query(
          "UPDATE learning_schools SET state = 'draft' WHERE id = $1",
          [s.schoolId],
        );
        expect((await ask(s, d.headers)).status).toBe(404);
        expect(
          (await ask({ ...s, schoolId: randomUUID() }, d.headers)).status,
        ).toBe(404);
        expect(await stored(s)).toEqual([]);
      });
    });

    describe("the staff's list", () => {
      it("023 EARS-16, EARS-26: the current name and email with the instant, newest first, a page at a time; never a phone", async () => {
        const s = await open(await buildCourse(h, { school: OFFERS }));
        const empty = await list(s);
        expect(empty.body).toEqual({
          data: [],
          total: 0,
          page: 1,
          pageSize: 20,
        });
        await h.pool.query(
          `WITH people AS (
             INSERT INTO users (zitadel_sub, email, display_name, role)
             SELECT gen_random_uuid()::text, 'mentee-' || n || '-' || $2 || '@ds.test', 'Врач ' || n, 'doctor_guest'
             FROM generate_series(1, 23) n RETURNING id, display_name)
           INSERT INTO learning_mentoring_requests (person_id, school_id, requested_at)
           SELECT id, $1, timestamptz '2026-12-01T10:00:00Z' + make_interval(hours => split_part(display_name, ' ', 2)::int)
           FROM people`,
          [s.schoolId, s.f.suffix],
        );
        const first = await list(s, "?page=1");
        expect(first.status, JSON.stringify(first.body)).toBe(200);
        expect(first.body.total).toBe(23);
        expect(first.body.data).toHaveLength(20);
        expect(first.body.data[0]).toEqual({
          id: expect.any(String),
          name: "Врач 23",
          email: `mentee-23-${s.f.suffix}@ds.test`,
          requestedAt: "2026-12-02T09:00:00.000Z",
        });
        const second = await list(s, "?page=2");
        expect(second.body.data.map((r) => r.name)).toEqual([
          "Врач 3",
          "Врач 2",
          "Врач 1",
        ]);
        await h.pool.query(
          "UPDATE users SET display_name = 'Новое Имя' WHERE email = $1",
          [`mentee-23-${s.f.suffix}@ds.test`],
        );
        expect((await list(s)).body.data[0]!.name).toBe("Новое Имя");
        expect((await list({ schoolId: randomUUID() })).status).toBe(404);
        expect((await list(s, "?pageSize=1000")).status).toBe(400);
      });

      it("023 EARS-28: a doctor and a staff member without content editing do not read the list", async () => {
        const d = await doctor(h);
        expect(
          (
            await call(
              h,
              "GET",
              `/admin/learning/schools/${c.schoolId}/mentoring-requests`,
              d.headers,
            )
          ).status,
        ).toBe(401);
        const sid = await staffSession(h, ["learning_rules_editor"]);
        expect((await list(c, "", sid)).status).toBe(403);
      });
    });
  },
);
