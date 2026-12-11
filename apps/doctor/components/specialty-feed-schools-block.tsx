import { Suspense, type ReactNode } from "react";
import { headers } from "next/headers";
import type { FeedSchoolItem, FeedSchoolRef, FeedSchools } from "@ds/schemas";
import { Badge } from "@ds/design-system/badge";
import { Button } from "@ds/design-system/button";
import { FeedCard, type FeedContentCardData } from "@ds/design-system/blocks";
import { Skeleton } from "@ds/design-system/skeleton";
import { BlockError, BlockRetry } from "@ds/events-storefront/block";
import { SCHOOL_UI_COPY, courseCard } from "@ds/learning/ui";

import { DOCTOR_EVENTS_STOREFRONT } from "@/lib/events-storefront.host-config";
import {
  fetchSpecialtyFeedSchools,
  type FeedSchoolsRead,
} from "@/lib/specialty-feed";

/**
 * Canvas labels (`design-source/doctor-feed.dc.html`, «d-feed · школы и
 * курсы») and the block's own states (018-design §3). A course card is 023's
 * own (`courseCard` of `@ds/learning/ui`, the one mapping the school screen
 * mounts too), so a course reads the same on the feed and on its school
 * screen.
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
  toGeneralEvents: "Общие события платформы →",
  loading: "Школы и курсы загружаются",
  errorTitle: "Не удалось загрузить школы и курсы",
  errorBody: "Сервер не ответил. Проверьте соединение и попробуйте снова.",
} as const;

/** The anchor of the adjacent-areas heading (`specialty-feed-adjacent-block.tsx`). */
const ADJACENT_ANCHOR = "#specialty-feed-adjacent-heading";

/**
 * The platform's general events — 019's listing under its «Все
 * специальности» scope (`specialty=all`, 019 LD-9); the bare listing would
 * apply the doctor's own «Моя и смежные» default.
 */
const GENERAL_EVENTS_HREF = `${DOCTOR_EVENTS_STOREFRONT.routes.listing}?specialty=all`;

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
 * (the read carries no such number), the guest gate (023 EARS-8: a guest
 * reads a school, its courses and their paths in full; the gate stands where
 * a lesson starts — #1506), the progress bar (#1507), the partner mark on the
 * school (023 EARS-22: the mark belongs to the partner course), and the canvas sentence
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
export function SpecialtyFeedSchoolsFrame({
  children,
}: {
  children: ReactNode;
}) {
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
  if (items.length === 0 && preparing.length === 0) return <NoSchools />;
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

/**
 * Canvas `stEmptySpec`: no school reaches the specialty — the centred dashed
 * frame, the statement, then the way on: the adjacent areas further down this
 * page and the platform's general events (019). The canvas sentence between
 * them («там уже есть 12 уроков …») counts lessons no read carries, so it is
 * not drawn.
 */
function NoSchools() {
  return (
    <div
      className="border-2 border-dashed border-faint p-7 text-center layout:p-12"
      data-testid="specialty-feed-schools-empty"
    >
      <p className="m-0 text-lg font-extrabold tracking-tight text-foreground layout:text-xl">
        {COPY.empty}
      </p>
      <div className="mt-5.5 flex flex-wrap justify-center gap-3.5">
        <Button asChild>
          <a href={ADJACENT_ANCHOR}>{COPY.toAdjacent}</a>
        </Button>
        <Button asChild variant="outline">
          <a href={GENERAL_EVENTS_HREF}>{COPY.toGeneralEvents}</a>
        </Button>
      </div>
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

/**
 * The block's card count: the canvas draws three (`d-feed · школы и курсы`).
 * A specialty's read can answer dozens of items; the feed shows a selection,
 * and each school card leads on to its school screen (023 EARS-4).
 */
export const SCHOOLS_BLOCK_CARDS = 3;

/**
 * The read's items, then its schools in preparation, as content cards — the
 * first {@link SCHOOLS_BLOCK_CARDS} of them in read order, so a school in
 * preparation shows only when it fits. The block's first school is the canvas
 * `featured` card (its `large` size).
 */
export function schoolsCards(read: FeedSchools): FeedContentCardData[] {
  return [
    ...read.items.map((item, index) =>
      item.kind === "school"
        ? schoolCard(item, index === 0)
        : courseCard(item, { href: item.href, schoolTitle: item.school.title }),
    ),
    ...read.preparing.map(preparingCard),
  ].slice(0, SCHOOLS_BLOCK_CARDS);
}

function schoolCard(
  school: FeedSchoolItem,
  featured: boolean,
): FeedContentCardData {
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
    featured,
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
