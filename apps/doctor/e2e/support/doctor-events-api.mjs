import { createServer } from "node:http";

import { liveRoomAnswer } from "../../../../packages/e2e/doubles/live-room.mjs";
import { publicExpertAnswer } from "../../../../packages/e2e/doubles/public-expert.mjs";

/**
 * 019 EARS-3 (#1518) — the upstream stand-in for the `/events` route tier
 * (wave-2 entry gate §2.4: the one feed view of both storefronts).
 *
 * The route reads `GET /v1/storefront/doctor/events` on the SERVER, so the only
 * way to drive the day grouping and the «Показать ещё» horizon walk in a browser
 * is to answer that read. This server answers it with a FIXED, deterministic
 * payload: the assertions are about the route's projection of the contract (day
 * groups rendered as groups, «Показать ещё N (осталось M)» widening the extent
 * in the URL), never about the api's targeting arithmetic — that
 * half is owned by `apps/api/test/storefront/doctor-events-feed.e2e-spec.ts`
 * against the real database.
 *
 * The horizon walk is modelled the way the real service behaves (019 LD-2,
 * `event-horizon.ts`): «Будущие» pages by an exact COUNT of events — a read
 * with no explicit `to` holds the `count` nearest matching events (by default
 * the step of 10, all of them when 11 or fewer match) and its `to` is the day
 * after the last one; `nextCount` is the events on screen plus the next step
 * (10, or all that remain when 11 or fewer do); a read that already carries
 * every fixture event gets `nextCount: null`, because there is nothing left to
 * walk to (#1803).
 */
const port = Number(process.env.DOCTOR_EVENTS_FAKE_API_PORT ?? 3214);

const DEFAULT_FROM = "2026-09-01";
/** `DOCTOR_EVENTS_FEED_STEP_EVENTS` (packages/schemas) — the «Будущие» step. */
const UPCOMING_STEP_EVENTS = 10;

const card = (id, startsAt, overrides = {}) => ({
  id,
  // The card is one link to its event page (gate row 40), built from the slug.
  slug: id,
  href: `/events/${id}`,
  startsAt,
  endsAt: null,
  format: "online",
  // 007 EARS-26 — the zone of the event's city; null without a city.
  venueTimeZone: null,
  // `kind` is the event's 012 dictionary entry; its slug is the `?kind=`
  // vocabulary and its title the card's kicker (019 EARS-17).
  kind: {
    id: "6f0f6a1c-0e5a-4d6a-9f2b-6a1c0e5a4d6a",
    slug: "vebinar",
    title: "Вебинар",
  },
  title: `Событие ${id}`,
  speaker: "Иванов И. И.",
  source: "Doctor.School",
  nmo: false,
  pulCost: 0,
  signUpCount: 12,
  state: "normal",
  ...overrides,
});

const BASE_DAYS = [
  {
    day: "2026-09-02",
    label: "2 сентября 2026, среда",
    items: [
      card("evt-1", "2026-09-02T09:00:00.000Z"),
      card("evt-2", "2026-09-02T12:30:00.000Z"),
    ],
  },
  {
    day: "2026-09-04",
    label: "4 сентября 2026, пятница",
    // The one НМО-accredited card: 019 EARS-14 proves НМО renders as this
    // card's badge and nowhere as a heading (`events-purity.spec.ts`).
    items: [card("evt-3", "2026-09-04T15:00:00.000Z", { nmo: true })],
  },
];

/**
 * The day beyond the default extent (row 57). It holds four events, so its
 * month-grid cell overflows into «+1 ещё» — the day link the month view writes
 * (row 53). The three extra ones are hybrid разборы — a format and a kind no
 * spec narrows to — so every count and every empty-by-facet render the specs
 * take under `format` / `kind` stays as it was.
 */
const RAZBOR = {
  id: "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  slug: "razbor",
  title: "Разбор",
};
const WIDENED_DAY = {
  day: "2026-09-20",
  label: "20 сентября 2026, воскресенье",
  items: [
    card("evt-4", "2026-09-20T10:00:00.000Z"),
    ...["evt-5", "evt-6", "evt-7"].map((id, i) =>
      card(id, `2026-09-20T1${2 + i}:00:00.000Z`, {
        format: "hybrid",
        kind: RAZBOR,
      }),
    ),
  ],
};

/**
 * Seven more разборы on 2026-09-10 bring the events before WIDENED_DAY to ten —
 * exactly one «Будущие» step (019 LD-2, `DOCTOR_EVENTS_FEED_STEP_EVENTS` = 10):
 * the default screen holds 09-02, 09-04 and 09-10, and «Показать ещё» adds the
 * four of 09-20, the remainder. Hybrid разборы, like the three of 09-20, so the
 * `format=online` / `kind=vebinar` reads keep their own sets.
 */
const STEP_FILL_DAY = {
  day: "2026-09-10",
  label: "10 сентября 2026, четверг",
  items: Array.from({ length: 7 }, (_unused, index) =>
    card(`evt-${index + 8}`, `2026-09-10T0${index + 1}:00:00.000Z`, {
      format: "hybrid",
      kind: RAZBOR,
    }),
  ),
};

/** Every day this fixture knows; a read serves the `[from, to)` slice of it. */
const ALL_DAYS = [...BASE_DAYS, STEP_FILL_DAY, WIDENED_DAY];

/**
 * «Прошедшие» (019 LD-13, gate rows 29–31) — ended events only, served NEWEST
 * FIRST: the real service selects the past tense by lifecycle
 * (`PAST_BROADCAST_STATES`) and orders it `starts_at DESC`
 * (`DoctorEventsRepository.findFeedRows`, proven against the database in
 * `doctor-events-feed.e2e-spec.ts`). «Прошедшие» pages by COUNT (019 LD-2,
 * «Amendment — 2026-10-12»): the default screen is the 10 most recent past
 * events before tomorrow (this fixture's today is 2026-09-01), its `from` the
 * day of the 10th, in whole days. Two of them carry the recording answers: one
 * with a published 54-minute recording («Запись · 54 мин» + «Смотреть запись»)
 * and one with nothing published — the `preparing` projection the real service
 * attaches to every ended card without a published cut («Без записи», no
 * action); eight разборы of 2026-08-10 complete the ten, and one older event
 * lies beyond them so «Показать ещё» widens `from` backward to it.
 */
