import { describe, expect, it } from "vitest";

import {
  RETURN_CONTEXT_PARAM,
  isAccountReturnTarget,
  isCoursesReturnTarget,
  readReturnEvent,
  resolveCarriedReturnTarget,
  resolveReturnContext,
  resolveReturnLandingPath,
  resolveReturnTargetPath,
  withReturnContext,
} from "./return-context";
import {
  ACADEMY_FIXTURE,
  DOCTOR_FIXTURE,
} from "../test-support/host-config-fixtures";
import { ACADEMY_AUTH_FLOW, DOCTOR_AUTH_FLOW } from "../hosts";

/**
 * 021 EARS-2 (#1538) — the RESOLUTION half of the return context: the canonical
 * `returnTo` target → the public event read → the card projection.
 *
 * The clause's browser tier (`e2e/register-return-context.spec.ts`) proves what
 * RENDERS; this tier pins the contract the render depends on — that the surface
 * speaks the ONE return-target vocabulary (005 EARS-2 / 021 LD-3) through the
 * shared `parseReturnTarget` guard, and that every unsafe or unresolvable value
 * degrades to absence without ever reaching the api.
 */
const EVENT = {
  id: "00000000-0000-4000-8000-0000000005f7",
  slug: "prp-pri-gonartroze",
  title: "PRP при гонартрозе: показания, протоколы, ошибки",
  school: "Школа ортобиологии",
  startsAt: "2026-08-27T16:00:00.000Z",
  durationMin: 90,
  description: "Разбор показаний, протоколов и типичных ошибок PRP-терапии.",
  // 012 EARS-24 (#1607): the page-speaker union carries the expert arm only.
  speakers: [
    {
      source: "expert",
      expertId: "00000000-0000-4000-8000-00000000e001",
      expertSlug: "anna-sokolova",
      name: "Анна Соколова",
      credentials: "к.м.н.",
      photoUrl: null,
      role: "Спикер",
    },
  ],
  specialties: ["Травматология"],
  // 020 EARS-2 (#1765): `links` is a REQUIRED member of the public event read.
  // The doctor host publishes no expert/school/community page yet, so every
  // key resolves absent — but the object itself is always on the body.
  links: { speakerPages: [] },
  // 020 EARS-4 (#1766): the public page read is `.strict()` and requires both.
  nmo: false,
  pulCost: 0,
  state: "published",
  format: "online",
  venueCity: null,
  venueTimeZone: null,
  seatsLeft: null,
  signUps: null,
  viewers: null,
  // 004 EARS-20 (#4434): required on the public page read; `null` = not cancelled.
  cancellation: null,
  recording: {
    state: "preparing",
    primaryKind: null,
    secondaryKind: null,
    posterUrl: null,
    expectedBy: null,
    durationSec: null,
  },
};

