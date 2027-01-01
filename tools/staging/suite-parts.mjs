/**
 * The parts of the stage suite (#5178): what runs at the same time on one slot.
 *
 * `.github/workflows/stage.yml` runs one job per part, each on its own machine, and one
 * verdict over all of them (`suite-verdict.mjs`). A run without `--part` stays the full
 * suite in one process.
 *
 * ── Why these parts ──────────────────────────────────────────────────────────
 * Two legs may run at the same time only when neither changes what the other reads.
 * Every leg of a slot shares one database, one IdP and one Mailpit, so:
 *
 * - `staff` holds everything that publishes an event or an expert, or hides a post of the
 *   Academy home: every listing of the storefronts shows those. So a test whose result
 *   depends on WHICH rows a listing, a calendar, a catalogue or a home page shows runs
 *   here too, never beside them. One that only opens such a page may run elsewhere:
 *   `live/doctor/shell` searches for a word of the first card, `feed-live` reads its own
 *   block, the axe legs check accessibility, and the Academy's shell specs check the
 *   header and footer around the listing. In doubt it belongs here.
 * - `courses` signs staff in too, as an admin of its own, because the IdP accepts a
 *   one-time code once per account (#5118). Its files publish only courses of their own,
 *   under schools, projects and experts that stay drafts, and answer a doctor they
 *   registered themselves: no listing shows any of it. The walks run before them: they
 *   read every page of both sites and change none.
 * - `doors` is the sign-in host and the scenarios that type a wrong password: the api
 *   counts failures per IP address and one machine's lock (`login-failure-gate.ts`)
 *   keeps at most one outstanding. No other part types one.
 * - `content` reads golden rows by slug, as a guest, as the golden doctor pair or as
 *   doctors it registers itself.
 * - `model` is the 3D model page, which asks the api nothing, and the course journeys
 *   without staff: golden courses and schools read by doctors they register themselves.
 *
 * ── Nothing can fall out ─────────────────────────────────────────────────────
 * A split leg names files for some parts and gives ALL THE REST to one: that part runs
 * the inverse of the same lists (`--test-list-invert`), so a new spec file runs without
 * being named here. The rest goes to the part where an unknown file does no harm: a new
 * reader of a listing belongs in `staff`. A leg named nowhere stops every part.
 *
 * Files are relative to the package (`packages/e2e`, or the tier's app). Playwright
 * loads the files of a list and then selects a test by the file that defines it. So a spec
 * whose tests a helper defines (`header-canvas-structure*.spec.ts`) cannot be named: under
 * its own name its tests stay in the rest, under the helper's they run nowhere.
 */

import { gunzipSync, gzipSync } from "node:zlib";

import { LIVE_TIERS } from "./live-tiers.mjs";

/**
 * `accounts` is the first account of the golden worker pool the part signs in as: worker
 * `n` of the main suite is account `accounts + n`, and the live legs' doctor pair is the
 * part's first two. `size` accounts from there belong to the part alone; a worker beyond
 * them that asks for one is refused (`packages/e2e/lib/worker-golden.ts`). A part with the
 * main suite's four workers needs `accounts + 4` within the pool (its `playwright.config.ts`).
 *
 * `staff` names the accounts the part signs staff in as, by their key in `stageStaffFor`
 * (`idp.mjs`): `admin` is the one its specs read as the stage agent admin. No account is in
 * two parts; a part without `staff` never sees a staff credential.
 */
export const SUITE_PARTS = Object.freeze([
  Object.freeze({
    name: "staff",
    accounts: 6,
    size: 4,
    staff: Object.freeze({ admin: "admin", committee: "committee" }),
  }),
  Object.freeze({ name: "courses", accounts: 12, size: 4, staff: Object.freeze({ admin: "courses" }) }),
  Object.freeze({ name: "doors", accounts: 2, size: 4 }),
  Object.freeze({ name: "content", accounts: 0, size: 2 }),
  Object.freeze({ name: "model", accounts: 10, size: 2 }),
]);
export const PART_NAMES = Object.freeze(SUITE_PARTS.map((part) => part.name));

/**
 * The jobs of one part in stage.yml, in their order: its name with each suffix. A job that
 * ended green without its work handed it to the next one (#5284, #5306).
 */
export const MACHINES = Object.freeze(["", "-again", "-third"]);

