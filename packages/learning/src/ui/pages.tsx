import { cache, type ReactNode } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { EventsStorefrontHostConfig } from "@ds/events-storefront/host-config";
import type { EventsBlockRetryAction } from "@ds/events-storefront/retry";
import {
  EVENT_PAGE_READ_TIMEOUT_MS,
  fetchMyEvents,
} from "@ds/events-storefront/server";
import {
  type LearningCoursePath,
  forwardedHeaders,
  forwardedSessionFrom,
} from "@ds/schemas";

import {
  LearningClientError,
  createLearningClient,
  pointsPlateBalances,
  type LearningClient,
} from "../client/index";
import { CoursePath } from "./course-path";
import type { LearningHostConfig } from "./host-config";
import { SchoolEvents } from "./school-events";
import { readSchoolReviews } from "./school-reviews-read";
import { isGraduate, SchoolScreen } from "./school-screen";
import { StepScreen } from "./step-screen";
import { TestOutScreen } from "./test-out-screen";
import { readTestOut } from "./test-out-view";

// 024 EARS-14 / EARS-15 — the server mounts of the course path and the step
// screen: the reads ride the doctor's forwarded session (ADR-0001 §6), an
// unknown course, lesson or step is the storefront's not-found page.

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

async function serverClient(options: { timeoutMs?: number } = {}) {
  const session = forwardedSessionFrom(await headers());
  const { timeoutMs } = options;
  return createLearningClient({
    baseUrl: API_BASE,
    headers: forwardedHeaders(session),
    ...(timeoutMs === undefined
      ? {}
      : {
          fetch: (input, init) =>
            fetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) }),
        }),
  });
}

const isNotFound = (e: unknown) =>
  e instanceof LearningClientError && e.status === 404;

/**
 * EARS-14 — the 025 balances for the plate: null for a guest (dashes),
 * undefined when the read fails (no plate rather than a made-up number).
 */
async function plateBalances(client: LearningClient, signedIn: boolean) {
  if (!signedIn) return null;
  return client
    .myPoints()
    .then(pointsPlateBalances)
    .catch(() => undefined);
}

/**
 * EARS-59, EARS-60 — the doctor's registered events from the events feed's own
 * «Мои события» read, made only when there is an event to mark. A failed read
 * marks none: the path and the lesson stand without it.
 */
async function registeredEvents(
  config: LearningHostConfig,
  signedIn: boolean,
  hasEvents: boolean,
): Promise<string[]> {
  if (!signedIn || !hasEvents) return [];
  return fetchMyEvents(
    config.myEventsPath,
    forwardedSessionFrom(await headers()),
  )
    .then((r) => (r.authenticated ? r.events.data.map((e) => e.slug) : []))
    .catch(() => []);
}

/**
 * One school read per request: {@link SchoolPageGate} and {@link SchoolPage}
 * share it. It has the event page's time limit, because the response does not
 * start before it answers.
 */
const readSchool = cache(async (schoolSlug: string) => {
  const client = await serverClient({ timeoutMs: EVENT_PAGE_READ_TIMEOUT_MS });
  return client.school(schoolSlug);
});

/**
 * 023 EARS-4 (#4550) — answers HTTP 404 for an unknown or unpublished school.
 * It is mounted from the school route's `layout.tsx`, because the segment's
 * `loading.tsx` wraps the page alone: a `notFound()` of the page runs after the
 * skeleton has gone out with a `200`. Any other failed read is left to the page.
 */
export async function SchoolPageGate({
  params,
  children,
}: {
  params: Promise<{ schoolSlug: string }>;
  children: ReactNode;
}) {
  const { schoolSlug } = await params;
  const unknown = await readSchool(schoolSlug).then(() => false, isNotFound);
  if (unknown) notFound();
  return children;
}

