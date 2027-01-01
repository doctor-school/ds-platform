import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import { beforeAll, afterAll, afterEach, describe, expect, it } from "vitest";
import type pg from "pg";
import { CONGRESS_INTAKE_DEFAULTS } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { signIn, withSignInHost } from "../setup/storefront-harness.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { scanRealRouteSet } from "../../src/authz/authz.gate.js";
import type { MatrixRow } from "../../src/authz/authz.matrix.js";
import { TOTP_STEP_SECONDS, totpCode } from "../../src/auth/idp/totp.js";
import {
  ADMIN_CSRF_COOKIE_NAME,
  ADMIN_CSRF_HEADER,
  ADMIN_PENDING_COOKIE_NAME,
  ADMIN_SESSION_COOKIE_NAME,
} from "../../src/auth/admin-session/admin-session.cookie.js";
import {
  ADMIN_SESSION_STORE,
  type AdminSessionRecord,
  type AdminSessionStore,
} from "../../src/auth/admin-session/admin-session.types.js";
import {
  computeFingerprint,
  SESSION_COOKIE_NAME,
} from "../../src/auth/session/session.cookie.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { ADMIN_DEVICE, establishAdminSession } from "../setup/admin-session.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import { registerUniqueFakeUserFixture } from "../setup/fixture-registration.js";

/** Fastify's `inject` always reports this client IP; the fingerprint must match it. */
const INJECT_IP = "127.0.0.1";

/**
 * The design §9 classification of the admin **auth-entry** routes — the ones a
 * caller legitimately reaches WITHOUT an established admin session, and which
 * therefore cannot sit on the EARS-11 floor. Every other `/v1/admin/**` route
 * must carry the floor; this map is what keeps "except the entry routes" from
 * quietly growing into "except whichever route someone forgot".
 */
const ADMIN_ENTRY_CLASSIFICATION: Record<
  string,
  { access: string; roles: string[] | undefined }
> = {
  "POST /v1/admin/auth/login": { access: "public", roles: undefined },
  "GET /v1/admin/auth/state": { access: "public", roles: undefined },
  // 044 EARS-19: `event-registrar` joined the `role → mfa_required` policy, so
  // the second-factor entry routes admit a pending registrar on exactly the
  // `platform_admin` flow. Admission to the admin ORIGIN is not reach: what a
  // registrar may then do is the per-route classification below. 046 EARS-26
  // adds `congress-program-committee` to the same policy (TOTP) on the same terms;
  // 049 EARS-1 adds `broadcast_director` and `superadmin` likewise; 024 EARS-30
  // (#4012) adds `learning_rules_editor` (TOTP) on the same terms.
  "POST /v1/admin/auth/mfa/enroll/start": {
    access: "pending-auth",
    roles: [
      "platform_admin",
      "event-registrar",
      "congress-program-committee",
      "broadcast_director",
      "learning_rules_editor",
      "superadmin",
    ],
  },
  "POST /v1/admin/auth/mfa/enroll/verify": {
    access: "pending-auth",
    roles: [
      "platform_admin",
      "event-registrar",
      "congress-program-committee",
      "broadcast_director",
      "learning_rules_editor",
      "superadmin",
    ],
  },
  "POST /v1/admin/auth/mfa/verify": {
    access: "pending-auth",
    roles: [
      "platform_admin",
      "event-registrar",
      "congress-program-committee",
      "broadcast_director",
      "learning_rules_editor",
      "superadmin",
    ],
  },
};

/**
 * 044 EARS-19 — the ONLY routes on the raised floor whose required roles are
 * wider than `platform_admin`, each with the exact set it carries.
 *
 * The floor rule below is otherwise absolute, and it stays absolute: this map is
 * what turns «except where a registrar is admitted» from a judgement into an
 * enumeration, so a route that quietly gains `event-registrar` fails EARS-11.2
 * instead of passing it. The denial side of the same boundary — that EVERY other
 * real route omits the role — is proven in
 * `apps/api/test/congress/registrar-denial-set.e2e-spec.ts`.
 */
const SUPERADMIN_ONLY = new Set([
  "GET /v1/admin/staff-access",
  "POST /v1/admin/staff-access/grants",
  "POST /v1/admin/staff-access/revocations",
]);
const SUPERADMIN_ONLY_ROUTES: Record<string, string[]> = Object.fromEntries(
  [...SUPERADMIN_ONLY].map((endpoint) => [endpoint, ["superadmin"]]),
);

/**
 * 049 EARS-7 (#3743) — the broadcast director's reach: exactly the rows of
 * `049-design.md` «Director reach», each `platform_admin, broadcast_director`.
 * The director's admission and its refusal everywhere else are proven in
 * `apps/api/test/events/director-reach.e2e-spec.ts`.
 */
const DIRECTOR_REACH = [
  "GET /v1/admin/events",
  "GET /v1/admin/events/time-zones",
  "GET /v1/admin/events/:id",
  "POST /v1/admin/events",
  "PATCH /v1/admin/events/:id",
  "PUT /v1/admin/events/:id/stream",
  "POST /v1/admin/events/:id/publish",
  "POST /v1/admin/events/:id/open",
  "POST /v1/admin/events/:id/close",
  "POST /v1/admin/events/:id/hide",
  "POST /v1/admin/events/:id/transition",
  ...["event-experts", "event-projects", "event-directions"].flatMap((r) => [
    `GET /v1/admin/${r}`,
    `GET /v1/admin/${r}/:id`,
    `POST /v1/admin/${r}`,
    `POST /v1/admin/${r}/:id/retire`,
    `POST /v1/admin/${r}/:id/restore`,
  ]),
  "PATCH /v1/admin/event-experts/:id",
  "GET /v1/admin/event-projects/:id/lifecycle-impact",
  "GET /v1/admin/event-directions/:id/lifecycle-impact",
  "GET /v1/admin/event-kinds",
  "GET /v1/admin/projects",
  "GET /v1/admin/projects/:id",
  "GET /v1/admin/experts",
  "GET /v1/admin/experts/:id",
  "GET /v1/admin/directions",
  // 052 EARS-13 (#5025) — the polls of an event.
  "GET /v1/admin/events/:id/polls",
  "POST /v1/admin/events/:id/polls",
  "PATCH /v1/admin/events/:id/polls/:pollId",
  "DELETE /v1/admin/events/:id/polls/:pollId",
  "POST /v1/admin/events/:id/polls/:pollId/open",
  "POST /v1/admin/events/:id/polls/:pollId/close",
  // 007 EARS-29…EARS-31 (#5234) — the Kinescope broadcast of an event.
  "GET /v1/admin/events/:id/kinescope-broadcast",
  "POST /v1/admin/events/:id/kinescope-broadcast",
  "POST /v1/admin/events/:id/kinescope-broadcast/check",
  "POST /v1/admin/events/:id/kinescope-broadcast/ingest",
];
const DIRECTOR_REACH_ROUTES: Record<string, string[]> = Object.fromEntries(
  DIRECTOR_REACH.map((endpoint) => [
    endpoint,
    ["platform_admin", "broadcast_director"],
  ]),
);

/**
 * 024 EARS-30 (#4012) — the authority split of the learning admin API. The
 * rules rows admit the course editors AND the rules editor (which of the two a
 * scope takes is the handler's per-scope check); the presets are the rules
 * editor's alone — `platform_admin` does not imply it (049 pattern: no implicit
 * hierarchy). The per-scope admission and refusal are proven in
 * `apps/api/test/learning/learning-rules.e2e-spec.ts`. The events of a lesson
 * split the same way (EARS-65).
 */
const RULES_EDITOR_ONLY = new Set([
  "GET /v1/admin/learning/presets/:id",
  "PUT /v1/admin/learning/presets/:id",
  "POST /v1/admin/learning/lesson-events/:id/marks",
]);
const LEARNING_RULES_ROUTES: Record<string, string[]> = {
  ...Object.fromEntries(
    [
      "GET /v1/admin/learning/presets",
      "GET /v1/admin/learning/rules/:scopeKind/:scopeId",
      "PUT /v1/admin/learning/rules/:scopeKind/:scopeId",
      "POST /v1/admin/learning/rules/:scopeKind/:scopeId/preview",
      "POST /v1/admin/learning/rules/:scopeKind/:scopeId/apply-preset",
      "POST /v1/admin/learning/lessons/:id/events",
      "POST /v1/admin/learning/lessons/:id/events/preview",
      "PATCH /v1/admin/learning/lesson-events/:id",
      "DELETE /v1/admin/learning/lesson-events/:id",
    ].map((endpoint) => [
      endpoint,
      ["platform_admin", "learning_rules_editor"],
    ]),
  ),
  ...Object.fromEntries(
    [...RULES_EDITOR_ONLY].map((endpoint) => [
      endpoint,
      ["learning_rules_editor"],
    ]),
  ),
};

