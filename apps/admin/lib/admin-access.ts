import type { AdminSessionResponse } from "@ds/schemas";

/**
 * 044 EARS-20 / EARS-38 — what the admin app DRAWS for the signed-in principal,
 * derived from the `GET /v1/admin/auth/session` read (`roles` + `eventGrants`).
 *
 * A projection, never the authority: the server refuses a registrar on every
 * route but its bound event's desk (EARS-19/38), so a link this module hides is
 * still refused if reached directly, and one it draws is still checked on every
 * request. The module only keeps the chrome from offering a registrar sections
 * the server would refuse.
 *
 * - `platform_admin` → the full section set, not limited by any binding (EARS-38:
 *   «Роль платформенного администратора не ограничивается привязкой»), except
 *   «Доступы», which also needs `superadmin` (049 EARS-3). A superadministrator
 *   always also holds `platform_admin`, so there is no superadmin-only state.
 * - only `event-registrar` → exactly the roster of each bound event (the partial
 *   unique index keeps that at one), no events list, no other section of its own;
 *   with no binding row → none.
 * - only `congress-program-committee` (046 EARS-31) → exactly the «Заявки»
 *   (submissions registry) of each bound event — a member may be bound to
 *   several — and no other section of its own; with no binding row → none.
 * - `broadcast_director` without `platform_admin` (049 EARS-8) → «Мероприятия»
 *   alone: the event list, the create form and the event card, never the
 *   event's roster / intake / submissions screens nor any other
 *   working section.
 * - several of these roles → the union, each grant opening only its own role's
 *   screen of its own event.
 * - any staff role, `learning_rules_editor` included → also «Что умеет платформа», the last entry
 *   (051 EARS-1), a grant bound or not. It is never a landing.
 * - an unreadable session (`null`) → nothing: fail closed, like
 *   `readAdminAuthState`.
 */

const PLATFORM_ADMIN = "platform_admin";
const SUPERADMIN = "superadmin";
const EVENT_REGISTRAR = "event-registrar";
const PROGRAM_COMMITTEE = "congress-program-committee";
const BROADCAST_DIRECTOR = "broadcast_director";
/** 024 EARS-30 — signs in to the admin, but has no section of its own. */
const LEARNING_RULES_EDITOR = "learning_rules_editor";
/** Every role the admin sign-in admits; a test holds it to `mfa-policy.ts` of `apps/api`. */
export const STAFF_ROLES = [
  PLATFORM_ADMIN,
  SUPERADMIN,
  EVENT_REGISTRAR,
  PROGRAM_COMMITTEE,
  BROADCAST_DIRECTOR,
  LEARNING_RULES_EDITOR,
];

/** 049 EARS-8 — the director's routes: the event list, create and card. */
const DIRECTOR_PATH = /^\/events(?:\/[^/]+)?\/?$/;

/**
 * 049 EARS-7 / EARS-8 — the Refine resources of the event screens the director
 * reaches (`049-design.md` «Director reach»): the events themselves, the
 * dictionaries the form and panels read, and the event's three link books.
 */
const DIRECTOR_RESOURCES = new Set([
  "events",
  "event-kinds",
  "projects",
  "experts",
  "directions",
  "event-experts",
  "event-projects",
  "event-directions",
]);

const DIRECTOR_NAV: AdminNavItem = {
  href: "/events",
  testId: "nav-events",
  labelKey: "app.nav.events",
};

type EventRef = { eventId: string; eventSlug: string };

/** 049 EARS-3 — «Доступы», the superadministrator's section. */
const STAFF_ACCESS_PATH = "/access";
const STAFF_ACCESS_RESOURCE = "staff-access";

function isStaffAccessPath(pathname: string): boolean {
  return (
    pathname === STAFF_ACCESS_PATH ||
    pathname.startsWith(`${STAFF_ACCESS_PATH}/`)
  );
}

/** 051 EARS-1 — «Что умеет платформа»: static, read-only, for every staff role. */
const CAPABILITIES_PATH = "/capabilities";
const CAPABILITIES_NAV: AdminNavItem = {
  href: CAPABILITIES_PATH,
  testId: "nav-capabilities",
  labelKey: "app.nav.capabilities",
};

export interface AdminAccess {
  /**
   * 051 EARS-1 — any staff role is held. A role with no bound event otherwise
   * yields the same value as an unreadable session.
   */
  readonly staff: boolean;
  /** `platform_admin`: every section, every event — «Доступы» aside. */
  readonly full: boolean;
  /** 049 EARS-3 — `superadmin` (with `full`): «Доступы» too. */
  readonly superadmin: boolean;
  /**
   * 049 EARS-8 — `broadcast_director`: without `full`, the event list, create
   * form and card only.
   */
  readonly director: boolean;
  /** Events whose roster a registrar is bound to — ids and slugs both match. */
  readonly rosterEvents: ReadonlyArray<EventRef>;
  /** 046 EARS-31 — events whose submissions a committee member is bound to. */
  readonly committeeEvents: ReadonlyArray<EventRef>;
}