/** 023 EARS-4 — the school screen; an unknown or unpublished school is the storefront's not-found page. */
export async function SchoolPage({
  config,
  events,
  retryEvents,
  params,
}: {
  config: LearningHostConfig;
  /** EARS-15 — the host's events page, whose feed block the school's events are. */
  events: EventsStorefrontHostConfig;
  /** … and its block retry, a server action of the host. */
  retryEvents: EventsBlockRetryAction;
  params: Promise<{ schoolSlug: string }>;
}) {
  const { schoolSlug } = await params;
  const client = await serverClient();
  let read;
  try {
    read = await readSchool(schoolSlug);
  } catch (e) {
    if (isNotFound(e)) notFound();
    throw e;
  }
  // EARS-20 — a failed reviews read is the section's own alert, not the page's.
  const reviews =
    read.school.status === "open"
      ? await readSchoolReviews(client, read.school, isGraduate(read)).catch(
          () => null,
        )
      : null;
  return (
    <SchoolScreen
      config={config}
      read={read}
      reviews={reviews}
      events={
        <SchoolEvents
          config={events}
          retry={retryEvents}
          clubEventIds={read.clubEventIds}
        />
      }
    />
  );
}

export async function CoursePathPage({
  config,
  params,
  searchParams,
}: {
  config: LearningHostConfig;
  params: Promise<{ courseSlug: string }>;
  /** `testOut` — EARS-20, the lesson the doctor comes back from (`testedOutPathHref`). */
  searchParams?: Promise<{ testOut?: string | string[] }>;
}) {
  const { courseSlug } = await params;
  const testOut = (await searchParams)?.testOut;
  const client = await serverClient();
  let path: LearningCoursePath | null = null;
  try {
    path = await client.coursePath(courseSlug);
  } catch (e) {
    if (isNotFound(e)) notFound();
  }
  const [points, registeredSlugs] = path
    ? await Promise.all([
        plateBalances(client, path.signedIn),
        registeredEvents(
          config,
          path.signedIn,
          path.modules.some((m) => m.lessons.some((l) => l.events.length > 0)),
        ),
      ])
    : [undefined, []];
  return (
    <CoursePath
      courseSlug={courseSlug}
      config={config}
      initial={path}
      registeredSlugs={registeredSlugs}
      now={Date.now()}
      {...(typeof testOut === "string" ? { testedOutLessonId: testOut } : {})}
      {...(points !== undefined ? { points } : {})}
    />
  );
}

/** EARS-20 — a lesson's test-out test; an unknown course or a lesson not on its path is not found. */
export async function TestOutPage({
  config,
  params,
}: {
  config: LearningHostConfig;
  params: Promise<{ courseSlug: string; lessonId: string }>;
}) {
  const { courseSlug, lessonId } = await params;
  const client = await serverClient();
  const view = await readTestOut(client, courseSlug, lessonId).catch(
    () => null,
  );
  if (view === "not-found") notFound();
  const points = view ? await plateBalances(client, view.signedIn) : undefined;
  return (
    <TestOutScreen
      courseSlug={courseSlug}
      config={config}
      lessonId={lessonId}
      initial={view}
      now={Date.now()}
      {...(points !== undefined ? { points } : {})}
    />
  );
}

export async function StepPage({
  config,
  params,
}: {
  config: LearningHostConfig;
  params: Promise<{ courseSlug: string; stepId: string }>;
}) {
  const { courseSlug, stepId } = await params;
  const client = await serverClient();
  let path: LearningCoursePath;
  try {
    path = await client.coursePath(courseSlug);
  } catch (e) {
    if (isNotFound(e)) notFound();
    throw e;
  }
  const lessonId = path.modules
    .flatMap((m) => m.lessons)
    .find((l) => l.steps.some((s) => s.id === stepId))?.id;
  if (!lessonId) notFound();
  const lesson = await client.lesson(lessonId);
  const node = lesson.steps.find((s) => s.id === stepId);
  const step =
    lesson.signedIn && node && node.state.status !== "locked"
      ? await client.step(stepId)
      : null;
  const [points, registeredSlugs] = await Promise.all([
    plateBalances(client, lesson.signedIn),
    registeredEvents(config, lesson.signedIn, lesson.events.length > 0),
  ]);
  return (
    <StepScreen
      courseSlug={courseSlug}
      config={config}
      lesson={lesson}
      stepId={stepId}
      step={step}
      registeredSlugs={registeredSlugs}
      {...(points !== undefined ? { points } : {})}
    />
  );
}