const PAST_DEFAULT_TO = "2026-09-02";
/** `DOCTOR_EVENTS_FEED_STEP_EVENTS` (packages/schemas). */
const PAST_STEP_EVENTS = 10;
const PUBLISHED_RECORDING = {
  state: "montage",
  primaryKind: "edited",
  secondaryKind: "raw",
  posterUrl: null,
  expectedBy: null,
  durationSec: 54 * 60,
};
const NOTHING_PUBLISHED = {
  state: "preparing",
  primaryKind: null,
  secondaryKind: null,
  posterUrl: null,
  expectedBy: null,
  durationSec: null,
};
const PAST_DAYS = [
  {
    day: "2026-08-25",
    label: "25 августа 2026, вторник",
    items: [
      card("past-recorded", "2026-08-25T09:00:00.000Z", {
        state: "recorded",
        recording: PUBLISHED_RECORDING,
      }),
    ],
  },
  {
    day: "2026-08-20",
    label: "20 августа 2026, четверг",
    items: [
      card("past-no-cut", "2026-08-20T09:00:00.000Z", {
        state: "recorded",
        recording: NOTHING_PUBLISHED,
      }),
    ],
  },
  {
    day: "2026-08-10",
    label: "10 августа 2026, понедельник",
    items: Array.from({ length: 8 }, (_unused, index) =>
      card(`past-fill-${index + 1}`, `2026-08-10T0${index + 1}:00:00.000Z`, {
        state: "recorded",
        recording: NOTHING_PUBLISHED,
      }),
    ).reverse(),
  },
  {
    day: "2026-07-30",
    label: "30 июля 2026, четверг",
    items: [
      card("past-older", "2026-07-30T09:00:00.000Z", {
        state: "recorded",
        recording: PUBLISHED_RECORDING,
      }),
    ],
  },
];

/**
 * 019 EARS-4 (#1519) — the month the calendar pane paints. `today` is a day
 * with NO events so «сегодня» and the live marker are two independent signals
 * the spec can assert apart: 2026-09-02 is the live day, 2026-09-04,
 * 2026-09-10 and 2026-09-20 are planned-only days, every other day of September is empty (the
 * contract requires EVERY day of the month to be present).
 */
const MONTH = "2026-09";
const KINDS = [
  { slug: "vebinar", title: "Вебинар" },
  { slug: "master-klass", title: "Мастер-класс" },
  // The 2026-09-20 разборы's kind — the real `facetOptions` lists every kind
  // the reach holds.
  { slug: RAZBOR.slug, title: RAZBOR.title },
];
const SPECIALTIES = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    code: "kardiologiya",
    name: "Кардиология",
    isOther: false,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    code: "nevrologiya",
    name: "Неврология",
    isOther: false,
  },
];
const MONTH_TODAY = "2026-09-01";
const MONTH_COUNTS = {
  "2026-09-02": { count: 2, hasLive: true },
  "2026-09-04": { count: 1, hasLive: false },
  "2026-09-10": { count: 7, hasLive: false },
  // evt-4 plus the three разборы of WIDENED_DAY.
  "2026-09-20": { count: 4, hasLive: false },
};

