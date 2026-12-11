import { Suspense, type ReactNode } from "react";
import { headers } from "next/headers";
import type {
  FeedCourseItem,
  FeedSchoolItem,
  FeedSchoolRef,
  FeedSchools,
} from "@ds/schemas";
import { Badge } from "@ds/design-system/badge";
import {
  FeedCard,
  type FeedContentCardData,
} from "@ds/design-system/blocks";
import { Link } from "@ds/design-system/link";
import { Skeleton } from "@ds/design-system/skeleton";
import { BlockError, BlockRetry } from "@ds/events-storefront/block";
import { SCHOOL_UI_COPY, academicHoursText } from "@ds/learning/ui";

import { fetchSpecialtyFeedSchools, type FeedSchoolsRead } from "@/lib/specialty-feed";

/**
 * Canvas labels (`design-source/doctor-feed.dc.html`, «d-feed · школы и
 * курсы») and the block's own states (018-design §3). The course words are
 * 023's own (`SCHOOL_UI_COPY`), so a course reads the same on the feed and on
 * its school screen.
 */
const COPY = {
  kicker: "Путь в новую специальность",
  heading: "Школы и курсы",
  schoolKicker: SCHOOL_UI_COPY.eyebrow,
  schoolLessons: (n: number) => `${SCHOOL_UI_COPY.lessonsWord(n)} в программе`,
  openSchool: "Открыть школу →",
  preparingMetric: "—",
  preparingLabel: "готовится",
  preparingBadge: "Готовится",
  preparingTitle: "Школы по вашей специальности готовятся",
  empty: "По вашей специальности пока нет школ",
  toAdjacent: "Смежные области ↓",
  loading: "Школы и курсы загружаются",
  errorTitle: "Не удалось загрузить школы и курсы",
  errorBody: "Сервер не ответил. Проверьте соединение и попробуйте снова.",
} as const;

/** The anchor of the adjacent-areas heading (`specialty-feed-adjacent-block.tsx`). */
const ADJACENT_ANCHOR = "#specialty-feed-adjacent-heading";

export type SchoolsRead = FeedSchoolsRead;

/** The host's block retry: re-runs this block's read alone and answers its body. */
export type SchoolsBlockRetryAction = (
  specialtyCode: string,
) => Promise<ReactNode>;

/**
 * 018 EARS-5 (#1500) — «Школы и курсы», the block right after the nearest
 * events (F-018-1 = Б). Its read is `GET /v1/storefront/feed/{code}/schools`:
 * the open schools of the specialty's own directions, each followed by its
 * published courses, and the schools in preparation. Every card is the
 * design-system doctor content card (`FeedCard`, variant Б, LD-2).
 *
 * Not built from the canvas, on purpose: the series wording of the course
 * card (023 D13 — a course is counted in lessons), its «записались» counter
 * (the read carries no such number), the guest gate and the progress bar
 * (the read carries no gate marker and no percent), and the canvas sentence
 * of the preparing state («Первой откроется … события … ниже»: no read orders
 * the openings, and the events stand above under F-018-1 = Б) — the preparing
 * state names the schools from the read instead. No interest control (LD-4).
 *
 * The heading renders at once; the cards stream in behind the block's own
 * skeleton, and a failed read is the block's own error with «Повторить»,
 * which re-runs this read alone (LD-7).
 */
export function SpecialtyFeedSchoolsBlock({
  specialtyCode,
  retry,
}: {
  specialtyCode: string;
  retry: SchoolsBlockRetryAction;
}) {
  return (
    <SpecialtyFeedSchoolsFrame>
      <Suspense fallback={<SpecialtyFeedSchoolsSkeleton />}>
        <SpecialtyFeedSchoolsRead retry={retry} specialtyCode={specialtyCode} />
      </Suspense>
    </SpecialtyFeedSchoolsFrame>
  );
}

async function SpecialtyFeedSchoolsRead({
  specialtyCode,
  retry,
}: {
  specialtyCode: string;
  retry: SchoolsBlockRetryAction;
}) {
  const read = await fetchSpecialtyFeedSchools(specialtyCode, await headers());
  return (
    <SpecialtyFeedSchoolsList
      read={read}
      retry={retry}
      specialtyCode={specialtyCode}
    />
  );
}

/** The block's section, eyebrow and heading around its body. */
export function SpecialtyFeedSchoolsFrame({ children }: { children: ReactNode }) {
  return (
    <section
      aria-labelledby="specialty-feed-schools-heading"
      className="mt-12 px-4 layout:mt-20 layout:px-12"
      data-feed-kind="schools"
      data-screen-label="d-feed · школы и курсы"
      data-testid="specialty-feed-schools"
    >
      <div className="mx-auto w-full max-w-content">
        <div className="mb-5 layout:mb-8">
          <p className="mb-2.5 text-xs font-extrabold uppercase tracking-widest text-primary-action">
            {COPY.kicker}
          </p>
          <h2
            id="specialty-feed-schools-heading"
            className="text-2xl font-extrabold leading-none tracking-tight text-foreground layout:text-4xl"
          >
            {COPY.heading}
          </h2>
        </div>
        {children}
      </div>
    </section>
  );
}