export interface AdminNavItem {
  href: string;
  testId: string;
  /** RU catalog key (`messages/ru.json`). */
  labelKey: string;
}

/** The platform administrator's sections, in the chrome's reading order. */
export const ADMIN_SECTION_NAV: readonly AdminNavItem[] = [
  { href: "/events", testId: "nav-events", labelKey: "app.nav.events" },
  // 048 EARS-8 (#3512) — the Academy's own materials sit with the events: both
  // are what the storefront publishes, before the books that classify them.
  {
    href: "/materials",
    testId: "nav-materials",
    labelKey: "app.nav.materials",
  },
  { href: "/projects", testId: "nav-projects", labelKey: "app.nav.projects" },
  // 030 EARS-3 / EARS-18 — the output-kind book the project results draw
  // their kinds from sits right beside the projects.
  {
    href: "/project-output-kinds",
    testId: "nav-project-output-kinds",
    labelKey: "app.nav.projectOutputKinds",
  },
  // 024 EARS-28 / EARS-29 (#4011) — courses: lesson composition and the
  // course's rule preset.
  { href: "/learning", testId: "nav-learning", labelKey: "app.nav.learning" },
  { href: "/experts", testId: "nav-experts", labelKey: "app.nav.experts" },
  // 032 EARS-11 (#3492) — «Организации» take the place of «Партнёры», and the
  // role book they draw their roles from sits right beside them.
  {
    href: "/organisations",
    testId: "nav-organisations",
    labelKey: "app.nav.organisations",
  },
  {
    href: "/organisation-roles",
    testId: "nav-organisation-roles",
    labelKey: "app.nav.organisationRoles",
  },
  // 033 EARS-13 (#4030) — the application queue: authors and partners apply
  // here, so it sits right after the books they end up in.
  {
    href: "/applications",
    testId: "nav-applications",
    labelKey: "app.nav.applications",
  },
  // 012 EARS-25 (#2509) — the event-kind dictionary classifies events, so it
  // sits with the event-side books, before directions and their relations.
  {
    href: "/event-kinds",
    testId: "nav-event-kinds",
    labelKey: "app.nav.eventKinds",
  },
  {
    href: "/directions",
    testId: "nav-directions",
    labelKey: "app.nav.directions",
  },
  // The two #1483 relation books sit next to the directions they relate.
  {
    href: "/direction-specialties",
    testId: "nav-direction-specialties",
    labelKey: "app.nav.directionSpecialties",
  },
  {
    href: "/direction-adjacency",
    testId: "nav-direction-adjacency",
    labelKey: "app.nav.directionAdjacency",
  },
  // The Минздрав book (017 EARS-19) closes the row: it is the vocabulary the
  // specialty links are drawn FROM.
  {
    href: "/specialties",
    testId: "nav-specialties",
    labelKey: "app.nav.specialties",
  },
  // 047 EARS-1 — staff access closes the row: it manages who reaches the
  // sections before it. Drawn only for a superadministrator (049 EARS-3).
  { href: STAFF_ACCESS_PATH, testId: "nav-access", labelKey: "app.nav.access" },
];

const NO_ACCESS: AdminAccess = {
  staff: false,
  full: false,
  superadmin: false,
  director: false,
  rosterEvents: [],
  committeeEvents: [],
};

/** The bound events of one coarse role — only when the role itself is held. */
function grantsOf(session: AdminSessionResponse, role: string): EventRef[] {
  if (!session.roles.includes(role)) return [];
  return session.eventGrants
    .filter((grant) => grant.role === role)
    .map(({ eventId, eventSlug }) => ({ eventId, eventSlug }));
}

export function adminAccess(session: AdminSessionResponse | null): AdminAccess {
  if (!session) return NO_ACCESS;
  if (session.roles.includes(PLATFORM_ADMIN)) {
    return {
      ...NO_ACCESS,
      staff: true,
      full: true,
      superadmin: session.roles.includes(SUPERADMIN),
      director: session.roles.includes(BROADCAST_DIRECTOR),
    };
  }
  return {
    staff: STAFF_ROLES.some((role) => session.roles.includes(role)),
    full: false,
    superadmin: false,
    director: session.roles.includes(BROADCAST_DIRECTOR),
    rosterEvents: grantsOf(session, EVENT_REGISTRAR),
    committeeEvents: grantsOf(session, PROGRAM_COMMITTEE),
  };
}

