import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AdminSessionResponse } from "@ds/schemas";
import {
  ADMIN_SECTION_NAV,
  STAFF_ROLES,
  adminAccess,
  adminNavItems,
  canAccessPath,
  canAccessResource,
  landingRedirect,
} from "./admin-access";

/**
 * 044 EARS-20 / EARS-38 — the admin navigation and route gate are a PROJECTION of
 * the `GET /v1/admin/auth/session` read (`roles` + `eventGrants`): they decide
 * what is drawn, never what is permitted — the server refusal (EARS-19/38) is
 * the authority.
 */
const EVENT_A = "0b5f7c1e-4c1a-4e7e-9a55-0a4f2d9b1a0a";
const EVENT_B = "1c6e8d2f-5d2b-4f8f-8b66-1b5e3eac2b0b";

const registrarBoundToA: AdminSessionResponse = {
  roles: ["event-registrar"],
  eventGrants: [
    { role: "event-registrar", eventId: EVENT_A, eventSlug: "congress-a" },
  ],
};
const registrarUnbound: AdminSessionResponse = {
  roles: ["event-registrar"],
  eventGrants: [],
};
const platformAdmin: AdminSessionResponse = {
  roles: ["platform_admin"],
  eventGrants: [],
};
/** 049: a superadministrator always also holds `platform_admin`. */
const superadmin: AdminSessionResponse = {
  roles: ["superadmin", "platform_admin"],
  eventGrants: [],
};

/** 051 EARS-1: the last entry of every staff role, after the role's own ones. */
const CAPABILITIES_LINK = {
  href: "/capabilities",
  testId: "nav-capabilities",
  labelKey: "app.nav.capabilities",
};