const REGISTRAR_ADMITTED: Record<string, string[]> = {
  // Holding a session: reading back one's own roles, and ending the session.
  "GET /v1/admin/auth/session": [
    "platform_admin",
    "event-registrar",
    "congress-program-committee",
    "broadcast_director",
    "learning_rules_editor",
    "superadmin",
  ],
  "POST /v1/admin/auth/logout": [
    "platform_admin",
    "event-registrar",
    "congress-program-committee",
    "broadcast_director",
    "learning_rules_editor",
    "superadmin",
  ],
  // 047 EARS-8 — re-verifying one's own second factor inside the session, for
  // any staff role the design admits; it changes no grant (047-design §Fresh
  // second factor).
  "POST /v1/admin/auth/mfa/reverify": [
    "platform_admin",
    "event-registrar",
    "congress-program-committee",
    "broadcast_director",
    "learning_rules_editor",
    "superadmin",
  ],
  // 044 EARS-18 — the congress roster read, the working surface the role
  // exists for: a read of one event's roster.
  "GET /v1/admin/events/:idOrSlug/roster": [
    "platform_admin",
    "event-registrar",
  ],
  // 044 EARS-35 — the desk entry of a walk-in into that same event, the one
  // write the 2026-09-25 amendment admits the registrar to (EARS-24 narrowed
  // to EARS-34/35); the binding to one event is the policy check (EARS-38).
  "POST /v1/admin/events/:idOrSlug/registrations": [
    "platform_admin",
    "event-registrar",
  ],
  // 044 EARS-34 — the per-day attendance mark on that same event's roster, the
  // other registrar write the amendment admits; bound by EARS-38 likewise.
  "PUT /v1/admin/events/:idOrSlug/registrations/:registrationId/attendance/:day":
    ["platform_admin", "event-registrar"], // 044 EARS-36 — the participant card, a read of one registration on that same
  // event's roster; the registrar is admitted and bound to the event (EARS-38).
  "GET /v1/admin/events/:idOrSlug/registrations/:registrationId": [
    "platform_admin",
    "event-registrar",
  ],
  // 046 EARS-26…EARS-28 (#2437) — the programme committee's registry, card and
  // status change of its bound events; the denial side is proven in
  // `apps/api/test/congress/submissions-committee.e2e-spec.ts`.
  "GET /v1/admin/events/:idOrSlug/congress-submissions": [
    "platform_admin",
    "congress-program-committee",
  ],
  "GET /v1/admin/events/:idOrSlug/congress-submissions/:submissionId": [
    "platform_admin",
    "congress-program-committee",
  ],
  "POST /v1/admin/events/:idOrSlug/congress-submissions/:submissionId/status": [
    "platform_admin",
    "congress-program-committee",
  ],
  // 049 EARS-3 (#3740) — «Доступы» moved to the superadministrator: these rows
  // name `superadmin` alone (a holder of it always also holds `platform_admin`);
  // the refusal of a platform administrator is proven in
  // `apps/api/test/staff-access/staff-access.e2e-spec.ts`.
  ...SUPERADMIN_ONLY_ROUTES,
  ...DIRECTOR_REACH_ROUTES,
  ...LEARNING_RULES_ROUTES,
};

/** A path-parameterised id that resolves to nothing — the floor is about authz, not existence. */
const ABSENT_ID = randomUUID();

/**
 * Every admin route sitting on the raised floor, with a concrete request for it.
 * The `endpoint` ids are cross-checked against the **discovered** route set below,
 * so a new admin route added without a row here fails the suite rather than
 * silently escaping the floor assertions.
 */