const addDays = (day, days) => {
  const shifted = new Date(`${day}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

/**
 * Mirrors the real `stepBound` (apps/api `event-horizon.ts`) on «Прошедшие»: the `from` that takes
 * in the next `PAST_STEP_EVENTS` fixture events older than `bound` — the day
 * of the step's last (oldest) one, whole days; `null` when none lies before it.
 */
function pastStepFrom(bound) {
  const days = PAST_DAYS.filter((group) => group.day < bound)
    .flatMap((group) => group.items.map(() => group.day))
    .sort()
    .reverse();
  if (days.length === 0) return null;
  return days[Math.min(PAST_STEP_EVENTS, days.length) - 1];
}

const itemCount = (days) =>
  days.reduce((sum, group) => sum + group.items.length, 0);

/**
 * The real `eventHorizonStepSize` (apps/api `event-horizon.ts`): a «Будущие»
 * step adds exactly `UPCOMING_STEP_EVENTS`, or all that remain when they are
 * one more at most — never a one-event tail.
 */
const upcomingStepSize = (remaining) =>
  remaining <= UPCOMING_STEP_EVENTS + 1 ? remaining : UPCOMING_STEP_EVENTS;

function monthDays() {
  return Array.from({ length: 30 }, (_unused, index) => {
    const date = `${MONTH}-${String(index + 1).padStart(2, "0")}`;
    const read = MONTH_COUNTS[date] ?? { count: 0, hasLive: false };
    return { date, count: read.count, hasLive: read.hasLive };
  });
}

/**
 * 019 EARS-6 — the «Идёт сейчас» scenario this double serves.
 *
 * Liveness is a SERVER fact in production, so it is a server fact here too: the
 * route may not be able to make the block appear or vanish by waiting, only by
 * asking again. The test-only `POST /__e2e/live` flips the scenario so a spec can
 * prove the block CLEARS ITSELF on the next bounded read — the one behaviour a
 * fixed fixture could never evidence.
 *
 *   registered   — a live эфир this viewer holds a registration for (room entry)
 *   unregistered — the same эфир, guest/unregistered entry (the event page)
 *   three        — three эфиры at once, earliest first (gate row 44: two strips
 *                  and «Ещё 1 в эфире →»)
 *   withheld     — the `registered` эфир with its «Показывать зрителям число
 *                  участников» off: the server sends `presenceCount: null`
 *                  (019 EARS-30) and the strip must carry no count at all
 *   failing      — the live read answers 500 (gate row 44: the block's own
 *                  error line + retry while the feed keeps working)
 *   none         — nothing targeted is live: the body is `[]` and the block
 *                  must be ABSENT from the tree, not hidden
 *
 * The read is a LIST (`EventsLiveReadSchema`), earliest start first.
 */
let liveScenario = "none";

const LIVE_SLUG = "prp-questions";
const LIVE_STRIP = {
  eventId: "00000000-0000-4000-8000-0000000000f1",
  slug: LIVE_SLUG,
  title: "Эфир «Вопросы по PRP»",
  school: "Школа ортобиологии",
  href: `/events/${LIVE_SLUG}`,
  startsAt: `${MONTH_TODAY}T16:00:00.000Z`,
  endsAt: `${MONTH_TODAY}T17:30:00.000Z`,
  format: "online",
  venueTimeZone: null,
  presenceCount: 412,
  viewerIsRegistered: false,
};

/**
 * The entry policy is the SERVER's: a registered viewer — proven by the
 * forwarded `__Host-ds_session` cookie AND the `registered` scenario — is sent
 * to the room; everyone else gets the event page. The route never derives this,
 * which is exactly what the guest spec asserts.
 */
function liveBody(cookie) {
  if (liveScenario === "none") return [];
  if (liveScenario === "three") {
    return [1, 2, 3].map((n) => ({
      ...LIVE_STRIP,
      eventId: `00000000-0000-4000-8000-0000000000f${n}`,
      slug: `live-${n}`,
      title: `Эфир номер ${n}`,
      href: `/events/live-${n}`,
    }));
  }
  const signedIn = (cookie ?? "").includes("__Host-ds_session=");
  const registered =
    (liveScenario === "registered" || liveScenario === "withheld") && signedIn;
  const strip = registered
    ? {
        ...LIVE_STRIP,
        href: `/events/${LIVE_SLUG}/room`,
        viewerIsRegistered: true,
      }
    : LIVE_STRIP;
  return [
    liveScenario === "withheld" ? { ...strip, presenceCount: null } : strip,
  ];
}

/**
 * Gate row 48 — a test control fails the FEED read only (`POST /__e2e/feed`
 * `{ "failing": true }`), so a spec can prove the feed block states its cause
 * with a retry while the live block and «Мои события» keep rendering.
 */
let feedFailing = false;
let coursePathFailing = false;
let monthFailing = false;
/**
 * 017 EARS-9 (#1485, #4411) — the same control may also empty the reads the
 * home's nearest-events block makes: `"empty": true` empties BOTH the upcoming
 * and the past-tense read (no event either way), so a spec sees the capped
 * block state its empty render; `"upcomingEmpty": true` empties only the
 * upcoming read, so the block falls back to the latest ended events; and
 * `"pastFailing": true` fails only the past-tense read, so the fallback's
 * failure states the block's error.
 */
let feedEmpty = false;
let feedUpcomingEmpty = false;
let feedPastFailing = false;
/**
 * The cookie header the last upcoming feed read carried (`GET /__e2e/feed`):
 * the route relays the remembered `__Host-ds_specialty`, which the real
 * service targets on (proven against the real database in the api e2e spec).
 */
let lastFeedCookie = null;

/**
 * 019 EARS-11 as amended 2026-10-05 (gate row 46) — the doctor's «Мои события»
 * read `GET /v1/storefront/doctor/me/events`. No `__Host-ds_session` ⇒ 401 (a
 * guest). The session value `e2e-doctor-empty` is a doctor with no
 * registrations, `e2e-doctor-failed` (#1652) one whose read answers 500; any
 * other session holds four upcoming registrations and one live one, deliberately out of order so «nearest first» is the page's rule,
 * not the fixture's.
 */
const myEvent = (n, slug, startsAt, overrides = {}) => ({
  eventId: `00000000-0000-4000-8000-0000000000a${n}`,
  slug,
  title: `Моё событие ${slug}`,
  school: "Doctor.School",
  startsAt,
  state: "published",
  recording: null,
  participationFormat: "online",
  venueCity: null,
  venueTimeZone: null,
  roomHref: null,
  ...overrides,
});
const MY_UPCOMING = [
  myEvent(4, "evt-4", "2026-09-20T10:00:00.000Z"),
  myEvent(1, "evt-1", "2026-09-02T09:00:00.000Z"),
  myEvent(5, "mine-live", "2026-09-01T08:00:00.000Z", {
    state: "live",
    roomHref: "/events/mine-live/room",
  }),
  myEvent(3, "evt-3", "2026-09-04T15:00:00.000Z"),
  myEvent(2, "evt-2", "2026-09-02T12:30:00.000Z"),
];

function myEventsBody(cookie, tab) {
  const empty = cookie.includes("__Host-ds_session=e2e-doctor-empty");
  const upcoming = empty ? [] : MY_UPCOMING;
  return {
    tab,
    data: tab === "upcoming" ? upcoming : [],
    counts: { upcoming: upcoming.length, recordings: 0 },
  };
}

/**
 * 018 EARS-1 / EARS-4 — the specialty feed fixture: one book entry and its
 * three nearest events — a counter shown, a counter hidden by its event's
 * «Скрыть число записавшихся» option (`signUpCount: null`), and an offline
 * colleagues' meet-up that is the `offline` format of the same card, НМО-
 * accredited.
 */
const FEED_SPECIALTY = {
  id: "0b8f1c52-5d0e-4c55-9d1f-1a2b3c4d5e6f",
  code: "travmatologiya-i-ortopediya",
  name: "Травматология и ортопедия",
  isOther: false,
};
const FEED_EVENTS = [
  card("feed-shown", "2026-09-02T09:00:00.000Z", {
    title: "Разрыв ПКС: тактика",
    signUpCount: 48,
  }),
  card("feed-hidden", "2026-09-03T12:00:00.000Z", {
    title: "Остеоартроз: что нового",
    signUpCount: null,
  }),
  card("feed-meetup", "2026-09-05T15:00:00.000Z", {
    title: "Встреча травматологов",
    format: "offline",
    city: "Москва",
    venueTimeZone: "Europe/Moscow",
    seatsLeft: 12,
    nmo: true,
    signUpCount: 9,
  }),
];
let specialtyEventsFailing = false;
let specialtyAdjacentFailing = false;
let specialtySchoolsFailing = false;
let specialtySchoolsDelayMs = 0;
/** `null` | `"partner"` | `"volume"` — which composition the fixture specialty's schools read answers. */
let specialtySchoolsCase = null;
let specialtyLessonsFailing = false;
let specialtyLessonsDelayMs = 0;
/** `null` | `"started"` | `"done"` — the signed-in doctor's state of the lesson of the day. */
let specialtyLessonsCase = null;

/**
 * 018 EARS-7 — the envelope-carried «Зачем это мне» block, the same copy the
 * api serves (`apps/api/src/storefront/specialty-feed.value-copy.ts`).
 */
const FEED_VALUE_BLOCK = {
  kind: "value",
  items: [
    {
      title: "Новая специальность",
      body: "Школа ведёт в новый трек — например, ортобиологию.",
    },
    {
      title: "Международная стажировка",
      body: "Лучшие участники школ едут на клинические базы.",
    },
    {
      title: "Наставничество у эксперта",
      body: "Разбор ваших случаев с автором школы.",
    },
  ],
};

/**
 * 018 entry (#3674) — every specialty this stand-in serves a feed for: the
 * feed fixture's own entry plus the catalog book, so a choice made on the home
 * catalog lands on a real feed envelope rather than the not-found state.
 */
const FEED_BOOK = [FEED_SPECIALTY, ...SPECIALTIES];

/**
 * 018 EARS-8 — the adjacent-areas read, as the api answers it: the fixture
 * specialty reaches the two catalog entries through managed adjacency rows
 * (each linking into that entry's own feed here), and every other specialty
 * has no adjacency row, so it reads an empty list. The managed-row resolution
 * itself is proven against Postgres in
 * `apps/api/test/storefront/feed-adjacency.e2e-spec.ts`.
 */
const FEED_ADJACENT = {
  [FEED_SPECIALTY.code]: SPECIALTIES.map((specialty, index) => ({
    specialty,
    direction: {
      id: `00000000-0000-4000-8000-0000000000a${index + 1}`,
      slug: `smezhnoe-${specialty.code}`,
      title: `${specialty.name} (смежное направление)`,
    },
    feedHref: `/feed/${encodeURIComponent(specialty.code)}`,
  })),
};

/**
 * 018 EARS-5 — the schools-and-courses read, in the api's contract shape: every
 * open school, the FIRST followed by at most `FEED_SCHOOL_COURSES_LIMIT` (1) of
 * its courses, later schools with none (LD-3), then every school in
 * preparation. The fixture specialty answers the canvas composition — one open
 * school, its course, a school in preparation; «Неврология» reaches only a
 * school in preparation; every other specialty reaches none. A signed-in
 * doctor's course carries its state; a guest's carries none. The control's
 * `schoolsCase` swaps the fixture specialty's answer for the same school led by
 * its partner course (`"partner"`, a finished course for a signed-in doctor) or
 * a realistic volume (`"volume"`: three open schools of seven courses each and
 * two schools in preparation), or makes its course one without a document
 * (`"no-document"`, 023 EARS-1 kind `none`). The read itself is proven against Postgres in
 * `apps/api/test/storefront/feed-schools.e2e-spec.ts`.
 */
const FEED_SCHOOL = { slug: "ortobiologiya", title: "Школа ортобиологии" };
const ARTROSKOPIYA = {
  slug: "artroskopiya",
  title: "Школа артроскопии",
  soonNote: "Первый курс — весной 2027",
  href: "/schools/artroskopiya",
};
const VOLUME_SCHOOLS = [
  { slug: "ortobiologiya", title: "Школа ортобиологии" },
  { slug: "sportivnaya-travma", title: "Школа спортивной травмы" },
  { slug: "endoprotezirovanie", title: "Школа эндопротезирования" },
];
function volumeSchools() {
  return {
    items: VOLUME_SCHOOLS.flatMap((school, schoolIndex) => [
      {
        kind: "school",
        ...school,
        description: "Цикл уроков и живых разборов направления.",
        courseCount: 7,
        lessonCount: 42,
        href: `/schools/${school.slug}`,
      },
      // Only the first school carries a course — the contract's depth.
      ...(schoolIndex === 0
        ? [
            {
              kind: "course",
              slug: `${school.slug}-kurs-1`,
              title: `${school.title.replace("Школа ", "Курс ")}, уровень 1`,
              description: "Разбор клинических случаев и протоколов.",
              school,
              lessonCount: 6,
              academicHours: 18,
              document: { kind: "certificate", prerequisites: "" },
              partner: null,
              state: null,
              nextLessonNumber: null,
              href: `/courses/${school.slug}-kurs-1`,
            },
          ]
        : []),
    ]),
    preparing: [
      ARTROSKOPIYA,
      {
        slug: "detskaya-ortopediya",
        title: "Школа детской ортопедии",
        soonNote: "Откроется летом 2027",
        href: "/schools/detskaya-ortopediya",
      },
    ],
  };
}
/**
 * 018 EARS-6 — the lessons read in the api's contract shape: the fixture
 * specialty's lesson of the day (the canvas card), `gate` for a guest and the
 * `lessonsCase` control's state for a signed-in doctor; every other specialty
 * has none. The choice of the lesson is proven against Postgres in
 * `apps/api/test/storefront/feed-lessons.e2e-spec.ts`.
 */
function feedLessons(code, signedIn) {
  if (code !== FEED_SPECIALTY.code) return { lessonOfTheDay: null };
  return {
    lessonOfTheDay: {
      date: "2026-08-23",
      id: "00000000-0000-4000-8000-000000000011",
      title: "Клинический случай: разрыв ПКС у бегуньи",
      durationMin: 14,
      course: {
        slug: "ortobiologiya-osnovy",
        title: "Ортобиология: от биологии тканей до протоколов",
      },
      school: { slug: FEED_SCHOOL.slug, title: FEED_SCHOOL.title },
      state: signedIn ? specialtyLessonsCase : "gate",
      href: "/courses/ortobiologiya-osnovy/steps/00000000-0000-4000-8000-000000000101",
    },
  };
}

function feedSchools(code, signedIn) {
  if (code === FEED_SPECIALTY.code && specialtySchoolsCase === "volume")
    return volumeSchools();
  if (code === FEED_SPECIALTY.code && specialtySchoolsCase === "no-document") {
    const answer = fixtureSchools(signedIn, false);
    return {
      ...answer,
      items: answer.items.map((item) =>
        item.kind === "course"
          ? { ...item, document: { kind: "none", prerequisites: "" } }
          : item,
      ),
    };
  }
  if (code === FEED_SPECIALTY.code)
    return fixtureSchools(signedIn, specialtySchoolsCase === "partner");
  if (code === "nevrologiya")
    return {
      items: [],
      preparing: [
        {
          slug: "neyroreabilitatsiya",
          title: "Школа нейрореабилитации",
          soonNote: "Откроется осенью 2027",
          href: "/schools/neyroreabilitatsiya",
        },
      ],
    };
  return { items: [], preparing: [] };
}

function fixtureSchools(signedIn, partnerFirst) {
  const course = partnerFirst
    ? {
        kind: "course",
        slug: "prp-v-ortopedii",
        title: "PRP-терапия в ортопедии",
        description: "Показания, протокол приготовления и разбор ошибок.",
        school: FEED_SCHOOL,
        lessonCount: 3,
        academicHours: 12,
        document: { kind: "certificate", prerequisites: "" },
        partner: { name: "Ортомед" },
        state: signedIn ? "done" : null,
        nextLessonNumber: null,
        href: "/courses/prp-v-ortopedii",
      }
    : {
        kind: "course",
        slug: "ortobiologiya-osnovy",
        title: "Ортобиология: от биологии тканей до протоколов",
        description:
          "Как устроено заживление тканей и где в нём место биологическим методам.",
        school: FEED_SCHOOL,
        lessonCount: 9,
        academicHours: 36,
        document: { kind: "certificate-nmo", prerequisites: "" },
        partner: null,
        state: signedIn ? "started" : null,
        nextLessonNumber: signedIn ? 4 : null,
        href: "/courses/ortobiologiya-osnovy",
      };
  return {
    items: [
      {
        kind: "school",
        ...FEED_SCHOOL,
        description:
          "Цикл уроков и живых разборов: от биологии тканей до протоколов применения.",
        courseCount: 2,
        lessonCount: 12,
        href: "/schools/ortobiologiya",
      },
      course,
    ],
    preparing: [ARTROSKOPIYA],
  };
}

/** The fixture course as a guest reads its path: one module, two lessons, a document node only WHILE it leads to one. */
function fixtureCoursePath(withDocument) {
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const locked = { status: "locked", reason: { kind: "previous" } };
  const lesson = (n, title, state) => ({
    id: id(10 + n),
    number: n,
    title,
    durationMin: 45,
    stepCount: 1,
    state,
    steps: [
      {
        id: id(100 + n),
        type: "video",
        title,
        durationMin: 45,
        test: null,
        file: null,
        state,
      },
    ],
    events: [],
  });
  return {
    course: {
      id: id(1),
      slug: "ortobiologiya-osnovy",
      title: "Ортобиология: от биологии тканей до протоколов",
      state: { status: "open" },
      description:
        "Как устроено заживление тканей и где в нём место биологическим методам.",
      academicHours: 36,
      lessonCount: 2,
      document: {
        kind: withDocument ? "certificate-nmo" : "none",
        prerequisites: "",
      },
      partner: null,
      rulesSummary: [
        "Следующий урок открывается, когда пройден предыдущий.",
        "Курс засчитывается, когда пройдены все уроки.",
        ...(withDocument ? ["Сертификат выдаётся за весь курс."] : []),
      ].join(" "),
    },
    direction: { slug: "travmatologiya", title: "Травматология и ортопедия" },
    school: FEED_SCHOOL,
    author: null,
    signedIn: false,
    modules: [
      {
        id: id(2),
        title: "Основы",
        position: 1,
        state: { status: "open" },
        club: null,
        lessons: [
          lesson(1, "Биология заживления", { status: "open" }),
          lesson(2, "Клеточные методы", locked),
        ],
      },
    ],
    document: withDocument ? { state: locked } : null,
    current: { stepId: id(101), lessonId: id(11) },
  };
}

/** The guest store of 017 LD-2, as the real api keeps it: `__Host-ds_specialty` = the entry id. */
const SPECIALTY_COOKIE = "__Host-ds_specialty";

function rememberedGuestSpecialty(cookieHeader) {
  const id = (cookieHeader ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SPECIALTY_COOKIE}=`))
    ?.slice(SPECIALTY_COOKIE.length + 1);
  return FEED_BOOK.find((entry) => entry.id === id) ?? null;
}