describe("044 EARS-20 admin access projection", () => {
  it("044 EARS-20.1: a registrar bound to an event gets only that event's roster", () => {
    const access = adminAccess(registrarBoundToA);

    expect(adminNavItems(access)).toEqual([
      {
        href: `/events/${EVENT_A}/roster`,
        testId: "nav-roster",
        labelKey: "congressRoster.entryLink",
      },
      CAPABILITIES_LINK,
    ]);
    expect(canAccessPath(access, `/events/${EVENT_A}/roster`)).toBe(true);
    expect(canAccessPath(access, `/events/congress-a/roster`)).toBe(true);
    expect(canAccessPath(access, `/events/${EVENT_B}/roster`)).toBe(false);
    expect(canAccessPath(access, "/events")).toBe(false);
    expect(canAccessPath(access, `/events/${EVENT_A}`)).toBe(false);
    expect(canAccessPath(access, "/projects")).toBe(false);
    expect(canAccessResource(access, "congress-roster", { id: EVENT_A })).toBe(
      true,
    );
    expect(canAccessResource(access, "congress-roster", { id: EVENT_B })).toBe(
      false,
    );
    expect(canAccessResource(access, "events", { id: EVENT_A })).toBe(false);
  });

  it("044 EARS-20.2: a registrar without a binding row gets no event entry", () => {
    const access = adminAccess(registrarUnbound);

    expect(adminNavItems(access)).toEqual([CAPABILITIES_LINK]);
    expect(canAccessPath(access, `/events/${EVENT_A}/roster`)).toBe(false);
    expect(canAccessPath(access, "/events")).toBe(false);
    expect(canAccessResource(access, "congress-roster", { id: EVENT_A })).toBe(
      false,
    );
  });

  it("044 EARS-20.3: platform_admin keeps the full section set, unbound by grants", () => {
    const access = adminAccess(platformAdmin);

    // 049 EARS-3: «Доступы» is the superadministrator's, not the platform administrator's.
    expect(adminNavItems(access)).toEqual([
      ...ADMIN_SECTION_NAV.filter((item) => item.href !== "/access"),
      CAPABILITIES_LINK,
    ]);
    expect(ADMIN_SECTION_NAV.map((item) => item.href)).toEqual([
      "/events",
      "/materials",
      "/projects",
      "/project-output-kinds",
      "/learning",
      "/experts",
      "/organisations",
      "/organisation-roles",
      "/applications",
      "/event-kinds",
      "/directions",
      "/direction-specialties",
      "/direction-adjacency",
      "/specialties",
      "/access",
    ]);
    expect(canAccessPath(access, "/events")).toBe(true);
    expect(canAccessPath(access, `/events/${EVENT_B}/roster`)).toBe(true);
    expect(canAccessResource(access, "events")).toBe(true);
    // A platform_admin who ALSO holds a registrar grant is still unlimited.
    const both = adminAccess({
      roles: ["platform_admin", "event-registrar"],
      eventGrants: registrarBoundToA.eventGrants,
    });
    expect(adminNavItems(both)).toEqual(adminNavItems(access));
    expect(canAccessPath(both, "/projects")).toBe(true);
  });

  it("049 EARS-3: «Доступы» is drawn and opens only with superadmin; a superadministrator session is full", () => {
    const owner = adminAccess(superadmin);
    expect(owner.full).toBe(true);
    expect(owner.superadmin).toBe(true);
    expect(adminNavItems(owner)).toEqual([
      ...ADMIN_SECTION_NAV,
      CAPABILITIES_LINK,
    ]);
    expect(adminNavItems(owner)).toContainEqual({
      href: "/access",
      testId: "nav-access",
      labelKey: "app.nav.access",
    });
    expect(canAccessPath(owner, "/access")).toBe(true);
    expect(canAccessResource(owner, "staff-access")).toBe(true);
    expect(canAccessPath(owner, "/events")).toBe(true);

    const admin = adminAccess(platformAdmin);
    expect(admin.superadmin).toBe(false);
    expect(adminNavItems(admin).map((item) => item.href)).not.toContain(
      "/access",
    );
    expect(canAccessPath(admin, "/access")).toBe(false);
    expect(canAccessPath(admin, "/access/")).toBe(false);
    expect(canAccessResource(admin, "staff-access")).toBe(false);
    expect(canAccessPath(admin, "/projects")).toBe(true);

    const registrar = adminAccess(registrarBoundToA);
    expect(adminNavItems(registrar).map((item) => item.href)).not.toContain(
      "/access",
    );
    expect(canAccessPath(registrar, "/access")).toBe(false);
    expect(canAccessResource(registrar, "staff-access")).toBe(false);
    // `superadmin` without `platform_admin` does not exist (049 «Role keys»);
    // the chrome draws nothing for it rather than inventing a state.
    expect(
      canAccessPath(
        adminAccess({ roles: ["superadmin"], eventGrants: [] }),
        "/events",
      ),
    ).toBe(false);
  });

  it("048 EARS-8: «Материалы» is drawn for platform_admin only and its route opens for no one else", () => {
    const admin = adminAccess(platformAdmin);
    expect(adminNavItems(admin)).toContainEqual({
      href: "/materials",
      testId: "nav-materials",
      labelKey: "app.nav.materials",
    });
    expect(canAccessPath(admin, "/materials")).toBe(true);
    expect(canAccessResource(admin, "materials")).toBe(true);

    const registrar = adminAccess(registrarBoundToA);
    expect(adminNavItems(registrar).map((item) => item.href)).not.toContain(
      "/materials",
    );
    expect(canAccessPath(registrar, "/materials")).toBe(false);
    expect(canAccessPath(registrar, "/materials/create")).toBe(false);
    expect(canAccessResource(registrar, "materials")).toBe(false);
  });

  it("044 EARS-20.4: an unreadable session fails closed — nothing drawn, nothing reachable", () => {
    const access = adminAccess(null);

    expect(adminNavItems(access)).toEqual([]);
    expect(canAccessPath(access, "/events")).toBe(false);
    expect(canAccessResource(access, "events")).toBe(false);
  });

  it("044 EARS-20.6: a single-link principal lands on that link; direct refused routes keep the refusal", () => {
    const access = adminAccess(registrarBoundToA);
    const roster = `/events/${EVENT_A}/roster`;

    // The sign-in landings resolve to the one roster.
    expect(landingRedirect(access, "/events")).toBe(roster);
    expect(landingRedirect(access, "/")).toBe(roster);
    // Any other refused route is a direct navigation: the refusal stays.
    expect(landingRedirect(access, "/projects")).toBeNull();
    expect(landingRedirect(access, `/events/${EVENT_B}/roster`)).toBeNull();
    // The roster itself is open — nothing to redirect.
    expect(landingRedirect(access, roster)).toBeNull();
    // Zero links (unbound, unreadable) or the full set: never redirected.
    expect(
      landingRedirect(adminAccess(registrarUnbound), "/events"),
    ).toBeNull();
    expect(landingRedirect(adminAccess(null), "/events")).toBeNull();
    expect(landingRedirect(adminAccess(platformAdmin), "/events")).toBeNull();
  });
});

