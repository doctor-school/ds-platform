import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  doctorCoursePath,
  doctorSchoolPath,
  type FeedCourseItem,
  type FeedSchoolItem,
  type FeedSchoolRef,
  type FeedSchools,
  type LearningSchoolCourse,
} from "@ds/schemas";
import { schoolCourseCard } from "@ds/learning/ui";

import {
  SpecialtyFeedSchoolsFrame,
  SpecialtyFeedSchoolsList,
  SpecialtyFeedSchoolsSkeleton,
  schoolsCards,
  type SchoolsRead,
} from "@/components/specialty-feed-schools-block";
import { DOCTOR_LEARNING } from "@/lib/learning.host-config";

/**
 * 018 EARS-5 — the schools-and-courses block renders what its read answers.
 * Static server markup keeps the doctor unit tier on its node environment; the
 * browser tier (`e2e/feed-schools.spec.ts`) drives the real page.
 */
const school: FeedSchoolItem = {
  kind: "school",
  slug: "ortobiologiya",
  title: "Школа ортобиологии",
  description: "От биологии тканей до протоколов применения.",
  courseCount: 2,
  lessonCount: 12,
  href: doctorSchoolPath("ortobiologiya"),
};
const course = (
  slug: string,
  lessonCount: number,
  extra: Partial<FeedCourseItem> = {},
): FeedCourseItem => ({
  kind: "course",
  slug,
  title: `Курс ${slug}`,
  description: "Описание курса.",
  school: { slug: school.slug, title: school.title },
  lessonCount,
  academicHours: 36,
  document: { kind: "certificate", prerequisites: "" },
  partner: null,
  state: null,
  nextLessonNumber: null,
  href: doctorCoursePath(slug),
  ...extra,
});
const preparing: FeedSchoolRef = {
  slug: "artroskopiya",
  title: "Школа артроскопии",
  soonNote: "Первый курс — весной",
  href: doctorSchoolPath("artroskopiya"),
};

const retry = async () => null;
const render = (read: SchoolsRead) =>
  renderToStaticMarkup(
    <SpecialtyFeedSchoolsFrame>
      <SpecialtyFeedSchoolsList
        read={read}
        retry={retry}
        specialtyCode="travmatologiya-i-ortopediya"
      />
    </SpecialtyFeedSchoolsFrame>,
  );
const ok = (value: FeedSchools): SchoolsRead => ({ ok: true, value });
const text = (html: string) => html.replace(/<[^>]+>/g, " ");