/**
 * `timeout-minutes` of a part's job (stage.yml), with room for two provider repeats or for
 * the second try of up to SECOND_TRY_MAX tests; a part that needs more is cancelled = red.
 */
export const PART_LIMIT_MINUTES = 75;

/**
 * The longest wait of a part for a machine that the golden data must outlast (#5178: 80 min
 * seen). A part handed over twice waits three times (#5306), minutes each as a rule: together
 * they may take up to `start-by` of golden-age.mjs, 4 h after the seed, which each job checks.
 */
export const PART_QUEUE_MINUTES = 90;

const feature = (host, dir) =>
  `.features-gen/${host}/${dir}/${dir.slice(0, 3)}-scenarios.feature.spec.js`;

const STAFF_SECRET = "DS_STAGE_AGENT_ADMIN_PASSWORD";
const LEARNING = "live/doctor/learning";

/** The files of a tier whose declared env holds the staff credentials. */
export function staffFiles(tier) {
  return (tier?.gated ?? []).filter((g) => g.requires.includes(STAFF_SECRET)).map((g) => g.file);
}

const LEARNING_STAFF_FILES = staffFiles(LIVE_TIERS.find((tier) => tier.name === LEARNING));
/**
 * The staff files of `live/doctor/learning` that change no listing. A new one stays in `staff`
 * until somebody has checked what it publishes and named it here.
 */
const COURSE_FILES = [
  "e2e/learning-entry-test-live.spec.ts",
  "e2e/learning-partner-feedback-live.spec.ts",
  "e2e/learning-question-formats-live.spec.ts",
  "e2e/learning-rule-change-live.spec.ts",
  "e2e/learning-test-out-live.spec.ts",
  "e2e/learning-video-kinescope-live.spec.ts",
  "e2e/school-mentoring-live.spec.ts",
  "e2e/school-reviews-live.spec.ts",
];

/** Split legs: the files a part takes; `rest` names the part that takes every other one. */
export const SPLIT_LEGS = Object.freeze({
  suite: {
    rest: "staff",
    files: {
      doors: [
        feature("login", "003-user-authentication"),
        feature("academy", "003-user-authentication"),
        feature("doctor", "003-user-authentication"),
        feature("doctor", "021-doctor-registration"),
        "sign-in-host/doctor-landing.spec.ts",
        "sign-in-host/healthz.spec.ts",
        "sign-in-host/storefront-journeys.spec.ts",
      ],
      courses: [
        "derived/links.walk.spec.ts",
        "derived/navigation.walk.spec.ts",
        "derived/routes.walk.spec.ts",
      ],
      content: [
        feature("academy", "008-portal-shell"),
        // Compares two reads of an event whose body counts its sign-ups: here with the
        // tests of this part that sign up for the same events.
        feature("academy", "020-event-page-two-storefronts"),
        feature("doctor", "020-event-page-two-storefronts"),
        feature("academy", "028-legal-pages"),
        feature("doctor", "028-legal-pages"),
        feature("academy", "045-education-index-demo"),
      ],
      model: [feature("academy", "053-product-model-page")],
    },
  },
  "live/academy/default": {
    rest: "staff",
    files: {
      content: [
        "e2e/account-canvas-structure-live.spec.ts",
        "e2e/apply.e2e.spec.ts",
        "e2e/documents-canvas-structure.e2e.spec.ts",
        "e2e/documents.spec.ts",
        "e2e/education-index-demo.spec.ts",
        "e2e/event-partner-links.e2e.spec.ts",
        "e2e/identifier-validation.e2e.spec.ts",
        "e2e/material-canvas-structure.spec.ts",
        "e2e/not-found.e2e.spec.ts",
        "e2e/partner-page.e2e.spec.ts",
        "e2e/partners-catalog.e2e.spec.ts",
        "e2e/project-partner-links.e2e.spec.ts",
        "e2e/projects-catalog.e2e.spec.ts",
        "e2e/room-access-branches.spec.ts",
        "e2e/room-canvas-structure-live.spec.ts",
        "e2e/room-chat.spec.ts",
        "e2e/room-close.spec.ts",
        "e2e/room-display-name.spec.ts",
        "e2e/shell/chrome-matrix.spec.ts",
        "e2e/shell/doctor-header.spec.ts",
        "e2e/shell/guest-header.spec.ts",
        "e2e/shell/header-present.spec.ts",
        "e2e/shell/mobile-nav.spec.ts",
        "e2e/shell/nav-routes.spec.ts",
        "e2e/shell/post-login-landing.spec.ts",
        "e2e/storefront-entry-refusal-live.spec.ts",
        "e2e/theme.e2e.spec.ts",
        ".features-gen/e2e/features/registration-journey.feature.spec.js",
        ".features-gen/e2e/features/room-journey.feature.spec.js",
        ".features-gen/e2e/features/shell-journey.feature.spec.js",
      ],
    },
  },
  [LEARNING]: {
    rest: "model",
    files: {
      courses: COURSE_FILES,
      staff: LEARNING_STAFF_FILES.filter((file) => !COURSE_FILES.includes(file)),
    },
  },
});

