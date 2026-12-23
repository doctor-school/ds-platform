import { Suspense, type ReactNode } from "react";
import { headers } from "next/headers";
import { specialtyFeedPath, type FeedLessonOfTheDay } from "@ds/schemas";
import { FeedCard, type FeedContentCardData } from "@ds/design-system/blocks";
import { BlockError, BlockRetry } from "@ds/events-storefront/block";
import { SCHOOL_UI_COPY, registerHref } from "@ds/learning/ui";

import {
  SpecialtyFeedBlockEmpty,
  SpecialtyFeedBlockFrame,
  SpecialtyFeedBlockSkeleton,
} from "@/components/specialty-feed-block-frame";
import { DOCTOR_LEARNING } from "@/lib/learning.host-config";
import {
  fetchSpecialtyFeedLessons,
  type FeedLessonsRead,
} from "@/lib/specialty-feed";

/**
 * Canvas labels (`design-source/doctor-feed.dc.html`, «d-feed · уроки») and the
 * block's own states (018-design §3). A started lesson continues in the course
 * card's words; a done one is only read while the repeat is off (024, #4015),
 * so its call says no more than that the lesson opens.
 */
const COPY = {
  kicker: "Учитесь в своём темпе",
  heading: "Уроки",
  cardKicker: "Урок дня",
  minutes: (n: number) => `${n} мин`,
  /** The day and its month stay on one line («23 августа»). */
  day: (date: string) =>
    `урок дня · ${DAY.format(new Date(date)).replace(" ", "\u00a0")}`,
  course: (title: string) => `Курс «${title}»`,
  open: "Смотреть урок →",
  started: SCHOOL_UI_COPY.cta.started(null),
  done: "Открыть урок →",
  empty: "По вашей специальности пока нет уроков",
  loading: "Уроки загружаются",
  errorTitle: "Не удалось загрузить уроки",
  errorBody: "Сервер не ответил. Проверьте соединение и попробуйте снова.",
} as const;

/**
 * The read's `date` is a calendar day, not an instant: a bare `YYYY-MM-DD`
 * parses as UTC midnight and is printed back in UTC, so it never shifts.
 */
const DAY = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

export type LessonsRead = FeedLessonsRead;

/** The host's block retry: re-runs this block's read alone and answers its body. */
export type LessonsBlockRetryAction = (
  specialtyCode: string,
) => Promise<ReactNode>;

/**
 * 018 EARS-6 (#1501) — «Уроки», the block after the schools and courses
 * (F-018-1 = Б). Its read is `GET /v1/storefront/feed/{code}/lessons`: the
 * lesson of the day, the same for every reader of the specialty (LD-10). The
 * card is the design-system doctor content card (`FeedCard`, variant Б, LD-2)
 * in the canvas `featured` size; it opens the lesson's first step, and a
 * guest's card leads to registration and back to this feed (EARS-11).
 *
 * Not built from the canvas, on purpose: the mobile-application line (LD-6),
 * «Все N уроков →» and the three plain lesson rows (EARS-6 presents the lesson
 * of the day alone), and the counter «10 Pul · конспект прилагается» (no read
 * carries either).
 *
 * The heading renders at once; the card streams in behind the block's own
 * skeleton, and a failed read is the block's own error with «Повторить»,
 * which re-runs this read alone (LD-7).
 */
export function SpecialtyFeedLessonsBlock({
  specialtyCode,
  retry,
}: {
  specialtyCode: string;
  retry: LessonsBlockRetryAction;
}) {
  return (
    <SpecialtyFeedLessonsFrame>
      <Suspense fallback={<SpecialtyFeedLessonsSkeleton />}>
        <SpecialtyFeedLessonsRead retry={retry} specialtyCode={specialtyCode} />
      </Suspense>
    </SpecialtyFeedLessonsFrame>
  );
}

async function SpecialtyFeedLessonsRead({
  specialtyCode,
  retry,
}: {
  specialtyCode: string;
  retry: LessonsBlockRetryAction;
}) {
  const read = await fetchSpecialtyFeedLessons(specialtyCode, await headers());
  return (
    <SpecialtyFeedLessonsBody
      read={read}
      retry={retry}
      specialtyCode={specialtyCode}
    />
  );
}

/** The block's section, eyebrow and heading around its body. */
export function SpecialtyFeedLessonsFrame({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <SpecialtyFeedBlockFrame
      heading={COPY.heading}
      kicker={COPY.kicker}
      kind="lessons"
      screenLabel="d-feed · уроки"
    >
      {children}
    </SpecialtyFeedBlockFrame>
  );
}

/** The block's body from its read — what its «Повторить» re-renders. */
export function SpecialtyFeedLessonsBody({
  specialtyCode,
  read,
  retry,
}: {
  specialtyCode: string;
  read: LessonsRead;
  retry: LessonsBlockRetryAction;
}) {
  if (!read.ok) {
    return (
      <BlockRetry retry={retry.bind(null, specialtyCode)}>
        <BlockError
          title={COPY.errorTitle}
          description={COPY.errorBody}
          testId="specialty-feed-lessons-error"
        />
      </BlockRetry>
    );
  }
  const { lessonOfTheDay } = read.value;
  if (!lessonOfTheDay) {
    return (
      <SpecialtyFeedBlockEmpty
        statement={COPY.empty}
        testId="specialty-feed-lessons-empty"
      />
    );
  }
  return (
    <div data-testid="specialty-feed-lessons-item">
      <FeedCard card={lessonCard(lessonOfTheDay, specialtyCode)} />
    </div>
  );
}

/** The block's placeholder while its read is in flight (canvas `stLoading`). */
export function SpecialtyFeedLessonsSkeleton() {
  return (
    <SpecialtyFeedBlockSkeleton
      label={COPY.loading}
      rows={1}
      testId="specialty-feed-lessons-loading"
    />
  );
}

/**
 * The lesson of the day as the doctor content card. A guest's card returns to
 * this feed after registration: the return target keeps the path alone — the
 * same-origin guard drops a fragment — so it names the page, not the block.
 */
function lessonCard(
  lesson: FeedLessonOfTheDay,
  specialtyCode: string,
): FeedContentCardData {
  return {
    kind: "content",
    href:
      lesson.state === "gate"
        ? registerHref(DOCTOR_LEARNING, specialtyFeedPath(specialtyCode))
        : lesson.href,
    kicker: COPY.cardKicker,
    scope: lesson.school.title,
    title: lesson.title,
    description: null,
    metric: {
      value: COPY.minutes(lesson.durationMin),
      label: COPY.day(lesson.date),
    },
    facts: [COPY.course(lesson.course.title)],
    state: lesson.state,
    partner: null,
    cta:
      lesson.state === "started"
        ? COPY.started
        : lesson.state === "done"
          ? COPY.done
          : COPY.open,
    featured: true,
  };
}