describe("018 EARS-5: the schools-and-courses block", () => {
  it("EARS-5: the canvas eyebrow and heading, then a card per school and course in read order, each one link", () => {
    const html = render(
      ok({ items: [school, course("ortobio-1", 9)], preparing: [] }),
    );
    expect(html).toContain('data-screen-label="d-feed · школы и курсы"');
    expect(html).toContain("Путь в новую специальность");
    expect(html).toMatch(/<h2[^>]*>Школы и курсы<\/h2>/);
    const hrefs = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(hrefs).toEqual(["/schools/ortobiologiya", "/courses/ortobio-1"]);
    expect(text(html)).toContain("Открыть школу →");
    expect(text(html)).toContain("уроков в программе");
  });

  it("EARS-5: a course is counted in lessons — never as a series", () => {
    for (const [lessons, counted] of [
      [9, /9\s+уроков/],
      [1, /1\s+урок(?![а-я])/],
      [3, /3\s+урока/],
    ] as const) {
      const t = text(
        render(ok({ items: [school, course("a", lessons)], preparing: [] })),
      );
      expect(t).toMatch(counted);
      expect(t).not.toMatch(/сери[яийе]|сериал/i);
      expect(t).toContain("Курс");
    }
  });

  it("EARS-5: a partner course carries the partner mark; a course without one carries none", () => {
    const html = render(
      ok({
        items: [
          school,
          course("p", 4, { partner: { name: "Ортомед" } }),
          course("q", 2),
        ],
        preparing: [],
      }),
    );
    expect(html.match(/Партнёрский материал · Ортомед/g)).toHaveLength(1);
  });

  it("EARS-5: a signed-in doctor's started and done courses show their own state", () => {
    const html = render(
      ok({
        items: [
          school,
          course("s", 4, { state: "started", nextLessonNumber: 3 }),
          course("d", 2, { state: "done" }),
          course("n", 2, { state: "not-started" }),
        ],
        preparing: [],
      }),
    );
    expect(text(html)).toContain("Продолжить — урок 3 →");
    expect(text(html)).toContain("✓ Завершено");
  });

  it("EARS-5: the block renders the read as it answers — every school and every school in preparation, in read order, no client-side cap", () => {
    // A specialty at realistic volume, in the read's contract shape (LD-3):
    // three open schools — the first followed by its first course — and two
    // schools in preparation.
    const schools = ["a", "b", "c"].map((slug): FeedSchoolItem => ({
      ...school,
      slug,
      title: `Школа ${slug}`,
      href: doctorSchoolPath(slug),
    }));
    const second = { ...preparing, slug: "x", title: "Школа икс" };
    const volume = render(
      ok({
        items: [
          schools[0]!,
          course("a-0", 5, { school: { slug: "a", title: "Школа a" } }),
          schools[1]!,
          schools[2]!,
        ],
        preparing: [preparing, second],
      }),
    );
    expect(
      volume.match(/data-testid="specialty-feed-schools-item"/g),
    ).toHaveLength(6);
    const hrefs = [...volume.matchAll(/<a [^>]*href="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(hrefs).toEqual([
      "/schools/a",
      "/courses/a-0",
      "/schools/b",
      "/schools/c",
    ]);
    expect(text(volume)).toContain("Школа артроскопии");
    expect(text(volume)).toContain("Школа икс");

    // The host selects nothing: a longer read is drawn whole.
    const long = schoolsCards({
      items: schools.flatMap((s) => [
        s,
        ...Array.from({ length: 7 }, (_, i) =>
          course(`${s.slug}-${i}`, 5, {
            school: { slug: s.slug, title: s.title },
          }),
        ),
      ]),
      preparing: [preparing, second],
    });
    expect(long).toHaveLength(26);

    // The canvas composition — a school, a course, a school in preparation.
    const canvas = render(
      ok({ items: [school, course("ortobio-1", 9)], preparing: [preparing] }),
    );
    expect(
      canvas.match(/data-testid="specialty-feed-schools-item"/g),
    ).toHaveLength(3);
    expect(text(canvas)).toContain("Школа артроскопии");
  });

  it("EARS-5: a school in preparation beside open schools is a «скоро» card that leads nowhere", () => {
    const html = render(ok({ items: [school], preparing: [preparing] }));
    expect(text(html)).toContain("Школа артроскопии");
    expect(text(html)).toContain("готовится");
    expect(text(html)).toContain("Первый курс — весной");
    expect(html).not.toContain('href="/schools/artroskopiya"');
  });

  it("EARS-5: only schools in preparation — the block stays with «Готовится» and names them", () => {
    const html = render(ok({ items: [], preparing: [preparing] }));
    expect(html).toMatch(/<h2[^>]*>Школы и курсы<\/h2>/);
    expect(html).toContain('data-testid="specialty-feed-schools-preparing"');
    expect(text(html)).toContain("Готовится");
    expect(text(html)).toContain("Школы по вашей специальности готовятся");
    expect(text(html)).toContain("Школа артроскопии");
    // The canvas sentence about events «ниже» is untrue under F-018-1 = Б.
    expect(text(html)).not.toMatch(/ниже/);
  });

  it("EARS-12: no school at all — the block stays: the canvas dashed frame, its statement, the adjacent areas and the general platform events", () => {
    const html = render(ok({ items: [], preparing: [] }));
    expect(html).toMatch(/<h2[^>]*>Школы и курсы<\/h2>/);
    expect(html).toMatch(
      /<div class="[^"]*border-dashed[^"]*text-center[^"]*" data-testid="specialty-feed-schools-empty"/,
    );
    expect(text(html)).toContain("По вашей специальности пока нет школ");
    expect(html).toMatch(
      /<a [^>]*href="#specialty-feed-adjacent-heading"[^>]*>Смежные области ↓<\/a>/,
    );
    expect(html).toMatch(
      /<a [^>]*href="\/events\?specialty=all"[^>]*>Общие события платформы →<\/a>/,
    );
  });

  it("EARS-5: the block's first school is the canvas featured card; the rest are the normal size", () => {
    const cards = schoolsCards({
      items: [
        school,
        course("a", 9),
        { ...school, slug: "b", href: "/schools/b" },
      ],
      preparing: [preparing],
    });
    expect(cards.map((card) => card.featured === true)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("EARS-5: a course card on the feed is the one 023 course card — the same card as on its school screen", () => {
    const shared = {
      slug: "ortobio-1",
      title: "Ортобиология. Базовый",
      description: "Три модуля по шесть уроков.",
      lessonCount: 18,
      academicHours: 36,
      document: { kind: "certificate-nmo", prerequisites: "" },
      partner: { name: "Ортомед" },
    } as const;
    for (const progress of [
      { state: null, nextLessonNumber: null },
      { state: "not-started", nextLessonNumber: null },
      { state: "started", nextLessonNumber: 4 },
      { state: "done", nextLessonNumber: null },
    ] as const) {
      const onSchoolScreen: LearningSchoolCourse = {
        id: "00000000-0000-4000-8000-000000000001",
        ...shared,
        ...progress,
      };
      const onFeed = schoolsCards({
        items: [
          school,
          course(shared.slug, shared.lessonCount, { ...shared, ...progress }),
        ],
        preparing: [],
      })[1];
      expect(onFeed).toEqual(
        schoolCourseCard(DOCTOR_LEARNING, school.title, onSchoolScreen),
      );
    }
  });

  it("EARS-5: a failed read is the block's own error with «Повторить»", () => {
    const html = render({ ok: false });
    expect(html).toMatch(/<h2[^>]*>Школы и курсы<\/h2>/);
    expect(text(html)).toContain("Не удалось загрузить школы и курсы");
    expect(text(html)).toContain("Повторить");
    expect(html).not.toContain("<a ");
  });

  it("EARS-5: the loading skeleton is announced and carries no link", () => {
    const html = renderToStaticMarkup(<SpecialtyFeedSchoolsSkeleton />);
    expect(html).toContain('aria-busy="true"');
    expect(text(html)).toContain("Школы и курсы загружаются");
    expect(html).not.toContain("<a ");
  });

  it("EARS-5: no project, price, cart, subscription or payment wording in any state", () => {
    for (const read of [
      ok({
        items: [school, course("p", 4, { partner: { name: "Ортомед" } })],
        preparing: [preparing],
      }),
      ok({ items: [], preparing: [preparing] }),
      ok({ items: [], preparing: [] }),
      { ok: false } as const,
    ]) {
      const t = text(render(read));
      expect(t).not.toMatch(
        /проект|₽|руб|цена|стоимост|корзин|подписк|оплат|купить|бесплатн/i,
      );
    }
  });
});
