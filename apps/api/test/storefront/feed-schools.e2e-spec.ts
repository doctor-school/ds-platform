import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  doctorCoursePath,
  doctorSchoolPath,
  FEED_SCHOOL_COURSES_LIMIT,
  FeedSchoolsSchema,
  type FeedSchools,
} from "@ds/schemas";
import {
  bootHarness,
  buildCourse,
  call,
  DEVICE,
  doctor,
  type BuiltCourse,
  type Harness,
} from "../learning/harness.js";
import { SpecialtyFeedService } from "../../src/storefront/specialty-feed.service.js";

/**
 * 018 EARS-5 (#1500) — `GET /v1/storefront/feed/{specialty}/schools`, the
 * schools-and-courses block of the specialty feed (018-design §7).
 *
 * The schools and courses are built through the 023/024 admin API (the
 * learning harness), and a school reaches a specialty only over the managed
 * `direction_specialties` link of its direction — the same link the feed's
 * targeting reads. The specialties are book members no managed link reaches
 * yet, picked at random so sibling suites do not collide.
 */
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "018 EARS-5 feed schools and courses (e2e)",
  () => {
    let h: Harness;
    type Spec = { id: string; code: string };
    let primary: Spec;
    let partial: Spec;
    let empty: Spec;
    let elsewhere: Spec;
    let wide: Spec;
    let volume: Spec;
    let other: Spec;
    let open: BuiltCourse;
    let openSecond: BuiltCourse;
    let preparing: BuiltCourse;
    let draftSchool: BuiltCourse;
    let foreign: BuiltCourse;
    let third: BuiltCourse;
    let preparingSecond: BuiltCourse;
    const linkIds: string[] = [];

    const link = async (directionId: string, specialtyId: string) => {
      const id = randomUUID();
      await h.pool.query(
        "INSERT INTO direction_specialties (id, direction_id, specialty_minzdrav_id, status) VALUES ($1, $2, $3, 'active')",
        [id, directionId, specialtyId],
      );
      linkIds.push(id);
    };
    const publishSchool = (schoolId: string, soonNote: string | null = null) =>
      h.pool.query(
        "UPDATE learning_schools SET state = 'published', soon_note = $2 WHERE id = $1",
        [schoolId, soonNote],
      );
    const read = (specialty: string, headers?: Record<string, string>) =>
      call<FeedSchools & { status?: number; errorCode?: string }>(
        h,
        "GET",
        `/storefront/feed/${encodeURIComponent(specialty)}/schools`,
        headers,
      );
    const readSchools = async (
      specialty: string,
      headers?: Record<string, string>,
    ) => {
      const response = await read(specialty, headers);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      return FeedSchoolsSchema.parse(response.body);
    };

    beforeAll(async () => {
      h = await bootHarness();
      const free = await h.pool.query<Spec>(
        `SELECT s.id, s.code FROM specialties_minzdrav s
          WHERE s.is_other = false
            AND NOT EXISTS (SELECT 1 FROM direction_specialties ds WHERE ds.specialty_minzdrav_id = s.id)
          ORDER BY random() LIMIT 6`,
      );
      expect(free.rows.length).toBe(6);
      [primary, partial, empty, elsewhere, wide, volume] = free.rows as [
        Spec,
        Spec,
        Spec,
        Spec,
        Spec,
        Spec,
      ];
      other = (
        await h.pool.query<Spec>(
          "SELECT id, code FROM specialties_minzdrav WHERE is_other = true",
        )
      ).rows[0]!;

      // An open school: two published courses (two and one published
      // lessons) and a draft course that never reaches a doctor read.
      open = await buildCourse(h, {
        school: { title: `Школа А ${randomUUID().slice(0, 8)}` },
        lessons: 2,
      });
      const into = { f: open.f, schoolId: open.schoolId };
      openSecond = await buildCourse(h, { into });
      await buildCourse(h, { into, publish: false });
      await publishSchool(open.schoolId);
      await link(open.f.directionId, primary.id);

      // A published school with no published course is «Готовится» (LD-4).
      preparing = await buildCourse(h, {
        school: { title: `Школа Б ${randomUUID().slice(0, 8)}` },
        publish: false,
      });
      await publishSchool(preparing.schoolId, "Первый курс — весной");
      await link(preparing.f.directionId, primary.id);
      await link(preparing.f.directionId, partial.id);

      // A draft school reaches no doctor read, even with a published course.
      draftSchool = await buildCourse(h);
      await link(draftSchool.f.directionId, primary.id);

      // A school of another specialty's direction is not this feed's.
      foreign = await buildCourse(h);
      await publishSchool(foreign.schoolId);
      await link(foreign.f.directionId, elsewhere.id);

      // A specialty reaching two open schools and a school in preparation —
      // the batching test compares its read with the one-school `elsewhere`.
      await link(open.f.directionId, wide.id);
      await link(foreign.f.directionId, wide.id);
      await link(preparing.f.directionId, wide.id);

      // A realistic volume: three open schools of several courses each and two
      // schools in preparation.
      third = await buildCourse(h, {
        school: { title: `Школа В ${randomUUID().slice(0, 8)}` },
      });
      const intoThird = { f: third.f, schoolId: third.schoolId };
      await buildCourse(h, { into: intoThird });
      await buildCourse(h, { into: intoThird });
      await publishSchool(third.schoolId);
      preparingSecond = await buildCourse(h, {
        school: { title: `Школа Г ${randomUUID().slice(0, 8)}` },
        publish: false,
      });
      await publishSchool(preparingSecond.schoolId, null);
      for (const school of [open, foreign, third, preparing, preparingSecond])
        await link(school.f.directionId, volume.id);
    });

    afterAll(async () => {
      if (h && linkIds.length > 0)
        await h.pool.query(
          "DELETE FROM direction_specialties WHERE id = ANY($1::uuid[])",
          [linkIds],
        );
      await h?.close();
    });

    it("EARS-5: an open school is an item followed by its first published course, a course carrying its lesson count", async () => {
      const feed = await readSchools(primary.code);
      const schoolSlug = `school-${open.f.suffix}`;
      expect(feed.items).toEqual([
        expect.objectContaining({
          kind: "school",
          slug: schoolSlug,
          courseCount: 2,
          lessonCount: 3,
          href: doctorSchoolPath(schoolSlug),
        }),
        expect.objectContaining({
          kind: "course",
          slug: open.courseSlug,
          school: expect.objectContaining({ slug: schoolSlug }),
          lessonCount: 2,
          state: null,
          href: doctorCoursePath(open.courseSlug),
        }),
      ]);
      expect(FEED_SCHOOL_COURSES_LIMIT).toBe(1);
      expect(JSON.stringify(feed)).not.toContain(openSecond.courseSlug);
    });

    it("EARS-5: a published school with no published course is «Готовится» in preparing, the draft school nowhere", async () => {
      const feed = await readSchools(primary.code);
      const preparingSlug = `school-${preparing.f.suffix}`;
      expect(feed.preparing).toEqual([
        {
          slug: preparingSlug,
          title: expect.stringContaining("Школа Б"),
          soonNote: "Первый курс — весной",
          href: doctorSchoolPath(preparingSlug),
        },
      ]);
      const slugs = JSON.stringify(feed);
      expect(slugs).not.toContain(`school-${draftSchool.f.suffix}`);
      expect(slugs).not.toContain(draftSchool.courseSlug);
      expect(slugs).not.toContain(`school-${foreign.f.suffix}`);
    });

    it("EARS-5: a specialty with only a school in preparation keeps the block with preparing alone", async () => {
      const feed = await readSchools(partial.code);
      expect(feed.items).toEqual([]);
      expect(feed.preparing.map((s) => s.slug)).toEqual([
        `school-${preparing.f.suffix}`,
      ]);
    });

    it("EARS-5: a specialty with no school is empty, and «Другое» too", async () => {
      expect(await readSchools(empty.code)).toEqual({
        items: [],
        preparing: [],
      });
      expect(await readSchools(other.code)).toEqual({
        items: [],
        preparing: [],
      });
    });

    it("EARS-5: an unknown specialty is the feed's 404, as the sibling block reads answer", async () => {
      const unknown = `nope-${randomUUID()}`;
      const response = await read(unknown);
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({
        status: 404,
        errorCode: "SPECIALTY_FEED_NOT_FOUND",
      });
      const sibling = await call(
        h,
        "GET",
        `/storefront/feed/${unknown}/adjacent`,
      );
      expect(sibling.status).toBe(response.status);
    });

    it("EARS-5: no project, project id or price reaches the payload", async () => {
      const response = await read(primary.code);
      expect(response.status).toBe(200);
      const raw = JSON.stringify(response.body);
      expect(raw).toContain(open.courseSlug);
      expect(raw).not.toMatch(/projectId|проект|price|цена|₽/i);
      for (const f of [open.f, preparing.f])
        expect(raw).not.toContain(f.projectId);
    });

    it("EARS-5: the read is per reader — private, no-store, varying by Cookie — for a guest and a signed-in doctor", async () => {
      // A signed-in doctor's course states are on this payload: a shared
      // cache must never serve one reader's read to another.
      const { headers } = await doctor(h);
      for (const reader of [DEVICE, headers]) {
        const res = await h.app.inject({
          method: "GET",
          url: `/v1/storefront/feed/${encodeURIComponent(primary.code)}/schools`,
          headers: reader,
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers["cache-control"]).toBe("private, no-store");
        expect(String(res.headers["vary"])).toMatch(/\bCookie\b/i);
      }
    });

    it("EARS-5: every school of the feed is read in one batch — the query count does not grow with the schools", async () => {
      const feed = h.app.get(SpecialtyFeedService);
      const { personId } = await doctor(h);
      // Count the statements the read actually issues. This counts because the
      // read runs OFF THE POOL: drizzle's non-transactional session dispatches
      // through `pool.query`, the method patched here (the recordings
      // projection precedent, `recordings/projection.spec.ts`).
      const statementsOf = async (specialty: string) => {
        const original = h.pool.query.bind(h.pool);
        let statements = 0;
        (h.pool as unknown as { query: typeof h.pool.query }).query = ((
          ...args: unknown[]
        ) => {
          statements += 1;
          return (original as (...a: unknown[]) => unknown)(...args);
        }) as typeof h.pool.query;
        try {
          const read = await feed.schools({ specialty, personId });
          return { statements, read };
        } finally {
          (h.pool as unknown as { query: typeof h.pool.query }).query =
            original;
        }
      };
      // Warm any per-process lookups so both counts measure the read alone.
      await statementsOf(elsewhere.code);
      await statementsOf(wide.code);

      const one = await statementsOf(elsewhere.code);
      const many = await statementsOf(wide.code);
      const openSchools = (r: FeedSchools) =>
        r.items.filter((i) => i.kind === "school").length;
      expect(openSchools(one.read)).toBe(1);
      expect(openSchools(many.read)).toBe(2);
      expect(many.read.preparing).toHaveLength(1);
      expect(one.statements).toBeGreaterThan(0);
      expect(many.statements).toBe(one.statements);
    });

    it("EARS-5: at a realistic volume every open school and every school in preparation is on the read, and only the first school carries its courses — up to the contract's depth", async () => {
      const feed = await readSchools(volume.code);
      const openSlugs = [open, foreign, third].map(
        (c) => `school-${c.f.suffix}`,
      );
      const schools = feed.items.filter((i) => i.kind === "school");
      expect(schools.map((i) => i.slug).sort()).toEqual([...openSlugs].sort());
      expect(feed.preparing.map((s) => s.slug).sort()).toEqual(
        [preparing, preparingSecond].map((c) => `school-${c.f.suffix}`).sort(),
      );

      // Read order: the first school, then its first courses, then every
      // other school with no course item — their courses are on their school
      // screens (LD-3).
      const [first, ...rest] = feed.items;
      expect(first?.kind).toBe("school");
      const courses = rest.slice(0, FEED_SCHOOL_COURSES_LIMIT);
      expect(courses.every((i) => i.kind === "course")).toBe(true);
      expect(courses).toHaveLength(FEED_SCHOOL_COURSES_LIMIT);
      for (const course of courses)
        expect(course.kind === "course" && course.school.slug).toBe(
          first!.slug,
        );
      expect(
        rest.slice(FEED_SCHOOL_COURSES_LIMIT).every((i) => i.kind === "school"),
      ).toBe(true);
      expect(feed.items).toHaveLength(
        openSlugs.length + FEED_SCHOOL_COURSES_LIMIT,
      );

      // The course is the first of its school's own 023 read.
      const school = await call<{ courses: Array<{ slug: string }> }>(
        h,
        "GET",
        `/learning/schools/${first!.slug}`,
      );
      expect(courses.map((c) => c.slug)).toEqual(
        school.body.courses
          .slice(0, FEED_SCHOOL_COURSES_LIMIT)
          .map((c) => c.slug),
      );
    });

    it("EARS-5: a guest reads the block; a signed-in doctor's courses carry their state", async () => {
      const guest = await read(primary.code, {});
      expect(guest.status).toBe(200);
      const { headers } = await doctor(h);
      const signedIn = await readSchools(primary.code, headers);
      const courses = signedIn.items.filter((i) => i.kind === "course");
      expect(courses.map((c) => c.state)).toEqual(["not-started"]);
    });

    it("EARS-5: a course item carries the 023 school read's card fields — its document and next lesson included — so the one course card draws it alike on both", async () => {
      const schoolSlug = `school-${open.f.suffix}`;
      for (const headers of [{}, (await doctor(h)).headers]) {
        const feed = await readSchools(primary.code, headers);
        const school = await call<{
          courses: Array<Record<string, unknown> & { slug: string }>;
        }>(h, "GET", `/learning/schools/${schoolSlug}`, headers);
        expect(school.status).toBe(200);
        const fields = [
          "title",
          "description",
          "lessonCount",
          "academicHours",
          "document",
          "partner",
          "state",
          "nextLessonNumber",
        ] as const;
        const pick = (c: Record<string, unknown>) =>
          Object.fromEntries(fields.map((f) => [f, c[f]]));
        const onFeed = feed.items.filter((i) => i.kind === "course");
        // The feed carries the first of the school's courses (LD-3); those it
        // carries are the 023 read's, field for field.
        const returned = school.body.courses.slice(
          0,
          FEED_SCHOOL_COURSES_LIMIT,
        );
        expect(onFeed.map((c) => c.slug)).toEqual(returned.map((c) => c.slug));
        expect(onFeed.map(pick)).toEqual(returned.map(pick));
        for (const course of onFeed)
          expect(course.document).toEqual(
            expect.objectContaining({ kind: expect.any(String) }),
          );
      }
    });
  },
);