/** The part of every other leg. */
export const WHOLE_LEGS = Object.freeze({
  "axe/academy": "content",
  "axe/doctor": "content",
  "live/admin/event-lifecycle": "staff",
  "live/admin/room-polls": "staff",
  // Asserts the «Идёт сейчас» block of the doctor's listing.
  "live/doctor/events-live": "staff",
  "live/doctor/register-live": "doors",
  "live/academy/account-live": "doors",
  "live/doctor/congress": "content",
  "live/doctor/event-page": "content",
  "live/academy/event-page": "content",
  "live/doctor/event-register": "content",
  "live/doctor/feed-live": "content",
  "live/doctor/room": "content",
  "live/doctor/shell": "content",
});

export function suitePart(name) {
  const part = SUITE_PARTS.find((p) => p.name === name);
  if (!part) throw new Error(`unknown suite part ${JSON.stringify(name)} — expected ${PART_NAMES.join("|")}`);
  return part;
}

/**
 * What `part` runs of `leg`: null = nothing, `{ all: true }`, `{ only: files }`, or
 * `{ except: files }` = every file no other part names. No part = the whole leg.
 */
export function legSelection(part, leg) {
  if (part === undefined) return { all: true };
  suitePart(part);
  const split = SPLIT_LEGS[leg];
  if (split) {
    if (split.rest === part) return { except: Object.values(split.files).flat() };
    return split.files[part] ? { only: split.files[part] } : null;
  }
  const owner = WHOLE_LEGS[leg];
  if (owner === undefined)
    throw new Error(
      `leg ${leg} belongs to no part of the stage suite — name it in tools/staging/suite-parts.mjs`,
    );
  return owner === part ? { all: true } : null;
}

/** Whether a selection holds one file. */
export function selects(selection, file) {
  if (!selection) return false;
  if (selection.only) return selection.only.includes(file);
  return !(selection.except ?? []).includes(file);
}

// --- a part's report, on its way to the verdict job ---------------------------

/**
 * A report as the verdict needs it: which tests ran and how they ended. No error text,
 * no output, no URL: job outputs of a public repository can be read by anyone.
 */
export function slimReport(report) {
  if (!Array.isArray(report?.suites)) return undefined;
  const suite = (s) => ({
    title: s.title,
    file: s.file,
    specs: (s.specs ?? []).map((spec) => ({
      title: spec.title,
      file: spec.file,
      tests: (spec.tests ?? []).map((test) => ({
        projectName: test.projectName,
        status: test.status,
        expectedStatus: test.expectedStatus,
        results: (test.results ?? []).map(({ status }) => ({ status })),
        ...(test.secondTry === true ? { secondTry: true } : {}),
      })),
    })),
    suites: (s.suites ?? []).map(suite),
  });
  return { suites: report.suites.map(suite) };
}

/**
 * The most a part may hand over. The verdict job gets it in one environment variable, and
 * Linux takes 128 KiB there, the name included. Over it that job could not even start.
 */
export const PART_RESULT_MAX = 120 * 1024;

export function encodePartResult(result) {
  const text = gzipSync(JSON.stringify(result), { level: 9 }).toString("base64");
  if (text.length > PART_RESULT_MAX)
    throw new Error(
      `the result of part ${result.part} is ${text.length} bytes, over the ${PART_RESULT_MAX} a job output may hold here — split the part`,
    );
  return text;
}

/** The result, or undefined when the job handed nothing readable over. */
export function decodePartResult(text) {
  try {
    const result = JSON.parse(gunzipSync(Buffer.from(String(text ?? ""), "base64")).toString("utf8"));
    return result && typeof result === "object" ? result : undefined;
  } catch {
    return undefined;
  }
}
