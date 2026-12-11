import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  doctorCoursePath,
  doctorSchoolPath,
  FeedSchoolsSchema,
  type FeedSchools,
} from "@ds/schemas";
import {
  bootHarness,
  buildCourse,
  call,
  doctor,
  type BuiltCourse,
  type Harness,
} from "../learning/harness.js";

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
    let other: Spec;
    let open: BuiltCourse;
    let openSecond: BuiltCourse;
    let preparing: BuiltCourse;
    let draftSchool: BuiltCourse;
    let foreign: BuiltCourse;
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
          ORDER BY random() LIMIT 4`,
      );
      expect(free.rows.length).toBe(4);
      [primary, partial, empty, elsewhere] = free.rows as [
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
    });

    afterAll(async () => {
      if (h && linkIds.length > 0)
        await h.pool.query(
          "DELETE FROM direction_specialties WHERE id = ANY($1::uuid[])",
          [linkIds],
        );
      await h?.close();
    });

    it("EARS-5: open schools and their published courses are the items, a course carrying its series episodes", async () => {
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
          seriesEpisodes: 2,
          state: null,
          href: doctorCoursePath(open.courseSlug),
        }),
        expect.objectContaining({
          kind: "course",
          slug: openSecond.courseSlug,
          seriesEpisodes: 1,
          state: null,
        }),
      ]);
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

    it("EARS-5: a guest reads the block; a signed-in doctor's courses carry their state", async () => {
      const guest = await read(primary.code, {});
      expect(guest.status).toBe(200);
      const { headers } = await doctor(h);
      const signedIn = await readSchools(primary.code, headers);
      const courses = signedIn.items.filter((i) => i.kind === "course");
      expect(courses.map((c) => c.state)).toEqual([
        "not-started",
        "not-started",
      ]);
    });
  },
);