/**
 * 046 EARS-31 — the programme committee's admin chrome is the same projection:
 * a committee-only principal sees the «Заявки» entry of each bound event and
 * nothing else; the server refusals of EARS-26 stay the authority.
 */
describe("046 EARS-31 programme committee access projection", () => {
  const committeeBoundToAB: AdminSessionResponse = {
    roles: ["congress-program-committee"],
    eventGrants: [
      {
        role: "congress-program-committee",
        eventId: EVENT_A,
        eventSlug: "congress-a",
      },
      {
        role: "congress-program-committee",
        eventId: EVENT_B,
        eventSlug: "congress-b",
      },
    ],
  };

  it("046 EARS-31: a committee member bound to events gets only their «Заявки» entries", () => {
    const access = adminAccess(committeeBoundToAB);

    expect(adminNavItems(access)).toEqual([
      {
        href: `/events/${EVENT_A}/submissions`,
        testId: "nav-submissions",
        labelKey: "congressSubmissions.entryLink",
      },
      {
        href: `/events/${EVENT_B}/submissions`,
        testId: "nav-submissions",
        labelKey: "congressSubmissions.entryLink",
      },
      CAPABILITIES_LINK,
    ]);
    expect(canAccessPath(access, `/events/${EVENT_A}/submissions`)).toBe(true);
    expect(canAccessPath(access, `/events/congress-b/submissions`)).toBe(true);
    expect(canAccessPath(access, `/events/${EVENT_A}/roster`)).toBe(false);
    expect(canAccessPath(access, `/events/${EVENT_A}/congress-intake`)).toBe(
      false,
    );
    expect(canAccessPath(access, `/events/${EVENT_A}`)).toBe(false);
    expect(canAccessPath(access, "/events")).toBe(false);
    expect(
      canAccessResource(access, "congress-submissions", { id: EVENT_A }),
    ).toBe(true);
    expect(canAccessResource(access, "congress-roster", { id: EVENT_A })).toBe(
      false,
    );
    // Several entries: the sign-in landing leads to the first one.
    expect(landingRedirect(access, "/events")).toBe(
      `/events/${EVENT_A}/submissions`,
    );
    expect(landingRedirect(access, "/")).toBe(`/events/${EVENT_A}/submissions`);
    // A direct navigation elsewhere keeps the refusal.
    expect(landingRedirect(access, `/events/${EVENT_A}/roster`)).toBeNull();
  });

  it("046 EARS-31 / 044 EARS-20: a registrar who also sits on the event's committee lands on the roster first", () => {
    const access = adminAccess({
      roles: ["event-registrar", "congress-program-committee"],
      eventGrants: [
        { role: "event-registrar", eventId: EVENT_A, eventSlug: "congress-a" },
        {
          role: "congress-program-committee",
          eventId: EVENT_A,
          eventSlug: "congress-a",
        },
      ],
    });
    const roster = `/events/${EVENT_A}/roster`;

    expect(adminNavItems(access).map(({ href }) => href)).toEqual([
      roster,
      `/events/${EVENT_A}/submissions`,
      "/capabilities",
    ]);
    expect(landingRedirect(access, "/events")).toBe(roster);
    expect(landingRedirect(access, "/events/")).toBe(roster);
    expect(landingRedirect(access, "/")).toBe(roster);
    // Both screens are open — nothing to redirect.
    expect(landingRedirect(access, roster)).toBeNull();
    expect(
      landingRedirect(access, `/events/${EVENT_A}/submissions`),
    ).toBeNull();
    // Direct navigations elsewhere keep the refusal (044 EARS-38.7).
    expect(landingRedirect(access, "/projects")).toBeNull();
    expect(landingRedirect(access, `/events/${EVENT_B}/roster`)).toBeNull();
  });

  it("046 EARS-31: a committee member bound to one event lands on its «Заявки»", () => {
    const access = adminAccess({
      roles: ["congress-program-committee"],
      eventGrants: [committeeBoundToAB.eventGrants[0]!],
    });

    expect(landingRedirect(access, "/events")).toBe(
      `/events/${EVENT_A}/submissions`,
    );
    expect(canAccessPath(access, `/events/${EVENT_B}/submissions`)).toBe(false);
  });

  it("046 EARS-31: a committee member without a binding row gets no event entry", () => {
    const access = adminAccess({
      roles: ["congress-program-committee"],
      eventGrants: [],
    });

    expect(adminNavItems(access)).toEqual([CAPABILITIES_LINK]);
    expect(canAccessPath(access, `/events/${EVENT_A}/submissions`)).toBe(false);
  });

  it("046 EARS-31: a grant of one role never opens the other role's screen", () => {
    // A committee grant held without the coarse role draws nothing.
    expect(
      adminNavItems(
        adminAccess({
          roles: ["event-registrar"],
          eventGrants: committeeBoundToAB.eventGrants,
        }),
      ),
    ).toEqual([CAPABILITIES_LINK]);
    // Registrar of A and committee of B: the union, each on its own screen.
    const both = adminAccess({
      roles: ["event-registrar", "congress-program-committee"],
      eventGrants: [
        registrarBoundToA.eventGrants[0]!,
        committeeBoundToAB.eventGrants[1]!,
      ],
    });
    expect(adminNavItems(both).map((item) => item.href)).toEqual([
      `/events/${EVENT_A}/roster`,
      `/events/${EVENT_B}/submissions`,
      "/capabilities",
    ]);
    expect(canAccessPath(both, `/events/${EVENT_A}/roster`)).toBe(true);
    expect(canAccessPath(both, `/events/${EVENT_B}/submissions`)).toBe(true);
    expect(canAccessPath(both, `/events/${EVENT_A}/submissions`)).toBe(false);
    expect(canAccessPath(both, `/events/${EVENT_B}/roster`)).toBe(false);
  });

  it("046 EARS-31: platform_admin reaches every event's «Заявки», unbound by grants", () => {
    const access = adminAccess(platformAdmin);

    expect(canAccessPath(access, `/events/${EVENT_A}/submissions`)).toBe(true);
    expect(
      canAccessResource(access, "congress-submissions", { id: EVENT_B }),
    ).toBe(true);
  });
});

