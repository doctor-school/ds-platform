import type {
  DoctorEventCard,
  LearningCoursePath,
  LearningLessonEvent,
  LearningLessonRead,
  LearningStepRead,
} from "@ds/schemas";
import { vi } from "vitest";

import type { LearningHostConfig } from "../host-config";

// Shared fixtures for the `./ui` component tests (024 EARS-14…18): one course,
// one module, three lessons — done · «Вы здесь» · locked behind the previous.

export const CONFIG: LearningHostConfig = {
  routes: { courses: "/courses", schools: "/schools", register: "/register", signIn: "/login", eventPage: "/events", expertPage: "/experts" },
  myEventsPath: "/v1/storefront/doctor/me/events",
};

export const ID = {
  course: "00000000-0000-4000-8000-000000000001",
  module: "00000000-0000-4000-8000-000000000002",
  l1: "00000000-0000-4000-8000-000000000011",
  l2: "00000000-0000-4000-8000-000000000012",
  l3: "00000000-0000-4000-8000-000000000013",
  s1: "00000000-0000-4000-8000-000000000101",
  s2: "00000000-0000-4000-8000-000000000102",
  s3: "00000000-0000-4000-8000-000000000103",
  s4: "00000000-0000-4000-8000-000000000104",
  test: "00000000-0000-4000-8000-000000000201",
  attempt: "00000000-0000-4000-8000-000000000301",
  q1: "00000000-0000-4000-8000-000000000401",
  o1: "00000000-0000-4000-8000-000000000501",
  o2: "00000000-0000-4000-8000-000000000502",
} as const;

export function coursePath(over: Partial<LearningCoursePath> = {}): LearningCoursePath {
  return {
    course: {
      id: ID.course,
      slug: "kardio",
      title: "Кардиология для практика",
      state: { status: "current" },
      description: "Курс для практикующего врача.",
      academicHours: 12,
      lessonCount: 2,
      document: { kind: "certificate", prerequisites: "" },
      partner: null,
      rulesSummary:
        "Следующий урок открывается, когда пройден предыдущий. Курс засчитывается, когда пройдены все уроки. Сертификат выдаётся за весь курс.",
    },
    direction: { slug: "cardio", title: "Кардиология" },
    school: { slug: "school-a", title: "Школа сердца" },
    author: {
      slug: "ivanova",
      name: "Анна Иванова",
      role: "Кардиолог",
      credentials: "д. м. н.",
      affiliation: "НМИЦ",
      photoUrl: null,
    },
    signedIn: true,
    modules: [
      {
        id: ID.module,
        title: "Основы",
        position: 1,
        state: { status: "current" },
        club: null,
        lessons: [
          {
            id: ID.l1,
            number: 1,
            title: "Анамнез",
            durationMin: 12,
            stepCount: 1,
            state: { status: "done" },
            steps: [{ id: ID.s1, type: "video", title: "Сбор анамнеза", durationMin: 12, test: null, file: null, state: { status: "done" }, repeatAllowed: true }],
            events: [],
          },
          {
            id: ID.l2,
            number: 2,
            title: "ЭКГ",
            durationMin: 20,
            stepCount: 2,
            state: { status: "current" },
            steps: [
              { id: ID.s2, type: "video", title: "Чтение ЭКГ", durationMin: 15, test: null, file: null, state: { status: "current" }, repeatAllowed: true },
              { id: ID.s3, type: "download", title: "Памятка по ЭКГ", durationMin: 5, test: null, file: { format: "PDF", sizeBytes: 1_258_291 }, state: { status: "open" }, repeatAllowed: true },
            ],
            events: [],
          },
          {
            id: ID.l3,
            number: 3,
            title: "Итог модуля",
            durationMin: 10,
            stepCount: 1,
            state: { status: "locked", reason: { kind: "previous" } },
            steps: [
              {
                id: ID.s4,
                type: "test",
                title: "Итоговый тест",
                durationMin: 10, test: { kind: "exit", questionCount: 10, threshold: 80, counts: true }, file: null,
                state: { status: "locked", reason: { kind: "previous" } }, repeatAllowed: true,
              },
            ],
            events: [],
          },
        ],
      },
    ],
    document: { state: { status: "locked", reason: { kind: "previous" } } },
    current: { stepId: ID.s2, lessonId: ID.l2 },
    ...over,
  };
}

/** The kicker facts of a step node by its type (EARS-13). */
const KICKER_FACTS = {
  video: { test: null, file: null },
  download: { test: null, file: { format: "PDF", sizeBytes: 1_258_291 } },
  test: { test: { kind: "exit", questionCount: 10, threshold: 80, counts: true }, file: null },
} as const;

export function lessonRead(over: Partial<LearningLessonRead> = {}): LearningLessonRead {
  return {
    course: { id: ID.course, slug: "kardio", title: "Кардиология для практика" },
    lesson: {
      id: ID.l2,
      number: 2,
      title: "ЭКГ",
      description: "Как читать ЭКГ на приёме.",
      teaser: "",
      durationMin: 20,
      stepCount: over.steps?.length ?? 2,
      state: { status: "current" },
      completionSentence: "Урок пройден, когда пройдены все шаги.",
      firstStepId: ID.s2,
    },
    signedIn: true,
    steps: [
      { id: ID.s2, type: "video", title: "Чтение ЭКГ", durationMin: 15, test: null, file: null, state: { status: "current" }, repeatAllowed: true, completionSentence: "Досмотрите видео до конца." },
      { id: ID.s3, type: "download", title: "Памятка по ЭКГ", durationMin: 5, test: null, file: { format: "PDF", sizeBytes: 1_258_291 }, state: { status: "open" }, repeatAllowed: true, completionSentence: "Откройте материал." },
    ],
    events: [],
    ...over,
  };
}