/**
 * The scope fact of 019 LD-9 as the real api reports it: a guest who has chosen
 * no specialty reads every one by default (#2918).
 */
function targetingOf(cookieHeader) {
  const specialty = rememberedGuestSpecialty(cookieHeader);
  return {
    mode: specialty === null ? "all" : "general",
    specialtyReference: specialty?.id ?? null,
    directionIds: [],
    adjacentDirectionIds: [],
    defaultScopeEmpty: specialty === null,
  };
}

/**
 * #4550 — one public event page and how many times it was read since the last
 * `GET /__e2e/event-page-reads`, which also clears the count.
 */
const EVENT_PAGE = {
  id: "00000000-0000-4000-8000-000000004550",
  slug: "double-event-page",
  title: "Боль в спине: разбор случая",
  school: "Школа травматологии",
  startsAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
  durationMin: 60,
  nmo: false,
  pulCost: 0,
  description: "Разбор клинического случая.",
  speakers: [],
  specialties: [],
  state: "ended",
  recording: {
    state: "montage",
    primaryKind: "edited",
    secondaryKind: null,
    posterUrl: null,
    durationSec: 3600,
    expectedBy: null,
  },
  format: "online",
  venueCity: null,
  venueTimeZone: null,
  seatsLeft: null,
  signUps: null,
  viewers: null,
  cancellation: null,
  links: { speakerPages: [] },
};
let eventPageReads = 0;

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host}`);

  if (url.pathname === "/health") return json(response, 200, { ok: true });

  // 052 — the server reads of the live room, the double both storefronts share.
  const room = liveRoomAnswer(request.method, url.pathname);
  if (room) return json(response, ...room);

  if (url.pathname === "/__e2e/event-page-reads") {
    const reads = eventPageReads;
    eventPageReads = 0;
    return json(response, 200, { reads });
  }
  if (url.pathname === `/v1/storefront/doctor/events/${EVENT_PAGE.slug}`) {
    eventPageReads += 1;
    return json(response, 200, EVENT_PAGE);
  }

  // #4550 — a school whose read never answers.
  if (url.pathname === "/v1/learning/schools/double-school-hangs")
    return undefined;

  // Test-only control: flip the live scenario mid-run so a spec can prove the
  // block clears itself on the next read rather than on a reload.
  if (url.pathname === "/__e2e/feed" && request.method === "GET") {
    return json(response, 200, { lastCookie: lastFeedCookie });
  }
  if (url.pathname === "/__e2e/feed" && request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      try {
        const control = JSON.parse(body || "{}");
        feedFailing = control.failing === true;
        feedEmpty = control.empty === true;
        feedUpcomingEmpty = control.upcomingEmpty === true;
        feedPastFailing = control.pastFailing === true;
      } catch {
        feedFailing = false;
        feedEmpty = false;
        feedUpcomingEmpty = false;
        feedPastFailing = false;
      }
      json(response, 200, {
        failing: feedFailing,
        empty: feedEmpty,
        upcomingEmpty: feedUpcomingEmpty,
        pastFailing: feedPastFailing,
      });
    });
    return undefined;
  }

  // Test-only control: fail the course path read, the server's and «Повторить»'s.
  if (url.pathname === "/__e2e/course-path" && request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      try {
        coursePathFailing = JSON.parse(body || "{}").failing === true;
      } catch {
        coursePathFailing = false;
      }
      json(response, 200, { failing: coursePathFailing });
    });
    return undefined;
  }

  // Test-only control: fail the month read so the month view states its cause.
  if (url.pathname === "/__e2e/month" && request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      try {
        monthFailing = JSON.parse(body || "{}").failing === true;
      } catch {
        monthFailing = false;
      }
      json(response, 200, { failing: monthFailing });
    });
    return undefined;
  }

  if (url.pathname === "/__e2e/live" && request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      try {
        liveScenario = JSON.parse(body || "{}").scenario ?? "none";
      } catch {
        liveScenario = "none";
      }
      json(response, 200, { scenario: liveScenario });
    });
    return undefined;
  }

  // 019 EARS-6 — declared BEFORE the `:idOrSlug` shape for the same reason the
  // real controller declares it first: `live` is a literal route, not a slug.
  if (url.pathname === "/v1/storefront/doctor/events/live") {
    if (liveScenario === "failing") return json(response, 500, { status: 500 });
    return json(response, 200, liveBody(request.headers.cookie));
  }

  if (url.pathname === "/v1/storefront/doctor/me/events") {
    const cookie = request.headers.cookie ?? "";
    if (!cookie.includes("__Host-ds_session=")) {
      return json(response, 401, { status: 401 });
    }
    if (cookie.includes("__Host-ds_session=e2e-doctor-failed")) {
      return json(response, 500, { status: 500 });
    }
    const tab =
      url.searchParams.get("tab") === "recordings" ? "recordings" : "upcoming";
    return json(response, 200, myEventsBody(cookie, tab));
  }

  // Wave-2 gate rows 54 / 59 — the picker's per-month counts and the 017
  // specialty book the doctor specialty facet offers.
  if (url.pathname === "/v1/storefront/doctor/events/month-counts") {
    const year = url.searchParams.get("year") ?? MONTH.slice(0, 4);
    return json(
      response,
      200,
      Array.from({ length: 12 }, (_unused, index) => {
        const month = `${year}-${String(index + 1).padStart(2, "0")}`;
        return { month: index + 1, count: monthEntries(month, url).length };
      }),
    );
  }
  if (url.pathname === "/v1/public/specialties") {
    return json(response, 200, {
      entries: SPECIALTIES,
      total: SPECIALTIES.length,
    });
  }
  // 018 EARS-1 — the specialty feed re-opens 017's catalog, which reads the
  // frequent set beside the book.
  if (url.pathname === "/v1/public/specialties/frequent") {
    return json(response, 200, { entries: SPECIALTIES });
  }

  if (url.pathname === "/v1/storefront/doctor/events/month") {
    if (monthFailing) return json(response, 500, { status: 500 });
    const month = url.searchParams.get("month") ?? MONTH;
    return json(response, 200, {
      month,
      today: MONTH_TODAY,
      days: monthDays(),
      // The month grid's pills (gate row 53): the month's fixture events
      // under the same facets the feed honours.
      entries: monthEntries(month, url),
      targeting: targetingOf(request.headers.cookie),
    });
  }

  if (url.pathname === "/v1/storefront/doctor/events") {
    if (url.searchParams.get("tense") !== "past") {
      lastFeedCookie = request.headers.cookie ?? "";
    }
    if (feedFailing) return json(response, 500, { status: 500 });
    if (url.searchParams.get("tense") === "past") {
      if (feedPastFailing) return json(response, 500, { status: 500 });
      // «Прошедшие» widens BACKWARD by a count step: `from` moves, `to` stays
      // (019 LD-2, D2).
      const to = url.searchParams.get("to") ?? PAST_DEFAULT_TO;
      const from =
        url.searchParams.get("from") ?? pastStepFrom(to) ?? addDays(to, -15);
      if (feedEmpty) {
        // No ended event at all: nothing served, nothing beyond.
        return json(response, 200, {
          tense: "past",
          today: MONTH_TODAY,
          from,
          to,
          days: [],
          totalCount: 0,
          nextCount: null,
          nextFrom: null,
          remaining: 0,
          nextBatch: 0,
          targeting: targetingOf(request.headers.cookie),
        });
      }
      const days = PAST_DAYS.filter(
        (group) => group.day >= from && group.day < to,
      );
      const nextFrom = pastStepFrom(from);
      return json(response, 200, {
        tense: "past",
        // D10 — every read carries the api's (here: pinned) today.
        today: MONTH_TODAY,
        from,
        to,
        days,
        totalCount: itemCount(days),
        nextCount: null,
        nextFrom,
        remaining: itemCount(PAST_DAYS.filter((group) => group.day < from)),
        // N of «Показать ещё N (осталось M)»: the events the next step adds.
        nextBatch:
          nextFrom === null
            ? 0
            : itemCount(
                PAST_DAYS.filter(
                  (group) => group.day >= nextFrom && group.day < from,
                ),
              ),
        targeting: targetingOf(request.headers.cookie),
      });
    }
    // The window is `[from, to)` — an INCLUSIVE lower and an EXCLUSIVE upper
    // bound, exactly as `DoctorEventsService.feed()` builds it
    // (`gte(startsAt, fromInstant)` / `lt(startsAt, toInstant)`). Deciding the
    // served set from the mere PRESENCE of `to` would let a link that widens to
    // a bound one day short of its own selection look green here and fail in
    // production, so the value is compared, never its existence.
    // The service's beyond-probe, the default extent, the counts and the next
    // bound run under the same facet predicate as the served days
    // (`feedWhere`).
    const matched = ALL_DAYS.map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => !feedEmpty && !feedUpcomingEmpty && matchesFacets(item, url),
      ),
    }));
    const from = url.searchParams.get("from") ?? DEFAULT_FROM;
    // Every matching event from `from` on, soonest first, with its day group.
    const reach = matched
      .filter((group) => group.day >= from)
      .flatMap((group) => group.items.map((item) => ({ group, item })));
    // A stated `to` is a whole-day extent; otherwise the extent is the `count`
    // nearest events (`event-horizon.ts` `resolveEventHorizonFromData`).
    const statedTo = url.searchParams.get("to");
    const count = Number(url.searchParams.get("count") ?? Number.NaN);
    const shown =
      statedTo !== null
        ? reach.filter(({ group }) => group.day < statedTo)
        : reach.slice(
            0,
            Number.isInteger(count) && count > 0
              ? count
              : upcomingStepSize(reach.length),
          );
    const to =
      statedTo ??
      (shown.length > 0
        ? addDays(shown.at(-1).group.day, 1)
        : addDays(from, 1));
    // `day` is deliberately NOT read here: the real service ignores it too
    // (`doctor-events-feed.schema.ts` — "Never narrows the read", LD-1). A day
    // selection is URL state that scrolls the feed body to the `day-<ISO>`
    // anchor; teaching this double to narrow would evidence a fiction.
    // The `format` facet is honoured (every fixture card is `online`) so a
    // route-level test can prove the facet reached the SERVER through the URL
    // rather than being applied in the browser (019 EARS-8, #1523).
    const days = [];
    for (const { group, item } of shown) {
      const last = days.at(-1);
      if (last?.day === group.day) last.items.push(item);
      else days.push({ ...group, items: [item] });
    }
    // «показать ещё» is offered only when a matching fixture event actually
    // lies beyond the served extent — the same data-aware rule the service
    // applies (#1803).
    const remaining = reach.length - shown.length;
    const nextBatch = upcomingStepSize(remaining);
    return json(response, 200, {
      tense: "upcoming",
      // D10 — every read carries the api's (here: pinned) today.
      today: MONTH_TODAY,
      from,
      to,
      days,
      totalCount: shown.length,
      nextCount: remaining === 0 ? null : shown.length + nextBatch,
      nextFrom: null,
      // D9 — the doctor option block; no fixture event carries a city (007).
      facets: {
        city: [],
        kind: KINDS.map((kind) => ({
          ...kind,
          count: itemCount(
            ALL_DAYS.map((group) => ({
              items: group.items.filter((item) => item.kind.slug === kind.slug),
            })),
          ),
        })),
      },
      // The M of «Показать ещё N (осталось M)»: the fixture events beyond the extent;
      // `0` exactly when `nextCount` is `null`, as the contract states.
      remaining,
      // N: exactly what the next step adds.
      nextBatch,
      targeting: targetingOf(request.headers.cookie),
    });
  }

  // 018 EARS-1 / EARS-4 — the specialty feed envelope and its events block.
  if (url.pathname === "/__e2e/specialty-feed" && request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      try {
        const control = JSON.parse(body || "{}");
        specialtyEventsFailing = control.failing === true;
        specialtyAdjacentFailing = control.adjacentFailing === true;
        specialtySchoolsFailing = control.schoolsFailing === true;
        specialtySchoolsDelayMs = Number(control.schoolsDelayMs) || 0;
        specialtySchoolsCase = ["partner", "volume", "no-document"].includes(
          control.schoolsCase,
        )
          ? control.schoolsCase
          : null;
        specialtyLessonsFailing = control.lessonsFailing === true;
        specialtyLessonsDelayMs = Number(control.lessonsDelayMs) || 0;
        specialtyLessonsCase = ["started", "done"].includes(control.lessonsCase)
          ? control.lessonsCase
          : null;
      } catch {
        specialtyEventsFailing = false;
        specialtyAdjacentFailing = false;
        specialtySchoolsFailing = false;
        specialtySchoolsDelayMs = 0;
        specialtySchoolsCase = null;
        specialtyLessonsFailing = false;
        specialtyLessonsDelayMs = 0;
        specialtyLessonsCase = null;
      }
      json(response, 200, {
        failing: specialtyEventsFailing,
        adjacentFailing: specialtyAdjacentFailing,
        schoolsFailing: specialtySchoolsFailing,
        schoolsDelayMs: specialtySchoolsDelayMs,
        schoolsCase: specialtySchoolsCase,
        lessonsFailing: specialtyLessonsFailing,
        lessonsDelayMs: specialtyLessonsDelayMs,
        lessonsCase: specialtyLessonsCase,
      });
    });
    return undefined;
  }
  const feedPath =
    /^\/v1\/storefront\/feed\/([^/]+)(\/events|\/adjacent|\/schools|\/lessons)?$/.exec(
      url.pathname,
    );
  if (feedPath) {
    const code = decodeURIComponent(feedPath[1]);
    const feedSpecialty = FEED_BOOK.find((entry) => entry.code === code);
    if (!feedSpecialty) {
      return json(response, 404, {
        type: "https://docs.doctor.school/errors/specialty-feed-not-found",
        title: "No specialty feed at this address",
        status: 404,
        errorCode: "SPECIALTY_FEED_NOT_FOUND",
        traceId: "e2e",
      });
    }
    if (feedPath[2] === "/schools") {
      const answer = () =>
        specialtySchoolsFailing
          ? json(response, 503, { status: 503 })
          : json(
              response,
              200,
              feedSchools(
                code,
                (request.headers.cookie ?? "").includes("__Host-ds_session="),
              ),
              { "cache-control": "private, no-store", vary: "Cookie" },
            );
      if (specialtySchoolsDelayMs > 0)
        setTimeout(answer, specialtySchoolsDelayMs);
      else answer();
      return undefined;
    }
    if (feedPath[2] === "/lessons") {
      const answer = () =>
        specialtyLessonsFailing
          ? json(response, 503, { status: 503 })
          : json(
              response,
              200,
              feedLessons(
                code,
                (request.headers.cookie ?? "").includes("__Host-ds_session="),
              ),
              { "cache-control": "private, no-store", vary: "Cookie" },
            );
      if (specialtyLessonsDelayMs > 0)
        setTimeout(answer, specialtyLessonsDelayMs);
      else answer();
      return undefined;
    }
    if (feedPath[2] === "/adjacent") {
      if (specialtyAdjacentFailing) return json(response, 503, { status: 503 });
      return json(response, 200, { items: FEED_ADJACENT[code] ?? [] });
    }
    if (feedPath[2]) {
      if (specialtyEventsFailing) return json(response, 503, { status: 503 });
      return json(response, 200, {
        items: FEED_EVENTS,
        allEventsHref: `/events?specialty=${code}`,
      });
    }
    return json(response, 200, {
      specialty: feedSpecialty,
      blocks: [
        { kind: "events", read: `/v1/storefront/feed/${code}/events` },
        { kind: "schools", read: `/v1/storefront/feed/${code}/schools` },
        { kind: "lessons", read: `/v1/storefront/feed/${code}/lessons` },
        FEED_VALUE_BLOCK,
        { kind: "adjacent", read: `/v1/storefront/feed/${code}/adjacent` },
      ],
      order: "events-first",
      viewer: {
        loggedIn: (request.headers.cookie ?? "").includes("__Host-ds_session="),
      },
    });
  }

  // 024 EARS-13 — the path read of the feed fixture's course, so its card leads
  // to a rendered course page; its document follows the `schoolsCase` control.
  if (url.pathname === "/v1/learning/courses/ortobiologiya-osnovy/path") {
    // 024 EARS-14 — a read that fails (`POST /__e2e/course-path`).
    if (coursePathFailing) return json(response, 503, { status: 503 });
    return json(
      response,
      200,
      fixtureCoursePath(specialtySchoolsCase !== "no-document"),
      { "cache-control": "private, no-store", vary: "Cookie" },
    );
  }

  // The shell reads these on every route; «unknown» is a valid answer for both.
  if (url.pathname === "/v1/auth/session") {
    // 019 EARS-12 needs BOTH viewers on the same fixture: the feed read is
    // viewer-independent, and a guest reads every block except «Мои события».
    // So the session read answers the forwarded `__Host-ds_session` cookie —
    // present means a signed-in doctor, absent means a guest — rather than
    // 401ing unconditionally.
    const cookie = request.headers.cookie ?? "";
    if (!cookie.includes("__Host-ds_session=")) {
      return json(response, 401, { status: 401 });
    }
    return json(response, 200, {
      sub: "00000000-0000-4000-8000-000000000001",
      email: "doctor@example.test",
      roles: ["doctor"],
    });
  }
  // 017 EARS-6 / EARS-7 — the guest half of the choose/change contract
  // (`apps/doctor/lib/specialty-choice.ts`): POST records `{ specialty: <id> }`
  // in the guest cookie and answers what it recorded; GET reads the cookie back.
  if (url.pathname === "/v1/public/specialty-choice") {
    if (request.method === "POST") {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        let reference = null;
        try {
          reference = JSON.parse(body || "{}").specialty ?? null;
        } catch {
          reference = null;
        }
        const entry = FEED_BOOK.find((candidate) => candidate.id === reference);
        if (!entry) {
          return json(response, 422, {
            type: "https://docs.doctor.school/errors/validation",
            title: "Unknown specialty",
            status: 422,
            traceId: "e2e",
          });
        }
        return json(
          response,
          200,
          { specialty: entry, storedIn: "session" },
          {
            "set-cookie": `${SPECIALTY_COOKIE}=${entry.id}; Path=/; HttpOnly; Secure; SameSite=Lax`,
          },
        );
      });
      return undefined;
    }
    const entry = rememberedGuestSpecialty(request.headers.cookie);
    return json(
      response,
      200,
      entry
        ? { specialty: entry, storedIn: "session" }
        : { specialty: null, storedIn: "none" },
    );
  }

  // 031 — the reads of the one expert page, the double both storefronts share.
  const expert = publicExpertAnswer(request.method, url.pathname);
  if (expert) return json(response, ...expert);

  return json(response, 404, { status: 404 });
});

server.listen(port, "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}

/**
 * The facets the real service applies in its SQL predicate (format, kind) and
 * the specialty targeting: a picked specific specialty no fixture event
 * targets (`nevrologiya`) reads empty, so the route offers «Показать смежные
 * специальности» (gate row 59).
 */
function matchesFacets(item, url) {
  const list = (key) =>
    url.searchParams.getAll(key).flatMap((v) => v.split(","));
  const formats = list("format");
  const kinds = list("kind");
  const specialties = list("specialty").filter(
    (value) => value !== "mine-and-adjacent" && value !== "all",
  );
  if (formats.length > 0 && !formats.includes(item.format)) return false;
  if (kinds.length > 0 && !kinds.includes(item.kind.slug)) return false;
  if (specialties.length > 0 && !specialties.includes("kardiologiya"))
    return false;
  return true;
}

/**
 * #2547 — the month of the pill measurement (`events-month-pills.spec.ts`):
 * every state of a cell in every format, one event a day, under one title.
 */
const PILL_MONTH = "2027-03";
const PILL_ENTRIES = ["published", "live", "ended", "cancelled"].flatMap(
  (state, s) =>
    ["online", "hybrid", "offline"].map((format, f) => {
      const day = String(s * 3 + f + 1).padStart(2, "0");
      return {
        id: `00000000-0000-4000-8000-0000000027${day}`,
        slug: `pill-${state}-${format}`,
        title: "Артроскопия плечевого сустава",
        school: "Doctor.School",
        // 19:30 МСК, 02:30 in Владивосток: the widest digits of the longest runs.
        startsAt: `${PILL_MONTH}-${day}T16:30:00.000Z`,
        state,
        participationFormat: format,
        venueCity: format === "online" ? null : "Владивосток",
        venueTimeZone: format === "online" ? null : "Asia/Vladivostok",
      };
    }),
);

function monthEntries(month, url) {
  if (month === PILL_MONTH) return PILL_ENTRIES;
  return ALL_DAYS.filter((group) => group.day.startsWith(month))
    .flatMap((group) => group.items)
    .filter((item) => matchesFacets(item, url))
    .map((item) => ({
      id: `00000000-0000-4000-8000-${Buffer.from(item.id).toString("hex").padStart(12, "0").slice(-12)}`,
      slug: item.slug,
      title: item.title,
      school: item.source,
      startsAt: item.startsAt,
      state: item.startsAt.startsWith("2026-09-02") ? "live" : "published",
      participationFormat: item.format,
      venueCity: item.city ?? null,
      venueTimeZone: item.venueTimeZone,
    }));
}

function json(response, status, body, headers = undefined) {
  response.writeHead(status, {
    "content-type": "application/json",
    ...(headers ?? {}),
  });
  response.end(JSON.stringify(body));
}