const FLOOR_ROUTES: {
  endpoint: string;
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  url: string;
  payload?: unknown;
}[] = [
  {
    endpoint: "POST /v1/admin/auth/logout",
    method: "POST",
    url: "/v1/admin/auth/logout",
  },
  // 044 EARS-19 — `ReadAdminSession`. It is an admin route behind a live
  // session, so it sits on the same raised floor as every other one; that it
  // also admits `event-registrar` widens WHO passes the floor, never WHETHER
  // there is one.
  {
    endpoint: "GET /v1/admin/auth/session",
    method: "GET",
    url: "/v1/admin/auth/session",
  },
  // 047 EARS-8 — the in-session re-verification sits behind the live session.
  // A wrong code answers the same uniform 401 an authz refusal does, so the
  // payload names a non-step-up endpoint: the route's own 400 (checked before
  // any code) is what proves the floor admitted the principal.
  {
    endpoint: "POST /v1/admin/auth/mfa/reverify",
    method: "POST",
    url: "/v1/admin/auth/mfa/reverify",
    payload: { code: "000000", endpoint: "GET /v1/admin/events" },
  },
  // 047 EARS-1 / 049 EARS-3 — the staff-access list, grant and revocation, superadmin only.
  {
    endpoint: "GET /v1/admin/staff-access",
    method: "GET",
    url: "/v1/admin/staff-access",
  },
  {
    endpoint: "POST /v1/admin/staff-access/grants",
    method: "POST",
    url: "/v1/admin/staff-access/grants",
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/staff-access/revocations",
    method: "POST",
    url: "/v1/admin/staff-access/revocations",
    payload: {},
  },
  {
    endpoint: "DELETE /v1/admin/users/:id/mfa",
    method: "DELETE",
    url: `/v1/admin/users/${ABSENT_ID}/mfa`,
    payload: { code: "000000" },
  },
  { endpoint: "GET /v1/admin/events", method: "GET", url: "/v1/admin/events" },
  {
    endpoint: "GET /v1/admin/events/time-zones",
    method: "GET",
    url: "/v1/admin/events/time-zones",
  },
  {
    endpoint: "GET /v1/admin/events/:id",
    method: "GET",
    url: `/v1/admin/events/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/events",
    method: "POST",
    url: "/v1/admin/events",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/events/:id",
    method: "PATCH",
    url: `/v1/admin/events/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "PUT /v1/admin/events/:id/stream",
    method: "PUT",
    url: `/v1/admin/events/${ABSENT_ID}/stream`,
    payload: { provider: "rutube", embedRef: "x" },
  },
  {
    endpoint: "GET /v1/admin/events/:id/kinescope-broadcast",
    method: "GET",
    url: `/v1/admin/events/${ABSENT_ID}/kinescope-broadcast`,
  },
  {
    endpoint: "POST /v1/admin/events/:id/kinescope-broadcast",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/kinescope-broadcast`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/events/:id/kinescope-broadcast/check",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/kinescope-broadcast/check`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/events/:id/kinescope-broadcast/ingest",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/kinescope-broadcast/ingest`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/events/:id/publish",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/publish`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/events/:id/open",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/open`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/events/:id/close",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/close`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/events/:id/archive-legacy",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/archive-legacy`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/events/:id/hide-legacy",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/hide-legacy`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/legacy-broadcasts",
    method: "POST",
    url: "/v1/admin/legacy-broadcasts",
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/events/:id/hide",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/hide`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/events/:id/transition",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/transition`,
    payload: { to: "published" },
  },
  // 007 EARS-22 (#4432) — CopyEvent, a 007 event command: counted by EARS-11.7
  // and `platform_admin` only (not a 049 «Director reach» row).
  {
    endpoint: "POST /v1/admin/events/:id/copy",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/copy`,
    payload: { startsAt: "2030-01-01T09:00:00.000Z" },
  },
  {
    endpoint: "POST /v1/admin/events/:id/cancel",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/cancel`,
    payload: { reason: "other" },
  },
  // 052 EARS-13 (#5025) — the polls of an event, excluded from the EARS-11.7
  // count: a different feature with its own EARS coverage.
  {
    endpoint: "GET /v1/admin/events/:id/polls",
    method: "GET",
    url: `/v1/admin/events/${ABSENT_ID}/polls`,
  },
  {
    endpoint: "POST /v1/admin/events/:id/polls",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/polls`,
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/events/:id/polls/:pollId",
    method: "PATCH",
    url: `/v1/admin/events/${ABSENT_ID}/polls/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "DELETE /v1/admin/events/:id/polls/:pollId",
    method: "DELETE",
    url: `/v1/admin/events/${ABSENT_ID}/polls/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/events/:id/polls/:pollId/open",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/polls/${ABSENT_ID}/open`,
    payload: { durationMinutes: 3 },
  },
  {
    endpoint: "POST /v1/admin/events/:id/polls/:pollId/close",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/polls/${ABSENT_ID}/close`,
    payload: {},
  },
  // 044 EARS-18 — the congress roster read. It hangs under the `admin/events`
  // prefix but is a 044 read model rather than a 007 event command, so it is
  // listed here and excluded from the EARS-11.7 command-shape count below.
  {
    endpoint: "GET /v1/admin/events/:idOrSlug/roster",
    method: "GET",
    url: `/v1/admin/events/${ABSENT_ID}/roster`,
  },
  // 044 EARS-35 — the desk registration, excluded from the EARS-11.7 count for
  // the same reason as the roster. The body is well-formed so an admitted
  // principal reaches the absent-event 404, never a validation 400: the floor
  // rows exercise authorization, not the Zod pipe.
  {
    endpoint: "POST /v1/admin/events/:idOrSlug/registrations",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/registrations`,
    payload: {
      surname: "Кузнецова",
      firstName: "Анна",
      email: "floor-desk@ds.test",
      specialtyId: ABSENT_ID,
      workplace: "ГКБ №1",
      city: "Москва",
      region: "Москва",
      contactPhone: "+7 (900) 765-43-21",
      paperConsent: true,
    },
  },
  // 044 EARS-34 — the attendance mark, excluded from the EARS-11.7 count for
  // the same reason. A well-formed body and a configured congress day, so an
  // admitted principal reaches the absent-event 404, never a 400 or a 422.
  {
    endpoint:
      "PUT /v1/admin/events/:idOrSlug/registrations/:registrationId/attendance/:day",
    method: "PUT",
    url: `/v1/admin/events/${ABSENT_ID}/registrations/${ABSENT_ID}/attendance/2027-04-23`,
    payload: { present: true },
  },
  // 044 EARS-36/EARS-38 — the participant card read, excluded from the
  // EARS-11.7 count for the same reason; an admitted principal reaches the
  // absent-event 404.
  {
    endpoint: "GET /v1/admin/events/:idOrSlug/registrations/:registrationId",
    method: "GET",
    url: `/v1/admin/events/${ABSENT_ID}/registrations/${ABSENT_ID}`,
  },
  // 046 EARS-1…3 (#2432) — the congress intake settings, excluded from the
  // EARS-11.7 count for the same reason; `platform_admin` only. The body is the
  // product defaults, well-formed, so an admitted principal reaches the
  // absent-event 404, never a validation 400.
  {
    endpoint: "GET /v1/admin/events/:id/congress-intake-settings",
    method: "GET",
    url: `/v1/admin/events/${ABSENT_ID}/congress-intake-settings`,
  },
  {
    endpoint: "PUT /v1/admin/events/:id/congress-intake-settings",
    method: "PUT",
    url: `/v1/admin/events/${ABSENT_ID}/congress-intake-settings`,
    payload: CONGRESS_INTAKE_DEFAULTS,
  },
  // 046 EARS-26…EARS-28, EARS-35 (#2437) — the programme committee routes,
  // excluded from the EARS-11.7 count for the same reason. Well-formed bodies,
  // so an admitted principal reaches the absent-event 404, never a 400.
  {
    endpoint: "GET /v1/admin/events/:idOrSlug/congress-submissions",
    method: "GET",
    url: `/v1/admin/events/${ABSENT_ID}/congress-submissions`,
  },
  {
    endpoint:
      "GET /v1/admin/events/:idOrSlug/congress-submissions/:submissionId",
    method: "GET",
    url: `/v1/admin/events/${ABSENT_ID}/congress-submissions/${ABSENT_ID}`,
  },
  {
    endpoint:
      "POST /v1/admin/events/:idOrSlug/congress-submissions/:submissionId/status",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/congress-submissions/${ABSENT_ID}/status`,
    payload: { status: "in_review", expectedStatus: "submitted" },
  },
  {
    endpoint:
      "POST /v1/admin/events/:idOrSlug/congress-submissions/:submissionId/revision-deadline",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/congress-submissions/${ABSENT_ID}/revision-deadline`,
    payload: { lastDay: "2099-01-01" },
  },
  // 012 EARS-1/EARS-16 (#1283) — the taxonomy project routes sit on the same
  // raised floor as every other admin route: the guard refuses before validation,
  // idempotency or upload, so an unfielded request never even reaches the handler.
  {
    endpoint: "GET /v1/admin/projects",
    method: "GET",
    url: "/v1/admin/projects",
  },
  {
    endpoint: "GET /v1/admin/projects/:id",
    method: "GET",
    url: `/v1/admin/projects/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/projects",
    method: "POST",
    url: "/v1/admin/projects",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/projects/:id",
    method: "PATCH",
    url: `/v1/admin/projects/${ABSENT_ID}`,
    payload: {},
  },
  // 012 EARS-5 (#1287) — the publish completeness gate on the project entity.
  // It sits on the same floor as its authoring siblings: the guard refuses
  // before the completeness evaluation, so an anonymous caller cannot probe,
  // through the 404-vs-422 difference, whether a project exists or how close to
  // publishable it is.
  {
    endpoint: "POST /v1/admin/projects/:id/publish",
    method: "POST",
    url: `/v1/admin/projects/${ABSENT_ID}/publish`,
    payload: {},
  },
  // 012 EARS-13/14 (#4656) — the project retire/restore pair and its impact
  // preview sit on the same floor: the guard refuses before the impact token is
  // verified, so an anonymous caller learns nothing about what a retire would
  // withdraw.
  {
    endpoint: "GET /v1/admin/projects/:id/lifecycle-impact",
    method: "GET",
    url: `/v1/admin/projects/${ABSENT_ID}/lifecycle-impact?transition=retire`,
  },
  {
    endpoint: "POST /v1/admin/projects/:id/retire",
    method: "POST",
    url: `/v1/admin/projects/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/projects/:id/restore",
    method: "POST",
    url: `/v1/admin/projects/${ABSENT_ID}/restore`,
    payload: {},
  },
  // 012 EARS-2/EARS-16 (#1284) — the taxonomy expert routes sit on the same
  // raised floor as every other admin route: the guard refuses before validation,
  // idempotency or upload, so an unfielded request never even reaches the handler.
  {
    endpoint: "GET /v1/admin/experts",
    method: "GET",
    url: "/v1/admin/experts",
  },
  {
    endpoint: "GET /v1/admin/experts/eligible-users",
    method: "GET",
    url: "/v1/admin/experts/eligible-users",
  },
  {
    endpoint: "GET /v1/admin/experts/:id",
    method: "GET",
    url: `/v1/admin/experts/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/experts",
    method: "POST",
    url: "/v1/admin/experts",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/experts/:id",
    method: "PATCH",
    url: `/v1/admin/experts/${ABSENT_ID}`,
    payload: {},
  },
  // 012 EARS-5 (#1287) — the publish completeness gate on the expert entity.
  // Same floor as the project one above, and for the same reason: the refusal
  // has to come from authz, not from the completeness verdict.
  {
    endpoint: "POST /v1/admin/experts/:id/publish",
    method: "POST",
    url: `/v1/admin/experts/${ABSENT_ID}/publish`,
    payload: {},
  },
  // 012 EARS-13/14 (#1295) — the expert retire/restore pair and its preview: the
  // same floor as the project one above.
  {
    endpoint: "GET /v1/admin/experts/:id/lifecycle-impact",
    method: "GET",
    url: `/v1/admin/experts/${ABSENT_ID}/lifecycle-impact?transition=retire`,
  },
  {
    endpoint: "POST /v1/admin/experts/:id/retire",
    method: "POST",
    url: `/v1/admin/experts/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/experts/:id/restore",
    method: "POST",
    url: `/v1/admin/experts/${ABSENT_ID}/restore`,
    payload: {},
  },
  // 012 EARS-3 (#1285) — the curated direction authoring surface. Same floor as its
  // siblings: the `platform_admin` guard answers before validation, so an
  // unauthenticated caller cannot tell an absent direction from an existing one.
  {
    endpoint: "GET /v1/admin/directions",
    method: "GET",
    url: "/v1/admin/directions",
  },
  {
    endpoint: "GET /v1/admin/directions/:id",
    method: "GET",
    url: `/v1/admin/directions/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/directions",
    method: "POST",
    url: "/v1/admin/directions",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/directions/:id",
    method: "PATCH",
    url: `/v1/admin/directions/${ABSENT_ID}`,
    payload: {},
  },
  // 012 EARS-13/14 (§3.1) on the direction entity (#1483) — the publish and the
  // two impact-gated transitions. The preview is on the floor for the same
  // reason the transitions are: it names the rows a retirement would withdraw,
  // so answering it to an anonymous caller would leak the book's shape.
  {
    endpoint: "POST /v1/admin/directions/:id/publish",
    method: "POST",
    url: `/v1/admin/directions/${ABSENT_ID}/publish`,
    payload: {},
  },
  {
    endpoint: "GET /v1/admin/directions/:id/lifecycle-impact",
    method: "GET",
    url: `/v1/admin/directions/${ABSENT_ID}/lifecycle-impact?transition=retire`,
  },
  {
    endpoint: "POST /v1/admin/directions/:id/retire",
    method: "POST",
    url: `/v1/admin/directions/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/directions/:id/restore",
    method: "POST",
    url: `/v1/admin/directions/${ABSENT_ID}/restore`,
    payload: {},
  },
  // ADR-0016 §5 (#1483) — the two managed-relation curation surfaces the 017
  // targeting reads. Same floor as their taxonomy siblings: the `platform_admin`
  // guard answers before validation, so an anonymous caller cannot tell an
  // absent link or edge from a real one.
  {
    endpoint: "GET /v1/admin/direction-specialties",
    method: "GET",
    url: "/v1/admin/direction-specialties",
  },
  {
    endpoint: "GET /v1/admin/direction-specialties/:id",
    method: "GET",
    url: `/v1/admin/direction-specialties/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/direction-specialties",
    method: "POST",
    url: "/v1/admin/direction-specialties",
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/direction-specialties/:id/retire",
    method: "POST",
    url: `/v1/admin/direction-specialties/${ABSENT_ID}/retire`,
  },
  {
    endpoint: "POST /v1/admin/direction-specialties/:id/restore",
    method: "POST",
    url: `/v1/admin/direction-specialties/${ABSENT_ID}/restore`,
  },
  {
    endpoint: "GET /v1/admin/direction-adjacency",
    method: "GET",
    url: "/v1/admin/direction-adjacency",
  },
  {
    endpoint: "GET /v1/admin/direction-adjacency/:id",
    method: "GET",
    url: `/v1/admin/direction-adjacency/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/direction-adjacency",
    method: "POST",
    url: "/v1/admin/direction-adjacency",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/direction-adjacency/:id",
    method: "PATCH",
    url: `/v1/admin/direction-adjacency/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/direction-adjacency/:id/retire",
    method: "POST",
    url: `/v1/admin/direction-adjacency/${ABSENT_ID}/retire`,
  },
  {
    endpoint: "POST /v1/admin/direction-adjacency/:id/restore",
    method: "POST",
    url: `/v1/admin/direction-adjacency/${ABSENT_ID}/restore`,
  },
  // 012 EARS-4 (#1286) — the descriptive partner authoring surface. Same floor as
  // its siblings: the `platform_admin` guard refuses before validation,
  // idempotency or the logo upload, so an unfielded request never reaches the
  // handler and an anonymous caller cannot tell an absent partner from a real one.
  {
    endpoint: "GET /v1/admin/organisations",
    method: "GET",
    url: "/v1/admin/organisations",
  },
  // 032 EARS-10 (#3495) — refused before the query can say what exists.
  {
    endpoint: "GET /v1/admin/organisations/similar",
    method: "GET",
    url: "/v1/admin/organisations/similar?title=x",
  },
  {
    endpoint: "GET /v1/admin/organisations/:id",
    method: "GET",
    url: `/v1/admin/organisations/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/organisations",
    method: "POST",
    url: "/v1/admin/organisations",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/organisations/:id",
    method: "PATCH",
    url: `/v1/admin/organisations/${ABSENT_ID}`,
    payload: {},
  },
  // 012 EARS-5 (#1287) — the publish completeness gate on the partner entity.
  // Same floor as its project and expert counterparts.
  {
    endpoint: "POST /v1/admin/organisations/:id/publish",
    method: "POST",
    url: `/v1/admin/organisations/${ABSENT_ID}/publish`,
    payload: {},
  },
  // 032 EARS-7/EARS-8 (#3493) — the lifecycle-impact preview and its two
  // confirmations: refused before the preview or the token can say anything.
  {
    endpoint: "GET /v1/admin/organisations/:id/lifecycle-impact",
    method: "GET",
    url: `/v1/admin/organisations/${ABSENT_ID}/lifecycle-impact?transition=retire`,
  },
  {
    endpoint: "POST /v1/admin/organisations/:id/retire",
    method: "POST",
    url: `/v1/admin/organisations/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/organisations/:id/restore",
    method: "POST",
    url: `/v1/admin/organisations/${ABSENT_ID}/restore`,
    payload: {},
  },
  // 032 EARS-3/EARS-13 (#3492) — the organisation-role reference book. Same
  // floor as the organisation entity: refused before validation, idempotency
  // or If-Match.
  {
    endpoint: "GET /v1/admin/organisation-roles",
    method: "GET",
    url: "/v1/admin/organisation-roles",
  },
  {
    endpoint: "POST /v1/admin/organisation-roles",
    method: "POST",
    url: "/v1/admin/organisation-roles",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/organisation-roles/:id",
    method: "PATCH",
    url: `/v1/admin/organisation-roles/${ABSENT_ID}`,
    payload: {},
  },
  // 032 EARS-4 (#3493) — role retire / restore.
  {
    endpoint: "POST /v1/admin/organisation-roles/:id/retire",
    method: "POST",
    url: `/v1/admin/organisation-roles/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/organisation-roles/:id/restore",
    method: "POST",
    url: `/v1/admin/organisation-roles/${ABSENT_ID}/restore`,
    payload: {},
  },
  // 033 EARS-13…EARS-17, EARS-20 (#4030) — the admin application queue. Same
  // floor as every admin entity: refused before validation, idempotency or
  // If-Match.
  {
    endpoint: "GET /v1/admin/applications",
    method: "GET",
    url: "/v1/admin/applications",
  },
  {
    endpoint: "GET /v1/admin/applications/:id",
    method: "GET",
    url: `/v1/admin/applications/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/applications/:id/status",
    method: "POST",
    url: `/v1/admin/applications/${ABSENT_ID}/status`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/applications/:id/notes",
    method: "POST",
    url: `/v1/admin/applications/${ABSENT_ID}/notes`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/applications/:id/erase-personal-data",
    method: "POST",
    url: `/v1/admin/applications/${ABSENT_ID}/erase-personal-data`,
    payload: {},
  },
  // 030 EARS-2/EARS-3/EARS-18 (#3503) — a project's result set and the
  // output-kind reference book. Same floor as the project entity: refused
  // before validation, idempotency or If-Match.
  {
    endpoint: "GET /v1/admin/projects/:id/results",
    method: "GET",
    url: `/v1/admin/projects/${ABSENT_ID}/results`,
  },
  {
    endpoint: "PUT /v1/admin/projects/:id/results",
    method: "PUT",
    url: `/v1/admin/projects/${ABSENT_ID}/results`,
    payload: {},
  },
  // 030 EARS-5/EARS-18 (#3504) — «Порядок показа»: the order read and save.
  {
    endpoint: "GET /v1/admin/projects/order",
    method: "GET",
    url: "/v1/admin/projects/order",
  },
  {
    endpoint: "PUT /v1/admin/projects/order",
    method: "PUT",
    url: "/v1/admin/projects/order",
    payload: {},
  },
  {
    endpoint: "GET /v1/admin/project-output-kinds",
    method: "GET",
    url: "/v1/admin/project-output-kinds",
  },
  {
    endpoint: "POST /v1/admin/project-output-kinds",
    method: "POST",
    url: "/v1/admin/project-output-kinds",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/project-output-kinds/:id",
    method: "PATCH",
    url: `/v1/admin/project-output-kinds/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/project-output-kinds/:id/retire",
    method: "POST",
    url: `/v1/admin/project-output-kinds/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/project-output-kinds/:id/restore",
    method: "POST",
    url: `/v1/admin/project-output-kinds/${ABSENT_ID}/restore`,
    payload: {},
  },
  // 012 EARS-7/EARS-16 (#1289) — the explicit expert↔event link. A JOIN leaks
  // MORE than an entity if its floor is soft: an anonymous 404-vs-409 difference
  // would disclose which legacy speaker of which event is already matched. The
  // guard therefore answers before validation, before the Idempotency-Key check
  // and before the If-Match check, exactly as it does for the four entities.
  {
    endpoint: "GET /v1/admin/event-experts",
    method: "GET",
    url: "/v1/admin/event-experts",
  },
  {
    endpoint: "GET /v1/admin/event-experts/:id",
    method: "GET",
    url: `/v1/admin/event-experts/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/event-experts",
    method: "POST",
    url: "/v1/admin/event-experts",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/event-experts/:id",
    method: "PATCH",
    url: `/v1/admin/event-experts/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/event-experts/:id/retire",
    method: "POST",
    url: `/v1/admin/event-experts/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/event-experts/:id/restore",
    method: "POST",
    url: `/v1/admin/event-experts/${ABSENT_ID}/restore`,
    payload: {},
  },
  // 012 EARS-6 (#1288) — the event↔project relationship surface. The floor
  // matters MORE here than on the entity verticals, not less: the two lifecycle
  // routes answer 428 when the `Lifecycle-Impact-Token` is missing, so without
  // the guard firing first an anonymous caller could read a protocol answer off
  // a relationship it may not know exists. There is no PATCH row because there
  // is no PATCH route — the join carries no mutable attribute.
  {
    endpoint: "GET /v1/admin/event-projects",
    method: "GET",
    url: "/v1/admin/event-projects",
  },
  {
    endpoint: "GET /v1/admin/event-projects/:id",
    method: "GET",
    url: `/v1/admin/event-projects/${ABSENT_ID}`,
  },
  {
    endpoint: "GET /v1/admin/event-projects/:id/lifecycle-impact",
    method: "GET",
    url: `/v1/admin/event-projects/${ABSENT_ID}/lifecycle-impact?transition=retire`,
  },
  {
    endpoint: "POST /v1/admin/event-projects",
    method: "POST",
    url: "/v1/admin/event-projects",
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/event-projects/:id/retire",
    method: "POST",
    url: `/v1/admin/event-projects/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/event-projects/:id/restore",
    method: "POST",
    url: `/v1/admin/event-projects/${ABSENT_ID}/restore`,
    payload: {},
  },
  // 012 EARS-11 (#1293) — the event↔topic curation surface. Same reasoning as
  // the event↔project block above: the lifecycle routes answer 428 on a missing
  // `Lifecycle-Impact-Token`, so the guard has to refuse first or an anonymous
  // caller reads a protocol answer off a relationship it may not know exists.
  // No PATCH row — the join carries no mutable attribute.
  {
    endpoint: "GET /v1/admin/event-directions",
    method: "GET",
    url: "/v1/admin/event-directions",
  },
  {
    endpoint: "GET /v1/admin/event-directions/:id",
    method: "GET",
    url: `/v1/admin/event-directions/${ABSENT_ID}`,
  },
  {
    endpoint: "GET /v1/admin/event-directions/:id/lifecycle-impact",
    method: "GET",
    url: `/v1/admin/event-directions/${ABSENT_ID}/lifecycle-impact?transition=retire`,
  },
  {
    endpoint: "POST /v1/admin/event-directions",
    method: "POST",
    url: "/v1/admin/event-directions",
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/event-directions/:id/retire",
    method: "POST",
    url: `/v1/admin/event-directions/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/event-directions/:id/restore",
    method: "POST",
    url: `/v1/admin/event-directions/${ABSENT_ID}/restore`,
    payload: {},
  },
  // 012 EARS-25…28 (#2509) — the event-kind dictionary, the same authoring +
  // lifecycle shape as directions; the lifecycle routes answer 428 on a missing
  // token, so the guard has to refuse first.
  {
    endpoint: "GET /v1/admin/event-kinds",
    method: "GET",
    url: "/v1/admin/event-kinds",
  },
  {
    endpoint: "GET /v1/admin/event-kinds/:id",
    method: "GET",
    url: `/v1/admin/event-kinds/${ABSENT_ID}`,
  },
  {
    endpoint: "GET /v1/admin/event-kinds/:id/lifecycle-impact",
    method: "GET",
    url: `/v1/admin/event-kinds/${ABSENT_ID}/lifecycle-impact?transition=retire`,
  },
  {
    endpoint: "POST /v1/admin/event-kinds",
    method: "POST",
    url: "/v1/admin/event-kinds",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/event-kinds/:id",
    method: "PATCH",
    url: `/v1/admin/event-kinds/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/event-kinds/:id/publish",
    method: "POST",
    url: `/v1/admin/event-kinds/${ABSENT_ID}/publish`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/event-kinds/:id/retire",
    method: "POST",
    url: `/v1/admin/event-kinds/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/event-kinds/:id/restore",
    method: "POST",
    url: `/v1/admin/event-kinds/${ABSENT_ID}/restore`,
    payload: {},
  },
  // 012 EARS-9 (#1291) — the project↔expert relationship surface, curator seat
  // included. `replace-curator` hangs off `/projects/:id` rather than off a
  // relation because the invariant it preserves belongs to the project; that
  // makes it the one route on this join an anonymous caller could mistake for a
  // project read, so it is listed explicitly instead of being covered "by the
  // projects rows". A soft floor here would leak, through the 404/409/412
  // difference, whether a given project already has a curator.
  {
    endpoint: "GET /v1/admin/project-experts",
    method: "GET",
    url: "/v1/admin/project-experts",
  },
  {
    endpoint: "GET /v1/admin/project-experts/:id",
    method: "GET",
    url: `/v1/admin/project-experts/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/project-experts",
    method: "POST",
    url: "/v1/admin/project-experts",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/project-experts/:id",
    method: "PATCH",
    url: `/v1/admin/project-experts/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/project-experts/:id/retire",
    method: "POST",
    url: `/v1/admin/project-experts/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/project-experts/:id/restore",
    method: "POST",
    url: `/v1/admin/project-experts/${ABSENT_ID}/restore`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/projects/:id/replace-curator",
    method: "POST",
    url: `/v1/admin/projects/${ABSENT_ID}/replace-curator`,
    payload: {},
  },
  // 012 EARS-10 (#1292) — the project↔partner relationship surface. `isPrimary`
  // is commercially sensitive in a way the other joins are not: which sponsor is
  // THE primary partner of a project is exactly the fact a soft floor would let
  // an anonymous caller probe through the 409-vs-404 difference on a PATCH.
  {
    endpoint: "GET /v1/admin/project-partners",
    method: "GET",
    url: "/v1/admin/project-partners",
  },
  {
    endpoint: "GET /v1/admin/project-partners/:id",
    method: "GET",
    url: `/v1/admin/project-partners/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/project-partners",
    method: "POST",
    url: "/v1/admin/project-partners",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/project-partners/:id",
    method: "PATCH",
    url: `/v1/admin/project-partners/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "GET /v1/admin/project-partners/:id/lifecycle-impact",
    method: "GET",
    url: `/v1/admin/project-partners/${ABSENT_ID}/lifecycle-impact?transition=retire`,
  },
  {
    endpoint: "POST /v1/admin/project-partners/:id/retire",
    method: "POST",
    url: `/v1/admin/project-partners/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/project-partners/:id/restore",
    method: "POST",
    url: `/v1/admin/project-partners/${ABSENT_ID}/restore`,
    payload: {},
  },
  // ADR-0016 design §2.17 (#4609) — the event↔partner links mirror the
  // project↔partner surface above on the same raised floor: which sponsor is an
  // event's primary partner is the same commercially sensitive fact.
  {
    endpoint: "GET /v1/admin/event-partners",
    method: "GET",
    url: "/v1/admin/event-partners",
  },
  {
    endpoint: "GET /v1/admin/event-partners/:id",
    method: "GET",
    url: `/v1/admin/event-partners/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/event-partners",
    method: "POST",
    url: "/v1/admin/event-partners",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/event-partners/:id",
    method: "PATCH",
    url: `/v1/admin/event-partners/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "GET /v1/admin/event-partners/:id/lifecycle-impact",
    method: "GET",
    url: `/v1/admin/event-partners/${ABSENT_ID}/lifecycle-impact?transition=retire`,
  },
  {
    endpoint: "POST /v1/admin/event-partners/:id/retire",
    method: "POST",
    url: `/v1/admin/event-partners/${ABSENT_ID}/retire`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/event-partners/:id/restore",
    method: "POST",
    url: `/v1/admin/event-partners/${ABSENT_ID}/restore`,
    payload: {},
  },
  {
    endpoint: "GET /v1/admin/partnership-levels",
    method: "GET",
    url: "/v1/admin/partnership-levels",
  },
  // 014 EARS-1/EARS-2/EARS-17 (#1339) — the recording routes hang under an event
  // path but are their own aggregate, and they sit on the same raised floor: the
  // guard refuses before the Idempotency-Key check, so a keyless anonymous
  // request is answered by authz, never by the protocol preamble.
  {
    endpoint: "GET /v1/admin/events/:eventId/recordings",
    method: "GET",
    url: `/v1/admin/events/${ABSENT_ID}/recordings`,
  },
  {
    endpoint: "POST /v1/admin/events/:eventId/recordings",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/recordings`,
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/events/:eventId/recordings/:recordingId",
    method: "PATCH",
    url: `/v1/admin/events/${ABSENT_ID}/recordings/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/events/:eventId/recordings/:recordingId/:command",
    method: "POST",
    url: `/v1/admin/events/${ABSENT_ID}/recordings/${ABSENT_ID}/publish`,
    payload: {},
  },
  // 048 EARS-8 (#3512) — the «Материалы» authoring surface, platform_admin only
  // on the same raised floor: the guard refuses before validation, the
  // Idempotency-Key / If-Match preamble or the cover upload, so an unfielded
  // request is answered by authz, never by the protocol.
  {
    endpoint: "GET /v1/admin/materials",
    method: "GET",
    url: "/v1/admin/materials",
  },
  {
    endpoint: "GET /v1/admin/materials/:id",
    method: "GET",
    url: `/v1/admin/materials/${ABSENT_ID}`,
  },
  {
    endpoint: "POST /v1/admin/materials",
    method: "POST",
    url: "/v1/admin/materials",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/materials/:id",
    method: "PATCH",
    url: `/v1/admin/materials/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/materials/:id/publish",
    method: "POST",
    url: `/v1/admin/materials/${ABSENT_ID}/publish`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/materials/:id/unpublish",
    method: "POST",
    url: `/v1/admin/materials/${ABSENT_ID}/unpublish`,
    payload: {},
  },
  // 048 EARS-20..23 (#3993) — the feed-sources admin, platform_admin only on
  // the same raised floor. The source id names no source and the bodies are
  // empty, so an admitted principal gets a 400/404/428 and nothing is stored.
  {
    endpoint: "GET /v1/admin/feed-sources",
    method: "GET",
    url: "/v1/admin/feed-sources",
  },
  {
    endpoint: "POST /v1/admin/feed-sources",
    method: "POST",
    url: "/v1/admin/feed-sources",
    payload: {},
  },
  {
    endpoint: "PATCH /v1/admin/feed-sources/:id",
    method: "PATCH",
    url: `/v1/admin/feed-sources/${ABSENT_ID}`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/feed-sources/:id/disable",
    method: "POST",
    url: `/v1/admin/feed-sources/${ABSENT_ID}/disable`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/feed-sources/:id/enable",
    method: "POST",
    url: `/v1/admin/feed-sources/${ABSENT_ID}/enable`,
    payload: {},
  },
  // 048 EARS-32 (#3996) — «Публикации», hide and unhide on the same floor;
  // the ids name nothing, so an admitted principal gets a 404/428.
  {
    endpoint: "GET /v1/admin/feed-sources/:id/entries",
    method: "GET",
    url: `/v1/admin/feed-sources/${ABSENT_ID}/entries`,
  },
  {
    endpoint: "POST /v1/admin/feed-entries/:id/hide",
    method: "POST",
    url: `/v1/admin/feed-entries/${ABSENT_ID}/hide`,
    payload: {},
  },
  {
    endpoint: "POST /v1/admin/feed-entries/:id/unhide",
    method: "POST",
    url: `/v1/admin/feed-entries/${ABSENT_ID}/unhide`,
    payload: {},
  },
  // 025 EARS-25 (#3808) — publishing a rule version. The rule id names no rule
  // and the body is empty, so an admitted principal gets a 404/422 and no
  // version is ever stored by this suite.
  {
    endpoint: "POST /v1/admin/points/rules/:ruleId/versions",
    method: "POST",
    url: "/v1/admin/points/rules/floor-absent-rule/versions",
    payload: {},
  },
  // 025 EARS-26 (#3810) — pricing an item. The body is empty, so an admitted
  // principal gets a 400 and no price is ever stored by this suite.
  {
    endpoint: "PUT /v1/admin/points/prices/:itemRef",
    method: "PUT",
    url: "/v1/admin/points/prices/event:floor-absent-item",
    payload: {},
  },
  // 025 EARS-45 (#3841) — the admin read API. Reads only; the journal names a
  // person no row belongs to, so an admitted principal reads an empty page.
  {
    endpoint: "GET /v1/admin/points/fact-types",
    method: "GET",
    url: "/v1/admin/points/fact-types",
  },
  {
    endpoint: "GET /v1/admin/points/rules",
    method: "GET",
    url: "/v1/admin/points/rules",
  },
  {
    endpoint: "GET /v1/admin/points/facts",
    method: "GET",
    url: `/v1/admin/points/facts?personId=${ABSENT_ID}`,
  },
  // 025 EARS-43 (#3840) — the starter-bonus run. The body is empty, so an
  // admitted principal gets a 400 and no run ever starts from this suite.
  {
    endpoint: "POST /v1/admin/points/starter-bonus",
    method: "POST",
    url: "/v1/admin/points/starter-bonus",
    payload: {},
  },
  // 024 EARS-28/29 (#4011) — the learning admin API. Reads name absent ids;
  // every write carries no Idempotency-Key, so an admitted principal gets a
  // 428 (or a 404 for an absent id) and nothing is ever stored by this suite.
  ...(
    [
      ["GET", "/v1/admin/learning/schools", "/v1/admin/learning/schools"],
      ["POST", "/v1/admin/learning/schools", "/v1/admin/learning/schools"],
      [
        "GET",
        "/v1/admin/learning/schools/:id",
        `/v1/admin/learning/schools/${ABSENT_ID}`,
      ],
      // 023 EARS-26/27 (#4018) — the school card's edit, publication and course order.
      [
        "PATCH",
        "/v1/admin/learning/schools/:id",
        `/v1/admin/learning/schools/${ABSENT_ID}`,
      ],
      [
        "POST",
        "/v1/admin/learning/schools/:id/publish",
        `/v1/admin/learning/schools/${ABSENT_ID}/publish`,
      ],
      [
        "POST",
        "/v1/admin/learning/schools/:id/unpublish",
        `/v1/admin/learning/schools/${ABSENT_ID}/unpublish`,
      ],
      [
        "PUT",
        "/v1/admin/learning/schools/:id/course-order",
        `/v1/admin/learning/schools/${ABSENT_ID}/course-order`,
      ],
      ["GET", "/v1/admin/learning/courses", "/v1/admin/learning/courses"],
      ["POST", "/v1/admin/learning/courses", "/v1/admin/learning/courses"],
      [
        "GET",
        "/v1/admin/learning/courses/:id",
        `/v1/admin/learning/courses/${ABSENT_ID}`,
      ],
      // 023 EARS-27 (#4018) — the course card's edit and module order.
      [
        "PATCH",
        "/v1/admin/learning/courses/:id",
        `/v1/admin/learning/courses/${ABSENT_ID}`,
      ],
      [
        "PUT",
        "/v1/admin/learning/courses/:id/module-order",
        `/v1/admin/learning/courses/${ABSENT_ID}/module-order`,
      ],
      [
        "POST",
        "/v1/admin/learning/courses/:id/publish",
        `/v1/admin/learning/courses/${ABSENT_ID}/publish`,
      ],
      [
        "POST",
        "/v1/admin/learning/courses/:id/unpublish",
        `/v1/admin/learning/courses/${ABSENT_ID}/unpublish`,
      ],
      ["POST", "/v1/admin/learning/modules", "/v1/admin/learning/modules"],
      // 023 EARS-27 (#4018) — the module's rename.
      [
        "PATCH",
        "/v1/admin/learning/modules/:id",
        `/v1/admin/learning/modules/${ABSENT_ID}`,
      ],
      ["POST", "/v1/admin/learning/lessons", "/v1/admin/learning/lessons"],
      [
        "GET",
        "/v1/admin/learning/lessons/:id",
        `/v1/admin/learning/lessons/${ABSENT_ID}`,
      ],
      [
        "PATCH",
        "/v1/admin/learning/lessons/:id",
        `/v1/admin/learning/lessons/${ABSENT_ID}`,
      ],
      // 023 EARS-16 (#4022) — who asked a school for a mentor.
      [
        "GET",
        "/v1/admin/learning/schools/:id/mentoring-requests",
        `/v1/admin/learning/schools/${ABSENT_ID}/mentoring-requests`,
      ],
      // 023 EARS-19 (#4021) — the moderation of the graduate reviews.
      ["GET", "/v1/admin/learning/reviews", "/v1/admin/learning/reviews"],
      [
        "POST",
        "/v1/admin/learning/reviews/:id/publish",
        `/v1/admin/learning/reviews/${ABSENT_ID}/publish`,
      ],
      [
        "POST",
        "/v1/admin/learning/reviews/:id/reject",
        `/v1/admin/learning/reviews/${ABSENT_ID}/reject`,
      ],
      // 024 EARS-28 (#4013) — the feedback on the lesson's partner materials.
      [
        "GET",
        "/v1/admin/learning/lessons/:id/feedback",
        `/v1/admin/learning/lessons/${ABSENT_ID}/feedback`,
      ],
      [
        "POST",
        "/v1/admin/learning/lessons/:id/publish",
        `/v1/admin/learning/lessons/${ABSENT_ID}/publish`,
      ],
      [
        "POST",
        "/v1/admin/learning/lessons/:id/unpublish",
        `/v1/admin/learning/lessons/${ABSENT_ID}/unpublish`,
      ],
      [
        "PUT",
        "/v1/admin/learning/lessons/:id/step-order",
        `/v1/admin/learning/lessons/${ABSENT_ID}/step-order`,
      ],
      // 024 EARS-20 (#4014) — the test-out test of a lesson.
      [
        "PUT",
        "/v1/admin/learning/lessons/:id/test-out",
        `/v1/admin/learning/lessons/${ABSENT_ID}/test-out`,
      ],
      [
        "DELETE",
        "/v1/admin/learning/lessons/:id/test-out",
        `/v1/admin/learning/lessons/${ABSENT_ID}/test-out`,
      ],
      // 024 EARS-57, EARS-61, EARS-65 (#4839, #4880) — the events of a lesson.
      [
        "POST",
        "/v1/admin/learning/lessons/:id/events",
        `/v1/admin/learning/lessons/${ABSENT_ID}/events`,
      ],
      [
        "POST",
        "/v1/admin/learning/lessons/:id/events/preview",
        `/v1/admin/learning/lessons/${ABSENT_ID}/events/preview`,
      ],
      [
        "PATCH",
        "/v1/admin/learning/lesson-events/:id",
        `/v1/admin/learning/lesson-events/${ABSENT_ID}`,
      ],
      [
        "POST",
        "/v1/admin/learning/lesson-events/:id/marks",
        `/v1/admin/learning/lesson-events/${ABSENT_ID}/marks`,
      ],
      [
        "PUT",
        "/v1/admin/learning/lessons/:id/event-order",
        `/v1/admin/learning/lessons/${ABSENT_ID}/event-order`,
      ],
      [
        "DELETE",
        "/v1/admin/learning/lesson-events/:id",
        `/v1/admin/learning/lesson-events/${ABSENT_ID}`,
      ],
      ["POST", "/v1/admin/learning/steps", "/v1/admin/learning/steps"],
      [
        "PATCH",
        "/v1/admin/learning/steps/:id",
        `/v1/admin/learning/steps/${ABSENT_ID}`,
      ],
      [
        "DELETE",
        "/v1/admin/learning/steps/:id",
        `/v1/admin/learning/steps/${ABSENT_ID}`,
      ],
      [
        "PUT",
        "/v1/admin/learning/steps/:id/source",
        `/v1/admin/learning/steps/${ABSENT_ID}/source`,
      ],
      // 024 EARS-35 (#4517) — an interactive series part's 006 source.
      [
        "PUT",
        "/v1/admin/learning/steps/:id/parts/:partId/source",
        `/v1/admin/learning/steps/${ABSENT_ID}/parts/${ABSENT_ID}/source`,
      ],
      [
        "PUT",
        "/v1/admin/learning/steps/:id/media",
        `/v1/admin/learning/steps/${ABSENT_ID}/media`,
      ],
      // 024 EARS-32 (#4272) — an image-choice question's image.
      [
        "PUT",
        "/v1/admin/learning/questions/:id/media",
        `/v1/admin/learning/questions/${ABSENT_ID}/media`,
      ],
      // 024 EARS-2 (#4013) — a microlearning card's illustration: set and take off.
      [
        "PUT",
        "/v1/admin/learning/steps/:id/cards/:cardId/image",
        `/v1/admin/learning/steps/${ABSENT_ID}/cards/${ABSENT_ID}/image`,
      ],
      [
        "DELETE",
        "/v1/admin/learning/steps/:id/cards/:cardId/image",
        `/v1/admin/learning/steps/${ABSENT_ID}/cards/${ABSENT_ID}/image`,
      ],
      // 024 EARS-45/46/47 (#4574) — a lesson video's Kinescope upload:
      // start, complete, and «Отправить заново».
      [
        "POST",
        "/v1/admin/learning/steps/:id/video-uploads",
        `/v1/admin/learning/steps/${ABSENT_ID}/video-uploads`,
      ],
      [
        "POST",
        "/v1/admin/learning/video-uploads/:id/complete",
        `/v1/admin/learning/video-uploads/${ABSENT_ID}/complete`,
      ],
      [
        "POST",
        "/v1/admin/learning/video-uploads/:id/resend",
        `/v1/admin/learning/video-uploads/${ABSENT_ID}/resend`,
      ],
      ["GET", "/v1/admin/learning/presets", "/v1/admin/learning/presets"],
      // 024 EARS-9/30 (#4012) — one preset's read and edit.
      [
        "GET",
        "/v1/admin/learning/presets/:id",
        `/v1/admin/learning/presets/${ABSENT_ID}`,
      ],
      [
        "PUT",
        "/v1/admin/learning/presets/:id",
        `/v1/admin/learning/presets/${ABSENT_ID}`,
      ],
      [
        "GET",
        "/v1/admin/learning/rules/:scopeKind/:scopeId",
        `/v1/admin/learning/rules/course/${ABSENT_ID}`,
      ],
      [
        "PUT",
        "/v1/admin/learning/rules/:scopeKind/:scopeId",
        `/v1/admin/learning/rules/course/${ABSENT_ID}`,
      ],
      // 024 EARS-31 (#4012) — the rule-change preview.
      [
        "POST",
        "/v1/admin/learning/rules/:scopeKind/:scopeId/preview",
        `/v1/admin/learning/rules/course/${ABSENT_ID}/preview`,
      ],
      [
        "POST",
        "/v1/admin/learning/rules/:scopeKind/:scopeId/apply-preset",
        `/v1/admin/learning/rules/course/${ABSENT_ID}/apply-preset`,
      ],
    ] as const
  ).map(([method, path, url]) => ({
    endpoint: `${method} ${path}`,
    method,
    url,
    ...(method === "GET" || method === "DELETE" ? {} : { payload: {} }),
  })),
];

/** An authz refusal — never a 2xx, never a partially-served admin answer. */
function expectRefused(statusCode: number, endpoint: string): void {
  expect(
    [401, 403],
    `${endpoint} answered ${statusCode} to a principal that does not meet the EARS-11 floor — a role without a verified second factor is refused, never silently downgraded or partially served`,
  ).toContain(statusCode);
}

/**
 * 011 Verification row 11 — EARS-11, the raised endpoint-authz floor.
 *
 * Two halves, and both are load-bearing:
 *
 * 1. **Classification** — read off the SAME `@Authz` metadata the runtime guard
 *    and the generated matrix read (there is no second source to drift), asserted
 *    table-driven over the **discovered** route set rather than a hand-kept list,
 *    so a new admin route cannot escape the floor by never being added here.
 * 2. **Enforcement** — the classification is not the protection. A
 *    `platform_admin` session lacking a verified factor is driven against every
 *    admin route and must be refused on **all** of them: no read-only fallback,
 *    no partial data. A "safe subset" would be exactly the silent policy
 *    exception AGENTS.md §6 forbids.
 *
 * `mfa: true` is an invariant of {@link AdminSessionRecord} — no production code
 * path writes `false`, and the type says so. The refusal branch is therefore
 * defensive, and the only way to exercise it is to manufacture the record the
 * type forbids: that is the point of the cast below, not a shortcut around it.
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "011 EARS-11 — admin endpoint-authz floor (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let fake: FakeIdpClient;
    let sessions: AdminSessionStore;
    let scanned: MatrixRow[];
    let violations: string[];
    const consent = [{ purpose: "tos", version: "2026-01" }];
    const password = "Aa1!ufficiently-long-pw";
    const createdEmails: string[] = [];

    function uniqueEmail(prefix: string): string {
      const email = `ears11-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      return email;
    }

    async function registerUser(prefix: string): Promise<{
      email: string;
      sub: string;
    }> {
      return registerUniqueFakeUserFixture({
        app,
        pool,
        fake,
        nextEmail: () => uniqueEmail(prefix),
        password,
        consent,
      });
    }

    async function registerAdmin(
      prefix: string,
      extraRoles: readonly string[] = [],
    ): Promise<{
      email: string;
      sub: string;
    }> {
      const identity = await registerUser(prefix);
      await fake.grantProjectRole(
        identity.sub,
        extraRoles.length > 0
          ? ["platform_admin", ...extraRoles]
          : "platform_admin",
      );
      return identity;
    }

    /**
     * Headers for an established, MFA-verified admin session (the allowed
     * principal), additionally holding `extraRoles` — `superadmin` (049 EARS-3)
     * or `learning_rules_editor` (024 EARS-30, EARS-65) for the rows only they reach.
     */
    async function adminHeadersFor(
      prefix: string,
      extraRoles: readonly string[] = [],
    ): Promise<{
      headers: Record<string, string>;
      sub: string;
    }> {
      const { email, sub } = await registerAdmin(prefix, extraRoles);
      const handle = await establishAdminSession(app, {
        identifier: email,
        password,
      });
      return { headers: handle.headers, sub };
    }

    /**
     * An **enrolled** operator: the full production enrollment arc, so the suite
     * holds the caller's TOTP secret. Only the EARS-13 removal route needs this —
     * its own route-local code check answers the SAME uniform 401 an authz
     * refusal does, so "not 401" cannot prove admission there; an actual 200
     * removal can.
     */
    async function enrolledOperator(): Promise<{
      headers: Record<string, string>;
      secret: string;
    }> {
      const { email } = await registerAdmin("enrolled");
      const login = await app.inject({
        method: "POST",
        url: "/v1/admin/auth/login",
        headers: ADMIN_DEVICE,
        payload: { identifier: email, password },
      });
      expect(login.statusCode).toBe(200);
      const ref = login.cookies.find(
        (c) => c.name === ADMIN_PENDING_COOKIE_NAME,
      )!.value;
      const pendingHeaders = {
        ...ADMIN_DEVICE,
        cookie: `${ADMIN_PENDING_COOKIE_NAME}=${ref}`,
      };

      const start = await app.inject({
        method: "POST",
        url: "/v1/admin/auth/mfa/enroll/start",
        headers: pendingHeaders,
        payload: {},
      });
      expect(start.statusCode).toBe(200);
      const secret = (start.json() as { secret: string }).secret;

      const verified = await app.inject({
        method: "POST",
        url: "/v1/admin/auth/mfa/enroll/verify",
        headers: pendingHeaders,
        payload: { code: totpCode(secret) },
      });
      expect(verified.statusCode).toBe(200);
      const sid = verified.cookies.find(
        (c) => c.name === ADMIN_SESSION_COOKIE_NAME,
      )!.value;
      const csrf = verified.cookies.find(
        (c) => c.name === ADMIN_CSRF_COOKIE_NAME,
      )!.value;
      return {
        secret,
        headers: {
          ...ADMIN_DEVICE,
          cookie: `${ADMIN_SESSION_COOKIE_NAME}=${sid}; ${ADMIN_CSRF_COOKIE_NAME}=${csrf}`,
          [ADMIN_CSRF_HEADER]: csrf,
        },
      };
    }

    /**
     * A `platform_admin` session record carrying the ROLE but not a verified
     * factor — the principal EARS-11 says must be refused everywhere. It is
     * written straight into the store because no production path can produce it
     * (`mfa` is the literal type `true`), which is precisely the invariant under
     * test: the guard re-asserts it defensively instead of trusting it.
     */
    async function roleWithoutMfaHeaders(
      prefix: string,
    ): Promise<Record<string, string>> {
      const { email, sub } = await registerAdmin(prefix);
      const sid = randomUUID();
      const csrfToken = randomUUID();
      const record = {
        sid,
        zitadelSessionId: `zitadel-${sid}`,
        sub,
        identifier: email,
        roles: ["platform_admin"],
        // The manufactured violation. Cast, because the type makes this state
        // unconstructible in production — see the describe-level note.
        mfa: false as unknown as true,
        fingerprint: computeFingerprint({
          userAgent: ADMIN_DEVICE["user-agent"],
          ip: INJECT_IP,
          acceptLanguage: ADMIN_DEVICE["accept-language"],
        }),
        csrfToken,
        expiresAtMs: Date.now() + 60 * 60 * 1000,
      } satisfies AdminSessionRecord;
      await sessions.create(record);
      return {
        ...ADMIN_DEVICE,
        cookie: `${ADMIN_SESSION_COOKIE_NAME}=${sid}; ${ADMIN_CSRF_COOKIE_NAME}=${csrfToken}`,
        [ADMIN_CSRF_HEADER]: csrfToken,
      };
    }

    beforeAll(async () => {
      const moduleRef: TestingModule = await withSignInHost(
        Test.createTestingModule({
          imports: [AppModule],
        })
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue(RELAXED_RATE_LIMIT)
          .overrideProvider(IDP_CLIENT)
          .useValue(new FakeIdpClient()),
      ).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      fake = app.get<FakeIdpClient>(IDP_CLIENT);
      sessions = app.get<AdminSessionStore>(ADMIN_SESSION_STORE);

      // The classification half reads the real router's `@Authz` metadata — the
      // same scan the `endpoint-authz` BLOCK guard and the matrix generator use.
      const scan = await scanRealRouteSet();
      scanned = scan.rows;
      violations = scan.violations;
    }, 60_000);

    afterEach(async () => {
      for (const email of createdEmails.splice(0))
        await deleteUserFixture(pool, "email", email);
    });

    afterAll(async () => {
      await app?.close();
    });

    function adminRows(): MatrixRow[] {
      return scanned.filter((r) => r.endpoint.includes(" /v1/admin/"));
    }

    it("EARS-11.1: the endpoint-authz gate is clean and every admin route is classified — the floor rests on a valid matrix, not on an unchecked one", () => {
      expect(violations).toEqual([]);
      expect(adminRows().length).toBeGreaterThan(0);
    });

    it("EARS-11.2: every admin route that is not a design §9 auth-entry route is classified access: authenticated + required_roles: platform_admin", () => {
      for (const row of adminRows()) {
        const entry = ADMIN_ENTRY_CLASSIFICATION[row.endpoint];
        if (entry) {
          // An entry route is exempt from the floor only in the exact form
          // design §9 records — not merely by being under /v1/admin/auth.
          expect(row.meta.access, row.endpoint).toBe(entry.access);
          expect(row.meta.roles, row.endpoint).toEqual(entry.roles);
          continue;
        }
        expect(row.meta.access, row.endpoint).toBe("authenticated");
        expect(row.meta.roles, row.endpoint).toEqual(
          REGISTRAR_ADMITTED[row.endpoint] ?? ["platform_admin"],
        );
      }
    });

    it("EARS-11.3: the floor route table covers exactly the discovered set — a new admin route cannot escape by never being listed", () => {
      const discovered = adminRows()
        .filter((r) => r.meta.access === "authenticated")
        .map((r) => r.endpoint)
        .sort();
      const listed = FLOOR_ROUTES.map((r) => r.endpoint).sort();
      expect(discovered).toEqual(listed);
    });

    it("EARS-11.4: a platform_admin session WITHOUT a verified second factor is refused on every admin route", async () => {
      const headers = await roleWithoutMfaHeaders("nomfa");
      for (const route of FLOOR_ROUTES) {
        const res = await app.inject({
          method: route.method,
          url: route.url,
          headers,
          ...(route.payload === undefined ? {} : { payload: route.payload }),
        });
        expectRefused(res.statusCode, route.endpoint);
      }
    });

    it("EARS-11.5: a doctor_guest session and an anonymous caller are refused on every admin route", async () => {
      const { email: portalEmail } = await registerUser("doctor");
      const portalSid = await signIn(app, portalEmail, password, {
        device: ADMIN_DEVICE,
      });
      const portalHeaders = {
        ...ADMIN_DEVICE,
        cookie: `${SESSION_COOKIE_NAME}=${portalSid}`,
      };

      for (const route of FLOOR_ROUTES) {
        const withPortal = await app.inject({
          method: route.method,
          url: route.url,
          headers: portalHeaders,
          ...(route.payload === undefined ? {} : { payload: route.payload }),
        });
        expectRefused(
          withPortal.statusCode,
          `${route.endpoint} (doctor_guest)`,
        );

        const anonymous = await app.inject({
          method: route.method,
          url: route.url,
          headers: ADMIN_DEVICE,
          ...(route.payload === undefined ? {} : { payload: route.payload }),
        });
        expectRefused(anonymous.statusCode, `${route.endpoint} (anonymous)`);
      }
    }, 15_000); // Two injections per floor route intentionally exceed Vitest's generic 5 s limit.

    it("EARS-11.6: a platform_admin session WITH a verified second factor passes the floor on every admin route", async () => {
      for (const route of FLOOR_ROUTES) {
        if (route.endpoint === "DELETE /v1/admin/users/:id/mfa") {
          // The one route whose refusal of a WRONG CODE is the same uniform 401
          // an authz refusal is (EARS-13: "no distinct error") — so admission
          // here is proven by a real removal, not by the absence of a status.
          const operator = await enrolledOperator();
          const { sub: targetSub } = await registerAdmin("floortarget");
          fake.setTotpFactor(targetSub, true);
          const removed = await app.inject({
            method: "DELETE",
            url: `/v1/admin/users/${encodeURIComponent(targetSub)}/mfa`,
            headers: operator.headers,
            // The enrollment arc burned the current window's code; a replay of it
            // would be refused, so ask for the next window's.
            payload: {
              code: totpCode(
                operator.secret,
                Date.now() + TOTP_STEP_SECONDS * 1000,
              ),
            },
          });
          expect(
            removed.statusCode,
            `${route.endpoint} refused an MFA-verified platform_admin holding a valid caller code`,
          ).toBe(200);
          continue;
        }
        // A fresh session per route: `logout` consumes the one it is given, so
        // reusing one session would make later routes fail for reasons that are
        // not the floor.
        // A superadministrator for the `[superadmin]` rows (049 EARS-3); a
        // rules editor for the rows only it reaches (024 EARS-30, and EARS-65 for
        // the mark by hand).
        const { headers } = await adminHeadersFor(
          "ok",
          SUPERADMIN_ONLY.has(route.endpoint)
            ? ["superadmin"]
            : RULES_EDITOR_ONLY.has(route.endpoint)
              ? ["learning_rules_editor"]
              : [],
        );
        const res = await app.inject({
          method: route.method,
          url: route.url,
          headers,
          ...(route.payload === undefined ? {} : { payload: route.payload }),
        });
        // The floor is about admission, not about the request being well-formed:
        // a 404 for an absent id or a 400 for an incomplete body means the
        // authorization layer let the principal through, which is the assertion.
        expect(
          [401, 403],
          `${route.endpoint} refused an MFA-verified platform_admin (${res.statusCode}) — the raised floor must admit exactly this principal`,
        ).not.toContain(res.statusCode);
      }
      // Explicit timeout: this case mints a fresh admin session per route, so its
      // runtime scales with the floor table, not with anything it asserts. The
      // 5 s default turns "the table grew" into a timeout that reads like a
      // guard failure; the assertion here is admission, never latency.
    }, 60_000);

    it("EARS-11.7: the 007 admin-events commands keep their shape on the raised floor", () => {
      // The 007-shaped event commands: 014's recording routes (#1339) hang under
      // the same path prefix but are a different feature with its own EARS
      // coverage, and they are asserted by the floor-table rows above.
      // 014 EARS-25's `archive-legacy` / `hide-legacy` ARE counted here — they
      // are lifecycle-transition commands on the LEGACY machine, and while the
      // machine differs the authorization does not: they carry the same 007
      // EARS-8 classification as their `open`/`close`/`hide` siblings, so they
      // must keep that shape too. (`POST /v1/admin/legacy-broadcasts` is the
      // creation entry and hangs off its own path, so it is asserted by the
      // floor-table rows above rather than counted here.)
      // 044 EARS-18's roster read, EARS-35's desk registration, EARS-34's
      // attendance mark and EARS-36/EARS-38's participant card are excluded
      // for the same reason as the recordings routes: they share the path
      // prefix but are a different feature with its own EARS coverage (and its
      // own role set), and the floor-table rows above assert them. 046's
      // congress intake settings and committee routes are excluded likewise, and
      // so are the polls of 052.
      const events = adminRows().filter(
        (r) =>
          r.endpoint.includes(" /v1/admin/events") &&
          !r.endpoint.includes("/recordings") &&
          !r.endpoint.includes("/polls") &&
          !r.endpoint.endsWith("/roster") &&
          !r.endpoint.endsWith("/:idOrSlug/registrations") &&
          !r.endpoint.endsWith("/attendance/:day") &&
          !r.endpoint.endsWith("/registrations/:registrationId") &&
          !r.endpoint.endsWith("/congress-intake-settings") &&
          !r.endpoint.includes("/congress-submissions"),
      );
      // 14 since 007 EARS-17 (#4427) added `CancelEvent` (`:id/cancel`) and
      // 007 EARS-22 (#4432) added `CopyEvent` (`:id/copy`). Both are outside
      // 049 EARS-7's «Director reach», so they stay `platform_admin` alone and
      // fall to the default expectation below.
      // The four of the Kinescope broadcast (007 EARS-29…31, #5234) are in that reach.
      expect(events.length).toBe(19);
      for (const row of events) {
        // 007 EARS-8's classification, unchanged: only the floor beneath it rose.
        expect(row.meta.access, row.endpoint).toBe("authenticated");
        expect(row.meta.roles, row.endpoint).toEqual(
          REGISTRAR_ADMITTED[row.endpoint] ?? ["platform_admin"],
        );
        expect(row.meta.check, row.endpoint).toBe("fast-path");
        expect(row.meta.objectAttrs, row.endpoint).toBeUndefined();
        expect(row.meta.tests, row.endpoint).toContain("EARS-8");
      }
    });

    it("EARS-11.8: the generated matrix carries step_up: false on the EARS-13 factor-removal route — no advertised guard that does not exist", () => {
      const removal = adminRows().find(
        (r) => r.endpoint === "DELETE /v1/admin/users/:id/mfa",
      );
      expect(removal).toBeDefined();
      expect(removal!.meta.stepUp).toBeFalsy();
      expect(removal!.meta.audit).toBe("high-stakes");

      // …and the generated artifact says so too: the matrix is what a reader
      // consults, so a stale file would advertise the wrong posture even with
      // clean metadata behind it.
      const matrix = readFileSync(
        new URL("../../docs/endpoint-authz-matrix.md", import.meta.url),
        "utf8",
      );
      const line = matrix
        .split("\n")
        .find((l) => l.includes("DELETE /v1/admin/users/:id/mfa"));
      expect(
        line,
        "the generated endpoint-authz matrix has no row for the EARS-13 factor-removal route — regenerate it with `pnpm lint:endpoint-authz --generate`",
      ).toBeDefined();
      const columns = line!.split("|").map((c) => c.trim());
      expect(columns).toContain("authenticated");
      expect(columns).toContain("platform_admin");
      // Positional, not membership: `false` / `none` each also appear in other
      // columns, so pin the index. Split on `|` leaves columns[0] empty, so the
      // Nth data column is columns[N]: 6 = step_up, 7 = revalidate, 8 = audit.
      expect(columns[6]).toBe("false");
      // #1304 inserted `revalidate` between step_up and audit. The factor-removal
      // route is deliberately `none`: it carries 011's route-local fresh-TOTP
      // proof, a stronger statement than a window-freshness re-ask, so state that
      // posture positively rather than merely tolerating the new column.
      expect(columns[7]).toBe("none");
      expect(columns[8]).toBe("high-stakes");
    });
  },
);