/** The block's body from its read — what its «Повторить» re-renders. */
export function SpecialtyFeedSchoolsList({
  specialtyCode,
  read,
  retry,
}: {
  specialtyCode: string;
  read: SchoolsRead;
  retry: SchoolsBlockRetryAction;
}) {
  if (!read.ok) {
    return (
      <BlockRetry retry={retry.bind(null, specialtyCode)}>
        <BlockError
          title={COPY.errorTitle}
          description={COPY.errorBody}
          testId="specialty-feed-schools-error"
        />
      </BlockRetry>
    );
  }
  const { items, preparing } = read.value;
  if (items.length === 0 && preparing.length === 0) {
    return (
      <div
        className="flex flex-col items-start gap-3"
        data-testid="specialty-feed-schools-empty"
      >
        <p className="text-sm leading-relaxed text-muted-foreground">
          {COPY.empty}
        </p>
        <Link asChild variant="inline" weight="strong" size="sm">
          <a href={ADJACENT_ANCHOR}>{COPY.toAdjacent}</a>
        </Link>
      </div>
    );
  }
  if (items.length === 0) return <PreparingOnly preparing={preparing} />;
  return (
    <ul
      className="m-0 flex list-none flex-col gap-4.5 p-0 layout:gap-7"
      data-testid="specialty-feed-schools-items"
    >
      {schoolsCards(read.value).map((card) => (
        <li data-testid="specialty-feed-schools-item" key={card.href}>
          <FeedCard card={card} />
        </li>
      ))}
    </ul>
  );
}

/**
 * Canvas `stPartial`: no school is open yet, the block stays — the dashed
 * frame, the «Готовится» badge and the statement, then the schools in
 * preparation with their own expected-date note (023 `soon_note`).
 */
function PreparingOnly({ preparing }: { preparing: readonly FeedSchoolRef[] }) {
  return (
    <div
      className="border-2 border-dashed border-faint p-6 layout:p-9"
      data-testid="specialty-feed-schools-preparing"
    >
      <Badge className="mb-3" variant="label">
        {COPY.preparingBadge}
      </Badge>
      <p className="mb-2 text-lg font-extrabold tracking-tight text-foreground">
        {COPY.preparingTitle}
      </p>
      <ul className="m-0 flex max-w-prose list-none flex-col gap-1 p-0 text-sm leading-relaxed text-muted-foreground">
        {preparing.map((school) => (
          <li key={school.slug}>
            <span className="font-bold text-foreground">{school.title}</span>
            {school.soonNote ? ` — ${school.soonNote}` : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The block's placeholder while its read is in flight (canvas `stLoading`). */
export function SpecialtyFeedSchoolsSkeleton() {
  return (
    <div
      aria-busy="true"
      className="flex flex-col gap-4.5 layout:gap-7"
      data-testid="specialty-feed-schools-loading"
    >
      <span className="sr-only">{COPY.loading}</span>
      {[0, 1, 2].map((row) => (
        <div
          aria-hidden="true"
          className="flex gap-5 border-2 border-hairline bg-card px-7 py-6"
          key={row}
        >
          <SkeletonSlot className="h-19 w-30 flex-none" />
          <div className="flex flex-1 flex-col justify-center gap-3">
            <SkeletonSlot className="h-3 w-3/10" />
            <SkeletonSlot className="h-3.5 w-3/4" />
            <SkeletonSlot className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A skeleton bar of a given geometry: the box sizes it, the DS `Skeleton`
 * fills it (the primitive keeps its look; ADR-0013 §6, as `SkeletonSlot` of
 * `@ds/events-storefront`).
 */
function SkeletonSlot({ className }: { className: string }) {
  return (
    <div className={className}>
      <Skeleton className="h-full w-full" />
    </div>
  );
}

/** The read's items, then its schools in preparation, as content cards. */
export function schoolsCards(read: FeedSchools): FeedContentCardData[] {
  return [
    ...read.items.map((item) =>
      item.kind === "school" ? schoolCard(item) : courseCard(item),
    ),
    ...read.preparing.map(preparingCard),
  ];
}

function schoolCard(school: FeedSchoolItem): FeedContentCardData {
  return {
    kind: "content",
    href: school.href,
    kicker: COPY.schoolKicker,
    scope: null,
    title: school.title,
    description: school.description || null,
    metric: {
      value: String(school.lessonCount),
      label: COPY.schoolLessons(school.lessonCount),
    },
    facts: [],
    state: null,
    partner: null,
    cta: COPY.openSchool,
  };
}

/** 023 EARS-5 / EARS-22 — the course as 023's own card reads it, counted in lessons. */
function courseCard(course: FeedCourseItem): FeedContentCardData {
  const state =
    course.state === "done" || course.state === "started" ? course.state : null;
  return {
    kind: "content",
    href: course.href,
    kicker: SCHOOL_UI_COPY.courseKicker,
    scope: course.school.title,
    title: course.title,
    description: course.description || null,
    metric: {
      value: String(course.lessonCount),
      label: SCHOOL_UI_COPY.lessonsWord(course.lessonCount),
    },
    facts:
      course.academicHours > 0 ? [academicHoursText(course.academicHours)] : [],
    state,
    partner: course.partner,
    cta:
      state === "done"
        ? SCHOOL_UI_COPY.cta.done
        : state === "started"
          ? SCHOOL_UI_COPY.cta.started(null)
          : SCHOOL_UI_COPY.cta.open,
  };
}

/** LD-4 — a school in preparation: the «скоро» card, which leads nowhere. */
function preparingCard(school: FeedSchoolRef): FeedContentCardData {
  return {
    kind: "content",
    href: school.href,
    kicker: COPY.schoolKicker,
    scope: null,
    title: school.title,
    description: school.soonNote,
    metric: { value: COPY.preparingMetric, label: COPY.preparingLabel },
    facts: [],
    state: "soon",
    partner: null,
    cta: "",
  };
}