describe("049 EARS-8 broadcast director access projection", () => {
  const director: AdminSessionResponse = {
    roles: ["broadcast_director"],
    eventGrants: [],
  };
  const directorAndRegistrar: AdminSessionResponse = {
    roles: ["broadcast_director", "event-registrar"],
    eventGrants: [
      { role: "event-registrar", eventId: EVENT_A, eventSlug: "congress-a" },
    ],
  };
  const EVENTS_LINK = {
    href: "/events",
    testId: "nav-events",
    labelKey: "app.nav.events",
  };

  it("049 EARS-8: a director-only session draws «Мероприятия» as its one section and opens the event list, create and card only", () => {
    const access = adminAccess(director);

    expect(access.full).toBe(false);
    expect(access.director).toBe(true);
    expect(adminNavItems(access)).toEqual([EVENTS_LINK, CAPABILITIES_LINK]);
    for (const path of [
      "/events",
      "/events/",
      "/events/create",
      `/events/${EVENT_A}`,
    ])
      expect(canAccessPath(access, path), path).toBe(true);
    for (const path of [
      "/",
      `/events/${EVENT_A}/roster`,
      `/events/${EVENT_A}/submissions`,
      `/events/${EVENT_A}/congress-intake`,
      "/projects",
      "/experts",
      "/directions",
      "/event-kinds",
      "/materials",
      "/access",
    ])
      expect(canAccessPath(access, path), path).toBe(false);
  });

  it("049 EARS-8: a director-only session reaches the event resources the event screens read, and nothing else", () => {
    const access = adminAccess(director);

    for (const resource of [
      "events",
      "event-kinds",
      "projects",
      "experts",
      "directions",
      "event-experts",
      "event-projects",
      "event-directions",
    ])
      expect(canAccessResource(access, resource), resource).toBe(true);
    for (const resource of [
      "legacy-broadcasts",
      "recordings",
      "materials",
      "organisations",
      "specialties",
      "staff-access",
      "congress-roster",
      "congress-submissions",
    ])
      expect(canAccessResource(access, resource), resource).toBe(false);
  });

  it("049 EARS-8: every director sign-in lands on the event list", () => {
    const access = adminAccess(director);

    expect(landingRedirect(access, "/events")).toBeNull();
    expect(landingRedirect(access, "/")).toBe("/events");
  });

  it("049 EARS-8: a director who is also a bound registrar gets the union of both navigations", () => {
    const access = adminAccess(directorAndRegistrar);

    expect(adminNavItems(access)).toEqual([
      EVENTS_LINK,
      {
        href: `/events/${EVENT_A}/roster`,
        testId: "nav-roster",
        labelKey: "congressRoster.entryLink",
      },
      CAPABILITIES_LINK,
    ]);
    expect(canAccessPath(access, "/events")).toBe(true);
    expect(canAccessPath(access, `/events/${EVENT_A}/roster`)).toBe(true);
    expect(canAccessPath(access, `/events/${EVENT_B}/roster`)).toBe(false);
    expect(canAccessResource(access, "congress-roster", { id: EVENT_A })).toBe(
      true,
    );
    expect(canAccessResource(access, "events")).toBe(true);
  });

  it("049 EARS-8: a platform administrator is never a director-only session", () => {
    const access = adminAccess(platformAdmin);

    expect(access.full).toBe(true);
    expect(access.director).toBe(false);
  });
});