export function adminNavItems(access: AdminAccess): AdminNavItem[] {
  return access.staff
    ? [...ownNavItems(access), CAPABILITIES_NAV]
    : ownNavItems(access);
}

/** The entries of the principal's own work, which a landing may lead to. */
function ownNavItems(access: AdminAccess): AdminNavItem[] {
  if (access.full) {
    return ADMIN_SECTION_NAV.filter(
      (item) => access.superadmin || item.href !== STAFF_ACCESS_PATH,
    );
  }
  return [
    ...(access.director ? [DIRECTOR_NAV] : []),
    ...access.rosterEvents.map(({ eventId }) => ({
      href: `/events/${eventId}/roster`,
      testId: "nav-roster",
      labelKey: "congressRoster.entryLink",
    })),
    ...access.committeeEvents.map(({ eventId }) => ({
      href: `/events/${eventId}/submissions`,
      testId: "nav-submissions",
      labelKey: "congressSubmissions.entryLink",
    })),
  ];
}

function boundTo(
  events: ReadonlyArray<EventRef>,
  event: string | undefined,
): boolean {
  if (!event) return false;
  return events.some(
    ({ eventId, eventSlug }) => eventId === event || eventSlug === event,
  );
}

/** Each bound-event screen, with the grant set that opens it. */
const EVENT_SCREENS: ReadonlyArray<{
  path: RegExp;
  resource: string;
  events: (access: AdminAccess) => ReadonlyArray<EventRef>;
}> = [
  {
    path: /^\/events\/([^/]+)\/roster\/?$/,
    resource: "congress-roster",
    events: (access) => access.rosterEvents,
  },
  // 046 EARS-31 — the programme committee's submissions registry.
  {
    path: /^\/events\/([^/]+)\/submissions\/?$/,
    resource: "congress-submissions",
    events: (access) => access.committeeEvents,
  },
];

/** May the chrome render this admin route's content for the principal? */
export function canAccessPath(access: AdminAccess, pathname: string): boolean {
  if (isStaffAccessPath(pathname)) return access.full && access.superadmin;
  if (access.full) return true;
  if (pathname === CAPABILITIES_PATH || pathname === `${CAPABILITIES_PATH}/`) {
    return access.staff;
  }
  // `/events/create` is one segment like `/events/<id>`; the event's roster,
  // intake and submissions screens are deeper and stay grant-bound.
  if (access.director && DIRECTOR_PATH.test(pathname)) return true;
  return EVENT_SCREENS.some((screen) => {
    const match = screen.path.exec(pathname);
    return (
      match?.[1] !== undefined &&
      boundTo(screen.events(access), decodeURIComponent(match[1]))
    );
  });
}

/**
 * The Refine `can` answer — the roster resource is `congress-roster`, the
 * submissions registry `congress-submissions`, both keyed by event;
 * `staff-access` needs `superadmin` (049 EARS-3).
 */
export function canAccessResource(
  access: AdminAccess,
  resource: string | undefined,
  params?: { id?: string | number },
): boolean {
  if (resource === STAFF_ACCESS_RESOURCE) {
    return access.full && access.superadmin;
  }
  if (access.full) return true;
  if (
    access.director &&
    resource !== undefined &&
    DIRECTOR_RESOURCES.has(resource)
  ) {
    return true;
  }
  const screen = EVENT_SCREENS.find((entry) => entry.resource === resource);
  return (
    screen !== undefined &&
    boundTo(
      screen.events(access),
      params?.id === undefined ? undefined : String(params.id),
    )
  );
}

/**
 * The admin-tier landings: `/` (redirects to `/events`) and `/events`, where
 * every sign-in lands (`app/login`, `app/mfa/*`).
 */
const LANDING_PATHS = new Set(["/", "/events", "/events/"]);

/**
 * 044 EARS-20: where a principal sent to an admin landing it may not open lands.
 *
 * Every sign-in lands on `/events`; a staff member without the platform role is
 * sent straight to the FIRST link of its navigation instead of a refusal with
 * links to click — the order of `adminNavItems`, so a registrar who also sits on
 * the programme committee opens the roster before the submissions registry. Any
 * other refused route — a direct navigation — keeps the refusal (EARS-38.7), and
 * a principal with no entry of its own (unbound, unreadable session) is never
 * redirected: there is nowhere that is theirs, and «Что умеет платформа» is not
 * a landing (051 EARS-1).
 */
export function landingRedirect(
  access: AdminAccess,
  pathname: string,
): string | null {
  if (canAccessPath(access, pathname) || !LANDING_PATHS.has(pathname)) {
    return null;
  }
  return ownNavItems(access)[0]?.href ?? null;
}