export function videoStep(over: Partial<LearningStepRead> = {}): LearningStepRead {
  return {
    courseSlug: "kardio",
    lessonId: ID.l2,
    reader: "reader-a",
    step: { id: ID.s2, type: "video", title: "Чтение ЭКГ", durationMin: 15, test: null, file: null, state: { status: "current" }, repeatAllowed: true, completionSentence: "Досмотрите видео до конца." },
    lessonCompletionSentence: "Урок пройден, когда пройдены все шаги.",
    body: { type: "video", provider: "rutube", embedRef: "0123456789abcdef0123456789abcdef", durationSec: 120, watchedPercent: 0, positionSec: 0, drmAuthToken: null },
    partner: null,
    lessonRating: null,
    nextStepId: ID.s3,
    ...over,
  };
}

/** EARS-10 — the server's answer to a fact read for another person. */
export const readerChanged = () =>
  new Response(JSON.stringify({ errorCode: "LEARNING_READER_CHANGED" }), { status: 409 });

/** EARS-10 — the server's answer to a fact after a sign-out. */
export const signedOut = () => new Response("{}", { status: 401 });

/** The two refusals with the sentence the screen says about each. */
export const REFUSALS = [
  ["another person", readerChanged, "В этом браузере вошли под другим профилем. Обновите страницу, чтобы продолжить."],
  ["a sign-out", signedOut, "Сеанс завершён. Обновите страницу, чтобы войти и продолжить."],
] as const;

/** A fetch stub answering by `METHOD path`; every call is recorded. */
export function stubFetch(routes: Record<string, unknown | (() => unknown)>) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    if (!(key in routes)) return new Response("{}", { status: 404 });
    const v = routes[key];
    const body = typeof v === "function" ? (v as () => unknown)() : v;
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** The posted JSON bodies of the calls to `METHOD path`. */
export function bodiesOf(fn: ReturnType<typeof stubFetch>, key: string): unknown[] {
  return fn.mock.calls
    .filter(([url, init]) => `${init?.method ?? "GET"} ${url}` === key)
    .map(([, init]) => JSON.parse(String(init?.body ?? "null")));
}

/** jsdom has no matchMedia; `narrow` sets the canvas's narrow-axis query. */
export function stubMatchMedia(narrow: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: narrow,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
  );
}

/**
 * A course of `modules` modules × `lessonsPer` lessons (video → download →
 * test), lessons before `hereLesson` done, its first step «Вы здесь», the rest
 * locked behind the previous — the volume the canvas is built for (3 / 6 / 26).
 */
export function multiModulePath(modules: number, lessonsPer: number, hereLesson: number): LearningCoursePath {
  const uuid = (n: number) => `00000000-0000-4000-9000-${n.toString(16).padStart(12, "0")}`;
  let lessonNo = 0;
  let hereStep = "";
  let hereLessonId = "";
  const mods: LearningCoursePath["modules"] = [];
  for (let m = 1; m <= modules; m++) {
    const lessons: LearningCoursePath["modules"][number]["lessons"] = [];
    for (let k = 1; k <= lessonsPer; k++) {
      lessonNo += 1;
      const n = lessonNo;
      const done = n < hereLesson;
      const here = n === hereLesson;
      const locked = { status: "locked", reason: { kind: "previous" } } as const;
      const lessonId = uuid(1_000 + n);
      const steps = (["video", "download", "test"] as const).map((type, si) => {
        const id = uuid(10_000 + n * 10 + si);
        if (here && si === 0) hereStep = id;
        const state = done
          ? ({ status: "done" } as const)
          : here && si === 0
            ? ({ status: "current" } as const)
            : locked;
        return { id, type, title: `${type === "video" ? "Микролекция" : type === "download" ? "Памятка" : "Тест"} урока ${n}`, durationMin: 5, ...KICKER_FACTS[type], repeatAllowed: true, state };
      });
      if (here) hereLessonId = lessonId;
      lessons.push({
        id: lessonId,
        number: n,
        title: `Урок о клиническом случае ${n}`,
        durationMin: 15,
        stepCount: 3,
        state: done ? { status: "done" } : here ? { status: "current" } : locked,
        steps,
        events: [],
      });
    }
    mods.push({
      id: uuid(100 + m),
      title: `Раздел ${m}`,
      position: m,
      state: { status: "current" },
      club: { state: { status: "locked", reason: { kind: "previous" } } },
      lessons,
    });
  }
  return coursePath({
    modules: mods,
    current: hereStep ? { stepId: hereStep, lessonId: hereLessonId } : null,
  });
}

/** EARS-58 — an event of a lesson as the read carries it: an offline seminar on 13 September, 10:00 МСК. */
export function lessonEvent(over: Partial<DoctorEventCard> = {}): LearningLessonEvent {
  const slug = over.slug ?? "knee-seminar";
  return {
    id: `70000000-0000-4000-8000-${[...slug].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1e12, 7).toString().padStart(12, "0")}`,
    participation: "optional",
    card: {
      id: `event-${slug}`,
      slug,
      href: `/events/${slug}`,
      startsAt: "2025-09-13T07:00:00.000Z",
      endsAt: "2025-09-13T12:00:00.000Z",
      format: "offline",
      venueTimeZone: null,
      kind: { id: "kind-seminar", slug: "seminar", title: "Семинар" },
      title: "Осмотр коленного сустава",
      speaker: "",
      source: "Школа ортобиологии",
      nmo: false,
      pulCost: 0,
      signUpCount: 24,
      state: "normal",
      ...over,
    },
  };
}