function stubFetch(
  body: unknown,
  init: { status?: number } = {},
): { impl: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(JSON.stringify(body), {
      status: init.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { impl, calls };
}

describe("021 EARS-2: resolveReturnContext", () => {
  it("021 EARS-2: reads the canonical `returnTo` param, never a surface-local one", () => {
    expect(RETURN_CONTEXT_PARAM).toBe("returnTo");
  });

  it("021 EARS-2: resolves the canonical target to the card projection", async () => {
    const { impl, calls } = stubFetch(EVENT);
    const resolved = await resolveReturnContext(
      "/webinars/prp-pri-gonartroze",
      impl,
    );

    // The slug comes out of the shared guard, so the read is addressed by the
    // event slug the target names — not by the raw param value.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("/v1/public/events/prp-pri-gonartroze");
    expect(resolved).not.toBeNull();
    expect(resolved!.title).toBe(EVENT.title);
    expect(resolved!.school).toBe("Школа ортобиологии");
    // The instant and the format travel; the card states the time (004 EARS-12).
    expect(resolved!.startsAt).toBe(EVENT.startsAt);
    expect(resolved!.format).toBe(EVENT.format);
    // The projection narrows the speaker rows to name-only — no credentials.
    expect(resolved!.speakers).toEqual([{ name: "Анна Соколова" }]);
  });

  it.each([
    ["absent", undefined],
    ["a bare slug — the retired second vocabulary", "prp-pri-gonartroze"],
    ["cross-origin", "https://evil.example/webinars/prp-pri-gonartroze"],
    ["protocol-relative", "//evil.example/webinars/x"],
    ["a backslash bypass", String.raw`/webinars/\evil`],
    ["traversal", "/webinars/../account"],
    ["not anchored under /webinars/", "/account"],
  ])(
    "021 EARS-2: %s never reaches the read and resolves to absence",
    async (_label, value) => {
      const { impl, calls } = stubFetch(EVENT);
      await expect(resolveReturnContext(value, impl)).resolves.toBeNull();
      expect(calls).toHaveLength(0);
    },
  );

  it("019 EARS-12: a feed-shaped returnTo resolves the resumed card through the same one read", async () => {
    const { impl, calls } = stubFetch(EVENT);
    // The value the feed's guest CTA mints — the whole feed query rides along,
    // and the resumed event is named by `resume=`.
    const resolved = await resolveReturnContext(
      "/events?day=2026-08-27&tense=upcoming&specialty=mine-and-adjacent" +
        "&resume=prp-pri-gonartroze",
      impl,
    );

    // 021 EARS-2 needed NO change for the 019 shape: the guard hands back the
    // same `{ eventSlug, returnTo }`, so the resolution reads by slug exactly as
    // it does for the academy shape.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("/v1/public/events/prp-pri-gonartroze");
    expect(resolved!.title).toBe(EVENT.title);
  });

  it("019 EARS-12: a feed-shaped target the guard refuses never reaches the read", async () => {
    for (const hostile of [
      "/events?tense=upcoming",
      "/events?resume=a/b",
      "/events/x?resume=prp-pri-gonartroze",
      "https://evil.example/events?resume=prp-pri-gonartroze",
    ]) {
      const { impl, calls } = stubFetch(EVENT);
      await expect(resolveReturnContext(hostile, impl)).resolves.toBeNull();
      expect(calls, `must not read for: ${hostile}`).toHaveLength(0);
    }
  });

  it("021 EARS-2: a safe target naming an unknown event is absence, not a throw", async () => {
    const { impl } = stubFetch(
      { status: 404, message: "event not found" },
      { status: 404 },
    );
    await expect(
      resolveReturnContext("/webinars/net-takogo-sobytiya", impl),
    ).resolves.toBeNull();
  });

  it("021 EARS-2: a body that fails the contract is absence", async () => {
    const { impl } = stubFetch({ slug: "prp-pri-gonartroze" });
    await expect(
      resolveReturnContext("/webinars/prp-pri-gonartroze", impl),
    ).resolves.toBeNull();
  });

  it("021 EARS-2: an api that is down never takes the door down", async () => {
    const impl = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    await expect(
      resolveReturnContext("/webinars/prp-pri-gonartroze", impl),
    ).resolves.toBeNull();
  });
});

/**
 * 021 #1945 — the LANDING half. The canonical return target and the path this
 * host navigates to are two different facts: `/webinars/<slug>` is the academy's
 * route for the эфир and is not served on `doctor.school` at all, so a doctor
 * sent there verbatim after signing in met a 404 (020-design §1 route table).
 * These cases pin the split — same guard, same rejections, doctor-host landing.
 */
describe("021 #1945: resolveReturnLandingPath", () => {
  it("021 #1945: the academy shape lands on the doctor host's own event route", () => {
    expect(
      resolveReturnLandingPath(DOCTOR_FIXTURE, "/webinars/prp-pri-gonartroze"),
    ).toBe("/events/prp-pri-gonartroze");
    // The canonical target itself is UNCHANGED — it is what rides on into
    // `/register` and is re-parsed there, so the one vocabulary is intact.
    expect(resolveReturnTargetPath("/webinars/prp-pri-gonartroze")).toBe(
      "/webinars/prp-pri-gonartroze",
    );
  });

  it("021 #1945: a target this host already serves passes through verbatim", () => {
    // 020's own event page.
    expect(
      resolveReturnLandingPath(DOCTOR_FIXTURE, "/events/prp-pri-gonartroze"),
    ).toBe("/events/prp-pri-gonartroze");
    // 019's feed shape — the resumed card, feed query and all.
    const feed =
      "/events?day=2026-08-27&tense=upcoming&specialty=mine-and-adjacent" +
      "&resume=prp-pri-gonartroze";
    expect(resolveReturnLandingPath(DOCTOR_FIXTURE, feed)).toBe(feed);
  });

  it.each([
    ["absent", undefined],
    ["a bare slug — the retired second vocabulary", "prp-pri-gonartroze"],
    ["cross-origin", "https://evil.example/webinars/prp-pri-gonartroze"],
    ["protocol-relative", "//evil.example/webinars/x"],
    ["a backslash bypass", String.raw`/webinars/\evil`],
    ["traversal", "/webinars/../account"],
    ["a multi-segment slug", "/webinars/a/b"],
    ["not anchored under a declared shape", "/settings"],
  ])(
    "021 #1945: %s is no landing at all — the same guard, the same refusal",
    (_label, value) => {
      expect(resolveReturnLandingPath(DOCTOR_FIXTURE, value)).toBeNull();
      // The two functions refuse in lockstep: one parser, one whitelist.
      expect(resolveReturnTargetPath(value)).toBeNull();
    },
  );
});

/**
 * #1987 — `/account` is a landing target of its own.
 *
 * A guest who presses the 017 signed-in affordance, or opens `/account`
 * directly, is sent to the door carrying `?returnTo=/account`. Until now the
 * landing codec knew only эфир shapes, so that arrival resolved NO landing and
 * the doctor was dropped on the LD-4 default after a successful sign-in — the
 * one place they had just asked not to go.
 *
 * The shape is declared on the LANDING codec, not in the 005
 * `RETURN_TARGET_SHAPES` whitelist: every member of that list yields a
 * `RegistrationIntent` whose `eventSlug` a consumer fires `RegisterForEvent`
 * for, and `/account` names no эфир (wave-1 gate row 32). So the two functions
 * deliberately DISAGREE here, and that disagreement is the assertion.
 */
describe("#1987: /account is a landing target", () => {
  it("#1987: an account arrival lands on this host's own account route", () => {
    expect(resolveReturnLandingPath(DOCTOR_FIXTURE, "/account")).toBe(
      "/account",
    );
    // ...while the canonical return target refuses it, because it resolves no
    // эфир to register anyone for.
    expect(resolveReturnTargetPath("/account")).toBeNull();
  });

  it.each([
    ["cross-origin", "https://evil.example/account"],
    ["protocol-relative", "//evil.example/account"],
    ["a prefix collision", "/accounts-payable"],
    ["a traversal that ends in the word", "/webinars/../account"],
  ])(
    "#1987: %s is not the account shape — the same-origin guard still rules",
    (_label, value) => {
      expect(resolveReturnLandingPath(DOCTOR_FIXTURE, value)).toBeNull();
    },
  );

  /**
   * 014 EARS-6 / live C6 walk (PR #2205) — the shape is the FAMILY, not just its
   * root. This host declares one `routes.account`, and the shared codec derives
   * the family from that single value, so a doctor bounced off ANY page of the
   * cabinet comes back to the page they were on rather than to its index. The
   * doctor storefront serves no cabinet child yet (022 / #1791 adds them); the
   * rule arrives with the codec so this host does not need a second one later.
   */
  it("014 EARS-6.5: a page BELOW this host's account route lands on ITSELF, not on the cabinet index", () => {
    expect(resolveReturnLandingPath(DOCTOR_FIXTURE, "/account/events")).toBe(
      "/account/events",
    );
    // …and it is still no эфир: nothing registers on the way back.
    expect(resolveReturnTargetPath("/account/events")).toBeNull();
  });

  it.each([
    ["a plural prefix collision", "/accounts"],
    ["a hyphen prefix collision", "/account-evil"],
    ["a plural collision with a child", "/accounts/events"],
  ])(
    "014 EARS-6.6: %s shares the characters and not the segment — not the family",
    (_label, value) => {
      expect(resolveReturnLandingPath(DOCTOR_FIXTURE, value)).toBeNull();
    },
  );
});

/**
 * #2258 / rule S3 of the auth-flow standard (`packages/auth-flow/README.md`) —
 * the CARRY vocabulary admits the account family too.
 *
 * `resolveReturnLandingPath` learned the account family in #1987, so a doctor
 * sent to `/login?returnTo=/account` lands back on the cabinet. But the value
 * that rides ONWARD across an intermediate auth hop — into `/register`, and back
 * out of the confirmation screen — was built from `resolveReturnTargetPath`,
 * which is the 021 EARS-3 RETURN-CONTEXT target and эфир-only by contract: it
 * exists to name the эфир the surface reads and registers the doctor for, and
 * the last test below pins that it stays эфир-only. Reusing it as the carry rule
 * meant a doctor at `/login?returnTo=/account` kept the target through sign-in
 * and lost it the moment they pressed «Зарегистрироваться», landing on the LD-4
 * default instead. `resolveCarriedReturnTarget` is the carry rule in its own
 * right — one function, both shapes, the same shared guards.
 */
describe("#2258: the carried target admits the account family", () => {
  it("#2258: resolveCarriedReturnTarget rebuilds an account arrival instead of dropping it", () => {
    expect(resolveCarriedReturnTarget(DOCTOR_FIXTURE, "/account")).toBe(
      "/account",
    );
  });

  it("#2258: a page BELOW the account route is carried as ITSELF, with the segment boundary enforced", () => {
    expect(resolveCarriedReturnTarget(DOCTOR_FIXTURE, "/account/events")).toBe(
      "/account/events",
    );
    expect(resolveCarriedReturnTarget(DOCTOR_FIXTURE, "/accounts")).toBeNull();
    expect(
      resolveCarriedReturnTarget(DOCTOR_FIXTURE, "/account-evil"),
    ).toBeNull();
  });

  it("#2258: the эфир vocabulary is carried unchanged beside it", () => {
    expect(
      resolveCarriedReturnTarget(DOCTOR_FIXTURE, "/webinars/kardio-2026"),
    ).toBe("/webinars/kardio-2026");
  });

  it("#2258: withReturnContext carries the account arrival across the /login → /register hop", () => {
    expect(withReturnContext(DOCTOR_FIXTURE, "/register", "/account")).toBe(
      "/register?returnTo=%2Faccount",
    );
    expect(
      withReturnContext(DOCTOR_FIXTURE, "/register", "/account/events"),
    ).toBe("/register?returnTo=%2Faccount%2Fevents");
  });

  it("#2258: a cross-origin or traversal target is still dropped at the hop", () => {
    expect(
      resolveCarriedReturnTarget(DOCTOR_FIXTURE, "//evil.example/account"),
    ).toBeNull();
    expect(
      resolveCarriedReturnTarget(DOCTOR_FIXTURE, "/../account"),
    ).toBeNull();
    expect(
      withReturnContext(
        DOCTOR_FIXTURE,
        "/register",
        "https://evil.example/account",
      ),
    ).toBe("/register");
  });

  it("#2258: the эфир-only EARS-3 context target is NOT widened by the carry rule", () => {
    // 021 EARS-3 keeps its own contract: an account arrival resolves no эфир, so
    // the registration surface still renders no return-context card for it.
    expect(resolveReturnTargetPath("/account")).toBeNull();
  });
});

describe("#2027 PR 1.5: the landing and carry rules read the host config, not a host module", () => {
  it("021 #1945: on the Academy config the academy event shape is already this host's own route and passes through", () => {
    expect(
      resolveReturnLandingPath(ACADEMY_FIXTURE, "/webinars/prp-pri-gonartroze"),
    ).toBe("/webinars/prp-pri-gonartroze");
  });

  it("#1987: the account shape is answered against THIS config's routes.account", () => {
    const moved = {
      ...DOCTOR_FIXTURE,
      routes: { ...DOCTOR_FIXTURE.routes, account: "/cabinet" },
    };
    expect(resolveReturnLandingPath(moved, "/cabinet/events")).toBe(
      "/cabinet/events",
    );
    expect(isAccountReturnTarget(moved, "/cabinet")).toBe(true);
    expect(isAccountReturnTarget(moved, "/account")).toBe(false);
    expect(resolveCarriedReturnTarget(moved, "/account")).toBeNull();
  });
});

describe("021 EARS-10 (#2455): readReturnEvent tells «gone» from «could not tell»", () => {
  it("021 EARS-10: a page that answers is found", async () => {
    const { impl } = stubFetch(EVENT);
    const read = await readReturnEvent("/webinars/prp-pri-gonartroze", impl);
    expect(read?.status).toBe("found");
  });

  it("021 EARS-10: 004 EARS-6 not-found is «gone»", async () => {
    const { impl } = stubFetch({ message: "event not found" }, { status: 404 });
    await expect(
      readReturnEvent("/webinars/prp-pri-gonartroze", impl),
    ).resolves.toEqual({ status: "gone" });
  });

  it.each([
    ["a 5xx", () => stubFetch({}, { status: 503 }).impl],
    ["a body that fails the contract", () => stubFetch({ title: 1 }).impl],
    [
      "a network failure",
      () =>
        (async () => {
          throw new TypeError("fetch failed");
        }) as unknown as typeof fetch,
    ],
  ])("021 EARS-10: %s is «unavailable», never «gone»", async (_l, make) => {
    await expect(
      readReturnEvent("/webinars/prp-pri-gonartroze", make()),
    ).resolves.toEqual({ status: "unavailable" });
  });

  it("021 EARS-10: an arrival naming no эфир reads nothing", async () => {
    const { impl, calls } = stubFetch(EVENT);
    await expect(readReturnEvent("/account", impl)).resolves.toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("014 EARS-6 (#2487): the doors carry the land-only return end-to-end", () => {
  it("014 EARS-6: the carry keeps the land-only value, and the landing is the plain host event page", () => {
    const value = "/events/prp-pri-gonartroze?intent=land";
    expect(resolveCarriedReturnTarget(DOCTOR_FIXTURE, value)).toBe(value);
    expect(resolveReturnLandingPath(DOCTOR_FIXTURE, value)).toBe(
      "/events/prp-pri-gonartroze",
    );
    // The academy shape is re-homed onto this host's event route, as an intent is.
    expect(
      resolveReturnLandingPath(
        DOCTOR_FIXTURE,
        "/webinars/prp-pri-gonartroze?intent=land",
      ),
    ).toBe("/events/prp-pri-gonartroze");
  });

  it("020 EARS-5 (LD-9): the hybrid tab survives the landing on the Academy, where the academy shape is re-homed", () => {
    // The sign-in door navigates to THIS landing (`completionTargetAction`), so
    // a tab dropped here sends the doctor back to the default «Очно» tab.
    expect(
      resolveReturnLandingPath(
        ACADEMY_FIXTURE,
        "/webinars/prp-pri-gonartroze?mode=online",
      ),
    ).toBe("/webinars/prp-pri-gonartroze?mode=online");
    expect(
      resolveReturnLandingPath(
        ACADEMY_FIXTURE,
        "/webinars/prp-pri-gonartroze?mode=online&intent=land",
      ),
    ).toBe("/webinars/prp-pri-gonartroze?mode=online");
    // The doctor host re-homes the academy shape onto its own route, tab kept.
    expect(
      resolveReturnLandingPath(
        DOCTOR_FIXTURE,
        "/webinars/prp-pri-gonartroze?mode=offline",
      ),
    ).toBe("/events/prp-pri-gonartroze?mode=offline");
    // Anything outside the closed tab set is not a tab and is not carried.
    expect(
      resolveReturnLandingPath(
        ACADEMY_FIXTURE,
        "/webinars/prp-pri-gonartroze?mode=evil",
      ),
    ).toBeNull();
  });

  it("014 EARS-6: a land-only value never becomes the эфир registration target, nor an intent a land-only one", () => {
    expect(
      resolveReturnTargetPath("/events/prp-pri-gonartroze?intent=land"),
    ).toBeNull();
    expect(
      resolveCarriedReturnTarget(DOCTOR_FIXTURE, "/events/prp-pri-gonartroze"),
    ).toBe("/events/prp-pri-gonartroze");
  });
});

/**
 * 024 EARS-22 — the guest gate «… Вернём вас сюда.» sends a guest to
 * registration with the course or step as the return target; the doors must
 * land them back there, not on the LD-4 feed. The learning family is a landing
 * in its own right (no эфир card, nothing registers), declared only by the
 * doctor host: the Academy answers `/courses/*` 404 (EARS-27).
 */
describe("024 EARS-22: the learning family lands and carries on the doctor host only", () => {
  const STEP = "/courses/osnovy-prp/steps/0b6a4c1e-4f6f-4b8e-9d1a-2f0c3e5d7a90";

  it.each([
    ["the package fixture", DOCTOR_FIXTURE],
    ["the shipped doctor host", DOCTOR_AUTH_FLOW],
  ])("024 EARS-22: on %s a course and a step land and carry as themselves", (_label, host) => {
    for (const target of ["/courses/osnovy-prp", STEP]) {
      expect(resolveReturnLandingPath(host, target)).toBe(target);
      expect(resolveCarriedReturnTarget(host, target)).toBe(target);
      expect(isCoursesReturnTarget(host, target)).toBe(true);
      // …and it is no эфир: no card, nothing registers on the way back.
      expect(resolveReturnTargetPath(target)).toBeNull();
    }
    expect(withReturnContext(host, "/register", "/courses/osnovy-prp")).toBe(
      "/register?returnTo=%2Fcourses%2Fosnovy-prp",
    );
  });

  it.each([
    ["a prefix collision", "/coursesX"],
    ["protocol-relative", "//evil.example/courses/x"],
    ["cross-origin", "https://evil.example/courses/x"],
  ])("024 EARS-22: %s is refused on the doctor host", (_label, value) => {
    expect(resolveReturnLandingPath(DOCTOR_AUTH_FLOW, value)).toBeNull();
    expect(resolveCarriedReturnTarget(DOCTOR_AUTH_FLOW, value)).toBeNull();
    expect(isCoursesReturnTarget(DOCTOR_AUTH_FLOW, value)).toBe(false);
  });

  it.each([
    ["the package fixture", DOCTOR_FIXTURE],
    ["the shipped doctor host", DOCTOR_AUTH_FLOW],
  ])("023 EARS-8: on %s the school screen lands and carries as itself, segment-bounded", (_label, host) => {
    expect(resolveReturnLandingPath(host, "/schools/orto")).toBe("/schools/orto");
    expect(resolveCarriedReturnTarget(host, "/schools/orto")).toBe("/schools/orto");
    expect(isCoursesReturnTarget(host, "/schools/orto")).toBe(true);
    expect(resolveReturnTargetPath("/schools/orto")).toBeNull();
    expect(resolveCarriedReturnTarget(host, "/schoolsX/orto")).toBeNull();
    expect(resolveCarriedReturnTarget(host, "//evil.example/schools/orto")).toBeNull();
  });

  it.each([
    ["the package fixture", ACADEMY_FIXTURE],
    ["the shipped Academy host", ACADEMY_AUTH_FLOW],
  ])("033 EARS-3: on %s the application page lands and carries as itself, segment-bounded", (_label, host) => {
    expect(resolveReturnLandingPath(host, "/apply")).toBe("/apply");
    expect(resolveCarriedReturnTarget(host, "/apply")).toBe("/apply");
    expect(withReturnContext(host, "/login", "/apply")).toBe(
      `/login?${RETURN_CONTEXT_PARAM}=%2Fapply`,
    );
    expect(isCoursesReturnTarget(host, "/apply")).toBe(true);
    expect(resolveReturnTargetPath("/apply")).toBeNull();
    expect(resolveCarriedReturnTarget(host, "/applyX")).toBeNull();
    expect(resolveCarriedReturnTarget(host, "//evil.example/apply")).toBeNull();
  });

  it.each([
    ["the package fixture", DOCTOR_FIXTURE],
    ["the shipped doctor host", DOCTOR_AUTH_FLOW],
  ])("033 EARS-2: %s serves no application page and admits none", (_label, host) => {
    expect("apply" in host.routes).toBe(false);
    expect(resolveCarriedReturnTarget(host, "/apply")).toBeNull();
    expect(resolveReturnLandingPath(host, "/apply")).toBeNull();
  });

  it.each([
    ["the package fixture", ACADEMY_FIXTURE],
    ["the shipped Academy host", ACADEMY_AUTH_FLOW],
  ])("024 EARS-27: %s declares no learning family and admits none", (_label, host) => {
    expect("courses" in host.routes).toBe(false);
    // 023 EARS-24 — nor the school screen.
    expect("schools" in host.routes).toBe(false);
    expect(resolveCarriedReturnTarget(host, "/schools/orto")).toBeNull();
    expect(resolveReturnLandingPath(host, "/courses/osnovy-prp")).toBeNull();
    expect(resolveCarriedReturnTarget(host, STEP)).toBeNull();
    expect(isCoursesReturnTarget(host, STEP)).toBe(false);
  });
});

/**
 * 018 EARS-11 (#1501) — the lesson card of the specialty feed sends a guest to
 * registration with THAT feed as the return target. The feed is one more page
 * landing of the learning kind, declared only by the doctor host: one path
 * segment of the specialty-code shape, nothing else.
 */
describe("018 EARS-11: a specialty feed lands and carries on the doctor host only", () => {
  const FEED = "/feed/travmatologiya-i-ortopediya";
  const DOCTOR_HOSTS = [
    ["the package fixture", DOCTOR_FIXTURE],
    ["the shipped doctor host", DOCTOR_AUTH_FLOW],
  ] as const;

  it.each(DOCTOR_HOSTS)(
    "018 EARS-11: on %s the feed lands and carries as itself, and registers nothing",
    (_label, host) => {
      expect(resolveReturnLandingPath(host, FEED)).toBe(FEED);
      expect(resolveCarriedReturnTarget(host, FEED)).toBe(FEED);
      expect(isCoursesReturnTarget(host, FEED)).toBe(true);
      expect(resolveReturnTargetPath(FEED)).toBeNull();
      expect(withReturnContext(host, "/register", FEED)).toBe(
        "/register?returnTo=%2Ffeed%2Ftravmatologiya-i-ortopediya",
      );
      // A foreign query and a fragment never survive the shared guard.
      expect(resolveReturnLandingPath(host, `${FEED}?next=//evil#x`)).toBe(FEED);
    },
  );

  it.each([
    ["the bare root", "/feed"],
    ["an empty segment", "/feed/"],
    ["a prefix collision", "/feedX/terapiya"],
    ["an extra segment", "/feed/terapiya/more"],
    ["a trailing slash", "/feed/terapiya/"],
    ["an encoded slash", "/feed/terapiya%2Fmore"],
    ["an encoded leading slash", "/feed/%2Fevil.example"],
    ["a backslash", "/feed/terapiya\\evil"],
    ["an encoded backslash", "/feed/terapiya%5Cevil"],
    ["traversal", "/feed/../account"],
    ["encoded traversal", "/feed/%2e%2e/account"],
    ["protocol-relative", "//evil.example/feed/terapiya"],
    ["cross-origin", "https://evil.example/feed/terapiya"],
    ["a value outside the code shape", "/feed/Terapiya"],
    ["an encoded code character", "/feed/%74erapiya"],
    ["an over-long code", `/feed/${"a".repeat(129)}`],
    ["a query the shared guard keeps", "/feed/terapiya?mode=online"],
  ])("018 EARS-11: %s is refused on the doctor host", (_label, value) => {
    for (const [, host] of DOCTOR_HOSTS) {
      expect(resolveReturnLandingPath(host, value)).toBeNull();
      expect(resolveCarriedReturnTarget(host, value)).toBeNull();
      expect(isCoursesReturnTarget(host, value)).toBe(false);
    }
  });

  it.each([
    ["the package fixture", ACADEMY_FIXTURE],
    ["the shipped Academy host", ACADEMY_AUTH_FLOW],
  ])("018 EARS-11: %s declares no feed and admits none", (_label, host) => {
    expect("feed" in host.routes).toBe(false);
    expect(resolveReturnLandingPath(host, FEED)).toBeNull();
    expect(resolveCarriedReturnTarget(host, FEED)).toBeNull();
    expect(isCoursesReturnTarget(host, FEED)).toBe(false);
  });
});