describe("051 EARS-1 «Что умеет платформа» for every staff role", () => {
  const session = (
    roles: string[],
    eventGrants: AdminSessionResponse["eventGrants"] = [],
  ): AdminSessionResponse => ({ roles, eventGrants });
  const grant = (role: "event-registrar" | "congress-program-committee") => ({
    role,
    eventId: EVENT_A,
    eventSlug: "congress-a",
  });

  it.each([
    ["platform_admin", session(["platform_admin"])],
    ["superadmin", session(["superadmin", "platform_admin"])],
    ["broadcast_director", session(["broadcast_director"])],
    [
      "event-registrar",
      session(["event-registrar"], [grant("event-registrar")]),
    ],
    ["event-registrar with no event", session(["event-registrar"])],
    [
      "congress-program-committee",
      session(
        ["congress-program-committee"],
        [grant("congress-program-committee")],
      ),
    ],
    [
      "congress-program-committee with no event",
      session(["congress-program-committee"]),
    ],
    ["learning_rules_editor", session(["learning_rules_editor"])],
  ])("051 EARS-1: %s has it as the last entry and opens it", (_role, read) => {
    const access = adminAccess(read);

    expect(adminNavItems(access).at(-1)).toEqual(CAPABILITIES_LINK);
    expect(canAccessPath(access, "/capabilities")).toBe(true);
    expect(canAccessPath(access, "/capabilities/")).toBe(true);
  });

  it("051 EARS-1: the entry is never a landing", () => {
    for (const role of [
      "event-registrar",
      "congress-program-committee",
      "learning_rules_editor",
    ]) {
      const unbound = adminAccess(session([role]));
      for (const landing of ["/", "/events", "/events/"])
        expect(landingRedirect(unbound, landing), role).toBeNull();
    }
    expect(
      landingRedirect(
        adminAccess(session(["event-registrar"], [grant("event-registrar")])),
        "/events",
      ),
    ).toBe(`/events/${EVENT_A}/roster`);
  });

  it("051 EARS-1: it opens no other section and no path that only looks like it", () => {
    for (const role of ["event-registrar", "learning_rules_editor"]) {
      const access = adminAccess(session([role]));

      for (const path of [
        "/capabilities-old",
        "/capabilities/export",
        "/events",
        "/learning",
        "/projects",
        "/access",
        `/events/${EVENT_A}/roster`,
      ])
        expect(canAccessPath(access, path), `${role} ${path}`).toBe(false);
      expect(canAccessResource(access, "capabilities")).toBe(false);
    }
  });

  it("051 EARS-1: an unreadable session or one with no staff role does not get it", () => {
    for (const read of [null, session([]), session(["doctor"])]) {
      const access = adminAccess(read);
      expect(adminNavItems(access)).toEqual([]);
      expect(canAccessPath(access, "/capabilities")).toBe(false);
    }
  });
});

/**
 * The api's map decides who signs in to the admin. An app does not import
 * another app, so the test reads its source.
 */
it("051 EARS-1: the staff roles are those the admin sign-in admits", () => {
  const policy = readFileSync(
    new URL("../../api/src/auth/admin-session/mfa-policy.ts", import.meta.url),
    "utf8",
  );
  const map = /MFA_REQUIRED_BY_ROLE[^=]*=\s*Object\.freeze\(\{([^}]*)\}\)/.exec(
    policy,
  )?.[1];
  const admitted = [
    ...(map ?? "").matchAll(/^\s*"?([\w-]+)"?\s*:\s*true,?\s*$/gm),
  ].map(([, role]) => role);
  expect(admitted).toContain("platform_admin");
  expect([...STAFF_ROLES].sort()).toEqual(admitted.sort());
});
