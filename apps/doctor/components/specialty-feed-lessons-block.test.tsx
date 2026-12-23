import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  doctorStepPath,
  specialtyFeedPath,
  type FeedLessonOfTheDay,
} from "@ds/schemas";

import {
  SpecialtyFeedLessonsBody,
  SpecialtyFeedLessonsFrame,
  SpecialtyFeedLessonsSkeleton,
  type LessonsRead,
} from "@/components/specialty-feed-lessons-block";

/**
 * 018 EARS-6 — the lessons block renders what its read answers. Static server
 * markup keeps the doctor unit tier on its node environment; the browser tier
 * (`e2e/feed-lessons.spec.ts`) drives the real page.
 */
const CODE = "travmatologiya-i-ortopediya";
const STEP = doctorStepPath(
  "artroskopiya-kolena",
  "00000000-0000-4000-8000-000000000101",
);
const lesson = (
  extra: Partial<FeedLessonOfTheDay> = {},
): FeedLessonOfTheDay => ({
  date: "2026-08-23",
  id: "00000000-0000-4000-8000-000000000011",
  title: "Клинический случай: разрыв ПКС у бегуньи",
  durationMin: 14,
  course: { slug: "artroskopiya-kolena", title: "Артроскопия колена" },
  school: { slug: "travma", title: "Школа травматологии и ортопедии" },
  state: null,
  href: STEP,
  ...extra,
});

const retry = async () => null;
const render = (read: LessonsRead) =>
  renderToStaticMarkup(
    <SpecialtyFeedLessonsFrame>
      <SpecialtyFeedLessonsBody
        read={read}
        retry={retry}
        specialtyCode={CODE}
      />
    </SpecialtyFeedLessonsFrame>,
  );
const ok = (lessonOfTheDay: FeedLessonOfTheDay | null): LessonsRead => ({
  ok: true,
  value: { lessonOfTheDay },
});
const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const hrefs = (html: string) =>
  [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1]);

describe("018 EARS-6: the lessons block", () => {
  it("EARS-6: the canvas eyebrow and heading, then the lesson of the day with its school, course and length, one link to its first step", () => {
    const html = render(ok(lesson()));
    expect(html).toContain('data-screen-label="d-feed · уроки"');
    expect(html).toMatch(/<h2[^>]*>Уроки<\/h2>/);
    expect(hrefs(html)).toEqual([STEP]);
    const t = text(html);
    for (const part of [
      "Учитесь в своём темпе",
      "Урок дня",
      "Школа травматологии и ортопедии",
      "Клинический случай: разрыв ПКС у бегуньи",
      "Курс «Артроскопия колена»",
      "14 мин",
      "Смотреть урок →",
    ])
      expect(t).toContain(part);
  });

  it("EARS-6: the card names the read's own calendar day, whatever the server's time zone", () => {
    expect(text(render(ok(lesson())))).toContain("урок дня · 23 августа");
    expect(text(render(ok(lesson({ date: "2027-01-01" }))))).toContain(
      "урок дня · 1 января",
    );
  });

  it("EARS-6: a started lesson continues; a done one is marked and its call promises no repeat", () => {
    const started = render(ok(lesson({ state: "started" })));
    expect(text(started)).toContain("Продолжить →");
    expect(hrefs(started)).toEqual([STEP]);
    const done = render(ok(lesson({ state: "done" })));
    expect(text(done)).toContain("✓ Завершено");
    expect(text(done)).toContain("Открыть урок →");
    expect(text(done)).not.toMatch(/повтор|заново|ещё раз|снова/i);
    expect(hrefs(done)).toEqual([STEP]);
  });

  it("EARS-11: a guest's card keeps the public metadata and leads to registration with this feed as the return target", () => {
    const html = render(ok(lesson({ state: "gate" })));
    expect(text(html)).toContain("нужна регистрация");
    expect(text(html)).toContain("Клинический случай: разрыв ПКС у бегуньи");
    expect(hrefs(html)).toEqual([
      `/register?returnTo=${encodeURIComponent(specialtyFeedPath(CODE))}`,
    ]);
    expect(html).not.toContain(STEP);
  });

  it("EARS-6: no lesson of the day — the block stays and says so", () => {
    const html = render(ok(null));
    expect(html).toMatch(/<h2[^>]*>Уроки<\/h2>/);
    expect(html).toContain('data-testid="specialty-feed-lessons-empty"');
    expect(text(html)).toContain("По вашей специальности пока нет уроков");
    expect(hrefs(html)).toEqual([]);
  });

  it("EARS-12: a failed read is the block's own error with «Повторить»", () => {
    const html = render({ ok: false });
    expect(html).toMatch(/<h2[^>]*>Уроки<\/h2>/);
    expect(text(html)).toContain("Не удалось загрузить уроки");
    expect(text(html)).toContain("Повторить");
    expect(hrefs(html)).toEqual([]);
  });

  it("EARS-12: the loading skeleton is announced and carries no link", () => {
    const html = renderToStaticMarkup(<SpecialtyFeedLessonsSkeleton />);
    expect(html).toContain('aria-busy="true"');
    expect(text(html)).toContain("Уроки загружаются");
    expect(hrefs(html)).toEqual([]);
  });

  it("EARS-6: no state mentions the application, an all-lessons link, points or money", () => {
    for (const read of [
      ok(lesson()),
      ok(lesson({ state: "gate" })),
      ok(lesson({ state: "started" })),
      ok(lesson({ state: "done" })),
      ok(null),
      { ok: false } as const,
    ]) {
      expect(text(render(read))).not.toMatch(
        /приложени|телефон|QR|все \d* ?урок|pul|очк|бесплатн|₽|руб|цена|стоимост|оплат|купить/i,
      );
    }
  });
});
