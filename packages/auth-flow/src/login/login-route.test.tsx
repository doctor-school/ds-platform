// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The SERVER MOUNT of the sign-in door (#2027 PR 1.5): one route body, two
 * storefronts.
 *
 * These ids arrive verbatim from `apps/doctor/app/(auth)/login/page.tsx`'s own
 * tier. The behaviour they describe — who is redirected before paint, where a
 * carried arrival lands, what survives the hop into `/register` — is no longer a
 * doctor-host composition but the package route, so the assertions follow the
 * code. The rules that are host-NEUTRAL run over both fixtures at the bottom of
 * the file, which is the point of the lift: the same mount, two configurations.
 *
 * Mocked seams, and why each is the honest one:
 *   • `redirect` — Next's own control-flow throw, doubled so a test can never
 *     observe the mount rendering on past a redirect it was supposed to take.
 *   • `resolveServerAuth` / `readReturnEvent` — the two upstream READS.
 *     The GUARD (`guardAuthRoute`) and the whole return-target codec stay the
 *     real shared ones, so this tier proves the mount routes its decision
 *     through them rather than re-deciding locally.
 *   • `resolveArrivalLanding` keeps its real LD-4 rule, bound to a doubled
 *     `fetch`: what is stubbed is the specialty READ, never the decision.
 */
const {
  redirect,
  resolveServerAuth,
  resolveOwnHandoff,
  readReturnEvent,
  specialtyFetch,
  push,
  login,
  registerForEvent,
} = vi.hoisted(() => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  resolveServerAuth: vi.fn(),
  resolveOwnHandoff: vi.fn(),
  readReturnEvent: vi.fn(),
  specialtyFetch: vi.fn(),
  push: vi.fn(),
  login: vi.fn(async () => ({ status: "redirect", url: "/" })),
  registerForEvent: vi.fn(async (_slug: string) => ({ registered: true })),
}));

vi.mock("next/navigation", () => ({
  redirect,
  // The nested client door reads the router: `push` is where a visitor lands
  // once the mount's decision has been driven through the door (the journey
  // tier below).
  useRouter: () => ({ push, refresh: vi.fn() }),
}));
// The BFF seam of the journey tier: the sign-in call itself succeeds, so what is
// under test is only where the mount's decision sends the visitor afterwards.
vi.mock("../client/auth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../client/auth-client")>()),
  createAuthClient: () => ({
    login,
    requestOtp: vi.fn(),
    loginWithOtp: vi.fn(),
  }),
}));
vi.mock("@ds/events-storefront/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ds/events-storefront/client")>()),
  registerForEvent: (slug: string) => registerForEvent(slug),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: "__Host-ds_session=x" }),
}));
vi.mock("../server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server")>();
  return {
    ...actual,
    resolveServerAuth,
    resolveOwnHandoff,
    readReturnEvent,
    resolveArrivalLanding: (
      host: Parameters<typeof actual.resolveArrivalLanding>[0],
      requestHeaders: Headers,
    ) => actual.resolveArrivalLanding(host, requestHeaders, specialtyFetch),
  };
});

// #2477 — the sign-in door's completion action (`completionTargetAction`) asks
// the same two reads from their own modules, not through the barrel: the same
// doubles answer it, so the render-time read and the completion-time read are
// one scripted sequence.
vi.mock("../server/return-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/return-context")>()),
  readReturnEvent,
}));
vi.mock("../server/landing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/landing")>();
  return {
    ...actual,
    resolveArrivalLanding: (
      host: Parameters<typeof actual.resolveArrivalLanding>[0],
      requestHeaders: Headers,
    ) => actual.resolveArrivalLanding(host, requestHeaders, specialtyFetch),
  };
});

import { resolveAuthFlowCopy } from "../copy";
import { RETURN_TARGET_PARKING, type AuthFlowHostConfig } from "../host-config";
import {
  ACADEMY_FIXTURE,
  DOCTOR_FIXTURE,
} from "../test-support/host-config-fixtures";
import { LoginRoute } from "./login-route";

/** The signed-in branch of `ServerAuth` — the claims ride along with it. */
const DOCTOR = {
  status: "doctor",
  claims: { sub: "doctor-1", roles: ["doctor"], mfa: false },
} as const;

const EVENT = {
  startsAt: "2026-08-27T16:00:00.000Z",
  format: "online" as const,
  school: "Школа ортобиологии",
  title: "PRP при гонартрозе",
  specialties: ["Травматология"],
  speakers: [{ name: "Анна Соколова" }],
};

/** The эфир read answering «the page is there» — the card has an event to draw. */
const FOUND = { status: "found", event: EVENT } as const;
/** The эфир read answering «no such page» — the only answer that drops the target. */
const GONE = { status: "gone" } as const;

/** The specialty read answering «nothing remembered» — the LD-4 default branch. */
function forgetsSpecialty(): void {
  specialtyFetch.mockResolvedValue({ ok: false, status: 404 } as Response);
}

/** The specialty read answering with a remembered choice (017 EARS-6). */
function remembersSpecialty(): void {
  specialtyFetch.mockResolvedValue({
    ok: true,
    json: async () => ({
      specialty: {
        // A real specialty id: the shared `SpecialtyRefSchema` is what the
        // landing read parses, and it admits only the uuid shape.
        id: "11111111-1111-4111-8111-111111111111",
        code: "kardiologiya",
        name: "Кардиология",
        isOther: false,
      },
      storedIn: "profile",
    }),
  } as Response);
}

type Params = Record<string, string | string[] | undefined>;

/** Render the mount, reporting the redirect target instead of the thrown signal. */
async function landingOf(
  config: AuthFlowHostConfig,
  params: Params,
): Promise<string | null> {
  try {
    await LoginRoute({ config, searchParams: Promise.resolve(params) });
    return null;
  } catch (error) {
    const message = (error as Error).message;
    if (!message.startsWith("NEXT_REDIRECT:")) throw error;
    return message.slice("NEXT_REDIRECT:".length);
  }
}

/** Every prop the guest mount hands `<LoginDoor />`. */
async function doorOf(
  config: AuthFlowHostConfig,
  params: Params,
): Promise<ReactElement<{ landing: string; returnTarget?: string | null }>> {
  const shell = (await LoginRoute({
    config,
    searchParams: Promise.resolve(params),
  })) as ReactElement<{ children: ReactElement<never> }>;
  return shell.props.children as ReactElement<{
    landing: string;
    returnTarget?: string | null;
  }>;
}

/** The `landing` the guest door is handed — where sign-in will take them. */
async function guestLandingOf(
  config: AuthFlowHostConfig,
  params: Params,
): Promise<string> {
  return (await doorOf(config, params)).props.landing;
}

/** An `href` off the rendered door, by its accessible name. */
async function linkHrefOf(
  config: AuthFlowHostConfig,
  params: Params,
  name: string,
): Promise<string | null> {
  render(await doorOf(config, params));
  return screen.getByRole("link", { name }).getAttribute("href");
}

beforeEach(() => {
  vi.clearAllMocks();
  forgetsSpecialty();
  readReturnEvent.mockResolvedValue(GONE);
  // #2951 — unless a test says otherwise, a hand-off link is not this
  // session's own (another account's, or the check did not settle).
  resolveOwnHandoff.mockResolvedValue(false);
});

afterEach(cleanup);

/**
 * #1955 — a doctor who is ALREADY signed in never sees the sign-in door.
 *
 * `/login` is reachable from anywhere (a bookmark, the 017 guest cluster still
 * painted in a stale tab, a shared link), and rendering a password box to a
 * visitor who already holds a session invites them to re-authenticate for
 * nothing, on a chromeless screen with no way back onto the storefront. The
 * decision is a SERVER one, taken before the first byte of HTML, and it chooses
 * between exactly the landing values the mount already computes.
 */
describe("017 #1955: /login is closed to a doctor who already has a session", () => {
  it("017 #1955.20: a signed-in direct arrival is sent to the LD-4 landing, never shown the form", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);

    expect(await landingOf(DOCTOR_FIXTURE, {})).toBe("/");
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  it("017 #1955.21: a signed-in doctor with a remembered specialty lands on that specialty's 018 feed", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);
    remembersSpecialty();

    expect(await landingOf(DOCTOR_FIXTURE, {})).toBe("/feed/kardiologiya");
  });

  it("017 #1955.22: a signed-in GATE arrival goes to the эфир it came from, not the generic landing", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);
    readReturnEvent.mockResolvedValue(FOUND);

    // The LANDING, not the guard target verbatim: the academy serves the эфир at
    // `/webinars/<slug>` and this host serves the same one at `/events/<slug>`
    // (#1945), so the host projection is where the redirect goes.
    expect(
      await landingOf(DOCTOR_FIXTURE, {
        returnTo: "/webinars/prp-pri-gonartroze",
      }),
    ).toBe("/events/prp-pri-gonartroze");
  });

  it("017 #1955.23: a hostile returnTo is not a redirect vector — the guard output lands, never the raw param", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);

    expect(
      await landingOf(DOCTOR_FIXTURE, {
        returnTo: "https://evil.example/steal",
      }),
    ).toBe("/");
  });

  it("017 #1955.24: a guest still gets the door — no redirect, the form renders", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    expect(await landingOf(DOCTOR_FIXTURE, {})).toBe(null);
    expect(redirect).not.toHaveBeenCalled();
  });
});

/**
 * 024 EARS-22 — the learning guest gate («… Вернём вас сюда.») sends a guest to
 * the doors with the course or step as the return target; signing in must land
 * them back there, not on the LD-4 feed. No эфир card, no эфир read.
 */
describe("024 EARS-22: a course or step arrival signs in back onto it", () => {
  it("024 EARS-22: a guest arriving with a course or step target signs in INTO it on the doctor host", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    for (const target of [
      "/courses/osnovy-prp",
      "/courses/osnovy-prp/steps/0b6a4c1e-4f6f-4b8e-9d1a-2f0c3e5d7a90",
    ]) {
      expect(await guestLandingOf(DOCTOR_FIXTURE, { returnTo: target })).toBe(
        target,
      );
    }
    expect(readReturnEvent).not.toHaveBeenCalled();
  });

  it("024 EARS-27: the Academy declares no learning family — the target is the default landing", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    expect(
      await guestLandingOf(ACADEMY_FIXTURE, {
        returnTo: "/courses/osnovy-prp",
      }),
    ).not.toBe("/courses/osnovy-prp");
  });
});

/**
 * #1987 — `/account` survives the door.
 *
 * The 017 signed-in affordance and a direct `/account` open both send a guest to
 * `/login?returnTo=/account`. The landing vocabulary knew only эфир shapes, so
 * that arrival resolved no landing and sign-in dropped the doctor on the LD-4
 * default — the one destination they had just declined. Both branches of the
 * door are pinned: the signed-in one redirects there, the guest one hands the
 * door the same value to navigate to afterwards.
 */
describe("#1987: an /account arrival comes back to /account", () => {
  it("#1987: a signed-in doctor arriving with returnTo=/account is sent to /account", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);

    expect(await landingOf(DOCTOR_FIXTURE, { returnTo: "/account" })).toBe(
      "/account",
    );
    // No эфир to resolve — the account shape carries none, so the mount must not
    // pay for the public event read to find that out.
    expect(readReturnEvent).not.toHaveBeenCalled();
  });

  it("#1987: a guest arriving with returnTo=/account signs in INTO /account", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    expect(await guestLandingOf(DOCTOR_FIXTURE, { returnTo: "/account" })).toBe(
      "/account",
    );
    expect(redirect).not.toHaveBeenCalled();
  });

  it("014 EARS-6.5: a page BELOW the cabinet is a landing in its own right", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);

    // The family rule of `parseAccountReturnTarget` admits every path under the
    // host's own cabinet route, so the landing must ask the codec rather than
    // compare the target with the cabinet INDEX — otherwise «Мои события»
    // silently degrades to the LD-4 default.
    expect(
      await landingOf(DOCTOR_FIXTURE, { returnTo: "/account/events" }),
    ).toBe("/account/events");
  });

  it("#1987: a hostile look-alike is still the LD-4 landing, never a redirect vector", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);

    expect(
      await landingOf(DOCTOR_FIXTURE, {
        returnTo: "https://evil.example/account",
      }),
    ).toBe("/");
  });
});

/**
 * 006 EARS-6 · 020 EARS-7 — a guest the room sent to sign in comes back to the
 * ROOM. The room return is a landing in its own right, like the account family:
 * it resolves no эфир card, and the parked cookie is only a fallback for a hop
 * that lost the query param, so the mount itself must hand the room back as the
 * landing — otherwise the door drops
 * the doctor on the LD-4 default. Asked of the shared room codec with this host's
 * own `routes.room`, never a host-local parser.
 */
describe("006 EARS-6: a room arrival comes back to the room", () => {
  it("006 EARS-6: a guest arriving with returnTo=<doctor room> signs in INTO the room", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    expect(
      await guestLandingOf(DOCTOR_FIXTURE, {
        returnTo: "/events/cardio-live/room",
      }),
    ).toBe("/events/cardio-live/room");
    // A room return resolves no эфир card — the public event read is not paid.
    expect(readReturnEvent).not.toHaveBeenCalled();
  });

  it("006 EARS-6: a signed-in doctor arriving with a room return is sent straight to the room", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);

    expect(
      await landingOf(DOCTOR_FIXTURE, { returnTo: "/events/cardio-live/room" }),
    ).toBe("/events/cardio-live/room");
  });

  it("006 EARS-6: an Academy guest arriving with returnTo=<Academy room> signs in INTO the room", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    expect(
      await guestLandingOf(ACADEMY_FIXTURE, {
        returnTo: "/webinars/cardio-live/room",
      }),
    ).toBe("/webinars/cardio-live/room");
    expect(readReturnEvent).not.toHaveBeenCalled();
  });

  it("006 EARS-6: another host's room is not this host's room — the LD-4 landing stands", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);

    expect(
      await landingOf(DOCTOR_FIXTURE, {
        returnTo: "/webinars/cardio-live/room",
      }),
    ).toBe("/");
  });

  it("006 EARS-6: the room return is carried across the hop into /register", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    expect(
      await linkHrefOf(
        DOCTOR_FIXTURE,
        { returnTo: "/events/cardio-live/room" },
        "Создать аккаунт",
      ),
    ).toBe("/register?returnTo=%2Fevents%2Fcardio-live%2Froom");
  });
});

/**
 * #2258 / rule S3 — the hop into `/register` does not drop the target.
 *
 * `/register` is a co-equal auth path, so a doctor who pressed
 * «Зарегистрироваться» from `/login?returnTo=/account` must arrive there still
 * carrying the cabinet. The route built that link from the 021 EARS-3
 * return-context target, which is эфир-only by contract, so every non-эфир
 * arrival lost its target at the hop and signed up into the LD-4 default. The
 * mount's contribution is handing the door the RAW arrival value; the door's
 * shared carry helper answers both shapes and re-appends only what the guards
 * reconstructed — asserted here on the rendered links, end to end.
 */
describe("#2258: the /login → /register hop carries the arrival target", () => {
  beforeEach(() => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });
  });

  it("#2258: an account arrival is carried into /register", async () => {
    expect(
      await linkHrefOf(
        DOCTOR_FIXTURE,
        { returnTo: "/account" },
        "Создать аккаунт",
      ),
    ).toBe("/register?returnTo=%2Faccount");
  });

  it("#2258: the эфир arrival is still carried, unchanged", async () => {
    readReturnEvent.mockResolvedValue(FOUND);

    expect(
      await linkHrefOf(
        DOCTOR_FIXTURE,
        { returnTo: "/webinars/prp-pri-gonartroze" },
        "Создать аккаунт",
      ),
    ).toBe("/register?returnTo=%2Fwebinars%2Fprp-pri-gonartroze");
  });

  it("#2258: a hostile target is dropped at the hop, never propagated", async () => {
    expect(
      await linkHrefOf(
        DOCTOR_FIXTURE,
        { returnTo: "https://evil.example/account" },
        "Создать аккаунт",
      ),
    ).toBe("/register");
  });

  it("#2027 S3: «Забыли пароль» carries it too — recovery is an interruption, not a new journey", async () => {
    expect(
      await linkHrefOf(
        DOCTOR_FIXTURE,
        { returnTo: "/account" },
        "Забыли пароль?",
      ),
    ).toBe("/reset?returnTo=%2Faccount");
    cleanup();
    expect(await linkHrefOf(DOCTOR_FIXTURE, {}, "Забыли пароль?")).toBe(
      "/reset",
    );
    cleanup();
    expect(
      await linkHrefOf(
        DOCTOR_FIXTURE,
        { returnTo: "https://evil.example/account" },
        "Забыли пароль?",
      ),
    ).toBe("/reset");
  });
});

/**
 * The same mount, the other host (#2027 PR 1.5).
 *
 * The Academy ran its #675 guard in a server LAYOUT and its door in a client
 * page, so «already signed in» and «where sign-in leads» were decided in two
 * places that could not see each other. One mount now decides both, and these
 * are the rules that are host-NEUTRAL: the redirect, the hostile-param refusal
 * and the guest's door. The values differ because the CONFIG differs — that is
 * the whole of the host delta.
 */
describe("017 #1955 (Academy): the same rules over the other host config", () => {
  it("017 #1955.20: a signed-in direct arrival is sent to the LD-4 landing, never shown the form", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);

    expect(await landingOf(ACADEMY_FIXTURE, {})).toBe("/webinars");
    expect(redirect).toHaveBeenCalledTimes(1);
    // This host states no specialty memory, so the LD-4 read is never issued.
    expect(specialtyFetch).not.toHaveBeenCalled();
  });

  it("017 #1955.23: a hostile returnTo is not a redirect vector — the guard output lands, never the raw param", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);

    expect(
      await landingOf(ACADEMY_FIXTURE, {
        returnTo: "https://evil.example/steal",
      }),
    ).toBe("/webinars");
  });

  it("017 #1955.24: a guest still gets the door — no redirect, the form renders", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    expect(await landingOf(ACADEMY_FIXTURE, {})).toBe(null);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("021 EARS-2 (#2455): the Academy shows the carried эфир beside the sign-in form, as the canvas «Вход» draws it on both hosts", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });
    readReturnEvent.mockResolvedValue(FOUND);

    const shell = (await LoginRoute({
      config: ACADEMY_FIXTURE,
      searchParams: Promise.resolve({
        returnTo: "/webinars/prp-pri-gonartroze",
      }),
    })) as ReactElement<{
      returnContext?: unknown;
      children: ReactElement<{
        returnTarget?: string | null;
        returnContextPlate?: unknown;
      }>;
    }>;

    expect(shell.props.returnContext).toBeTruthy();
    expect(shell.props.children.props.returnContextPlate).toBeTruthy();
    expect(shell.props.children.props.returnTarget).toBe(
      "/webinars/prp-pri-gonartroze",
    );
    expect(readReturnEvent).toHaveBeenCalledWith(
      "/webinars/prp-pri-gonartroze",
    );
  });

  it.each([
    ["Витрина", DOCTOR_FIXTURE, "/events/prp-pri-gonartroze"],
    ["Академия", ACADEMY_FIXTURE, "/webinars/prp-pri-gonartroze"],
  ])(
    "021 EARS-10 (#2455): on %s an эфир read that could not tell keeps the target and draws no card; only «gone» drops it — the carried target and any parked copy",
    async (_host, config, target) => {
      resolveServerAuth.mockResolvedValue({ status: "guest" });
      readReturnEvent.mockResolvedValue({ status: "unavailable" });

      const kept = await doorOf(config, {
        returnTo: "/webinars/prp-pri-gonartroze",
      });
      expect(kept.props.returnTarget).toBe(target);
      expect(
        (kept.props as { returnTargetGone?: boolean }).returnTargetGone,
      ).toBe(false);

      readReturnEvent.mockResolvedValue(GONE);
      const dropped = await doorOf(config, {
        returnTo: "/webinars/prp-pri-gonartroze",
      });
      expect(dropped.props.returnTarget ?? null).toBe(null);
      expect(
        (dropped.props as { returnTargetGone?: boolean }).returnTargetGone,
      ).toBe(true);
    },
  );
});

/**
 * The mount's decision driven THROUGH the door to where the visitor lands. On the
 * Академия the middleware parks the same `returnTo` the mount reads (014 EARS-6),
 * so a door prop alone cannot prove the landing: the parked copy is the second
 * carrier, and the rule must hold across both.
 */
describe("021 EARS-10 (#2455): where a sign-in on the Академия lands", () => {
  const PARKING = RETURN_TARGET_PARKING;
  const COPY = resolveAuthFlowCopy(ACADEMY_FIXTURE).login;

  function park(target: string): void {
    document.cookie = `${PARKING.name}=${encodeURIComponent(target)}; Path=/`;
  }

  async function signInThrough(params: Params): Promise<void> {
    resolveServerAuth.mockResolvedValue({ status: "guest" });
    render(await doorOf(ACADEMY_FIXTURE, params));
    const user = userEvent.setup();
    await user.type(
      screen.getByLabelText(COPY.password.identifierLabel),
      "doc@example.com",
    );
    await user.type(
      screen.getByLabelText(COPY.password.passwordLabel, { selector: "input" }),
      "Sup3r$ecretPw!9",
    );
    await user.click(screen.getByTestId("password-login-submit"));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
  }

  afterEach(() => {
    document.cookie = `${PARKING.name}=; Path=/; Max-Age=0`;
  });

  it("021 EARS-10: an эфир that no longer exists is dropped on /login too — the parked copy is consumed, not used, and the visitor lands on the default", async () => {
    readReturnEvent.mockResolvedValue(GONE);
    park("/webinars/prp-pri-gonartroze");

    await signInThrough({ returnTo: "/webinars/prp-pri-gonartroze" });

    expect(push).toHaveBeenCalledWith(ACADEMY_FIXTURE.landing.afterLogin);
    expect(registerForEvent).not.toHaveBeenCalled();
    // Consumed exactly once: the dead page cannot come back on a later sign-in.
    expect(document.cookie).not.toContain(`${PARKING.name}=%2F`);
  });

  it("014 EARS-6: an arrival the mount did not judge still lands on the parked target", async () => {
    park("/webinars/prp-pri-gonartroze");

    await signInThrough({});

    expect(readReturnEvent).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/webinars/prp-pri-gonartroze");
  });

  it("006 EARS-6: an Academy room arrival still signs in INTO the room", async () => {
    park("/webinars/prp-pri-gonartroze/room");

    await signInThrough({ returnTo: "/webinars/prp-pri-gonartroze/room" });

    expect(push).toHaveBeenCalledWith("/webinars/prp-pri-gonartroze/room");
  });
});

/**
 * #2477 — the эфир is judged when the sign-in SUCCEEDS, not when /login
 * rendered: the same completion action the registration journey's `/verify`
 * step calls (`completionTargetAction`). An эфир unpublished or removed while
 * the page stood open lands the visitor where registration sends them in that
 * case — the LD-4 landing decided for the signed-in doctor — never on a 404.
 */
describe("021 EARS-10 (#2477): /login re-judges the carried эфир at sign-in, on both hosts", () => {
  const HOSTS = [
    ["the Academy", ACADEMY_FIXTURE, "/webinars/prp-pri-gonartroze"],
    ["the doctor storefront", DOCTOR_FIXTURE, "/events/prp-pri-gonartroze"],
  ] as const;
  const RETURN_TO = "/webinars/prp-pri-gonartroze";

  async function signInByPassword(config: AuthFlowHostConfig): Promise<void> {
    const copy = resolveAuthFlowCopy(config).login;
    resolveServerAuth.mockResolvedValue({ status: "guest" });
    render(await doorOf(config, { returnTo: RETURN_TO }));
    const user = userEvent.setup();
    await user.type(
      screen.getByLabelText(copy.password.identifierLabel),
      "doc@example.com",
    );
    await user.type(
      screen.getByLabelText(copy.password.passwordLabel, { selector: "input" }),
      "Sup3r$ecretPw!9",
    );
    await user.click(screen.getByTestId("password-login-submit"));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
  }

  async function signInByCode(config: AuthFlowHostConfig): Promise<void> {
    const copy = resolveAuthFlowCopy(config).login;
    resolveServerAuth.mockResolvedValue({ status: "guest" });
    document.elementFromPoint = () => document.body;
    render(await doorOf(config, { returnTo: RETURN_TO, method: "code" }));
    const user = userEvent.setup();
    await user.type(
      screen.getByLabelText(copy.otp.emailLabel),
      "doc@clinic.ru",
    );
    await user.click(screen.getByTestId("otp-send"));
    await screen.findByTestId("otp-verify");
    await user.click(screen.getByRole("textbox"));
    await user.keyboard("482913");
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
  }

  const SIGN_INS = [
    ["password", signInByPassword],
    ["code", signInByCode],
  ] as const;

  for (const [method, signIn] of SIGN_INS) {
    it.each(HOSTS)(
      `021 EARS-10: on %s an эфир gone since /login rendered lands a ${method} sign-in on the default landing, never the dead page`,
      async (_host, config) => {
        // Default landing as the mount decides it for an arrival with no эфир.
        resolveServerAuth.mockResolvedValue({ status: "guest" });
        const fallback = await guestLandingOf(config, {});
        cleanup();
        vi.clearAllMocks();
        forgetsSpecialty();
        // Render: the эфир answers. Completion: it is gone.
        readReturnEvent.mockResolvedValueOnce(FOUND).mockResolvedValue(GONE);

        await signIn(config);

        expect(readReturnEvent).toHaveBeenCalledTimes(2);
        expect(push).toHaveBeenCalledWith(fallback);
        expect(registerForEvent).not.toHaveBeenCalled();
      },
    );

    it.each(HOSTS)(
      `021 EARS-10: on %s an эфир still standing at a ${method} sign-in completes and lands on its page`,
      async (_host, config, eventPage) => {
        readReturnEvent.mockResolvedValue(FOUND);

        await signIn(config);

        expect(readReturnEvent).toHaveBeenCalledTimes(2);
        expect(push).toHaveBeenCalledWith(eventPage);
      },
    );
  }

  it("021 EARS-10: an arrival that carries no эфир gets no completion action — nothing to re-judge", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });
    type DoorProps = { resolveCompletionTarget?: unknown };
    const direct = (await doorOf(
      DOCTOR_FIXTURE,
      {},
    )) as unknown as ReactElement<DoorProps>;
    const account = (await doorOf(DOCTOR_FIXTURE, {
      returnTo: "/account",
    })) as unknown as ReactElement<DoorProps>;

    expect(direct.props.resolveCompletionTarget).toBeUndefined();
    expect(account.props.resolveCompletionTarget).toBeUndefined();
  });
});

/**
 * #2333 — the guest render decides the landing with NO session, so the mount
 * also hands the door the server action that decides it again once the sign-in
 * has set one. Only where that decision can change: a specialty-aware host, and
 * a landing that is the LD-4 arrival decision rather than a carried target.
 */
describe("021 EARS-3 (#2333): the door gets the signed-in re-decision where it can change", () => {
  type DoorProps = { resolveSignedInLanding?: () => Promise<string> };

  async function actionOf(config: AuthFlowHostConfig, params: Params) {
    resolveServerAuth.mockResolvedValue({ status: "guest" });
    const door = (await doorOf(
      config,
      params,
    )) as unknown as ReactElement<DoorProps>;
    return door.props.resolveSignedInLanding;
  }

  it("021 EARS-3: a guest direct arrival on the doctor storefront carries the re-decision", async () => {
    expect(await actionOf(DOCTOR_FIXTURE, {})).toBeTypeOf("function");
  });

  it("005 EARS-2: a carried validated target is the landing — nothing to re-decide", async () => {
    readReturnEvent.mockResolvedValue(FOUND);

    expect(
      await actionOf(DOCTOR_FIXTURE, {
        returnTo: "/webinars/prp-pri-gonartroze",
      }),
    ).toBeUndefined();
    expect(
      await actionOf(DOCTOR_FIXTURE, { returnTo: "/account" }),
    ).toBeUndefined();
  });

  it("006 EARS-6: a doctor-room return is a carried target — no re-decision, the door lands in the room", async () => {
    const door = (await doorOf(DOCTOR_FIXTURE, {
      returnTo: "/events/cardio-live/room",
    })) as unknown as ReactElement<DoorProps & { landing: string }>;

    expect(door.props.resolveSignedInLanding).toBeUndefined();
    expect(door.props.landing).toBe("/events/cardio-live/room");
  });

  it("021 EARS-3: the Academy's constant landing gets no re-decision", async () => {
    expect(await actionOf(ACADEMY_FIXTURE, {})).toBeUndefined();
  });
});

/**
 * 003 EARS-43 — `/login?method=code` opens the sign-in card on the email-code
 * method (003-design: «`/login?method=code` preselects the email-code method»).
 * A closed allow-list: only `code` preselects «По коду»; anything else, or no
 * param, keeps the default «Пароль». The tab bar stays — the visitor can still
 * switch — and the carried `returnTo` is handled exactly as without the param.
 */
describe("003 EARS-43: /login?method=code opens sign-in by code", () => {
  /** Which method tab the rendered door has selected. */
  async function selectedMethodOf(
    config: AuthFlowHostConfig,
    params: Params,
  ): Promise<"password" | "otp"> {
    render(await doorOf(config, params));
    const otp = screen.getByTestId("login-method-otp");
    const password = screen.getByTestId("login-method-password");
    expect(otp.getAttribute("aria-selected")).not.toBe(
      password.getAttribute("aria-selected"),
    );
    return otp.getAttribute("aria-selected") === "true" ? "otp" : "password";
  }

  for (const [host, config] of [
    ["doctor", DOCTOR_FIXTURE],
    ["Academy", ACADEMY_FIXTURE],
  ] as const) {
    it(`003 EARS-43: on the ${host} host, method=code preselects «По коду» and keeps returnTo=/account`, async () => {
      resolveServerAuth.mockResolvedValue({ status: "guest" });
      const params = { method: "code", returnTo: "/account" };

      expect(await selectedMethodOf(config, params)).toBe("otp");
      cleanup();
      const door = (await doorOf(config, params)) as unknown as ReactElement<{
        landing: string;
        returnTo?: string | null;
      }>;
      expect(door.props.landing).toBe("/account");
      expect(door.props.returnTo).toBe("/account");
    });

    it(`003 EARS-43: on the ${host} host, no method param keeps «Пароль»`, async () => {
      resolveServerAuth.mockResolvedValue({ status: "guest" });

      expect(await selectedMethodOf(config, {})).toBe("password");
    });

    it(`003 EARS-43: on the ${host} host, an unknown method value keeps «Пароль» and is not echoed`, async () => {
      resolveServerAuth.mockResolvedValue({ status: "guest" });

      for (const method of ["bogus", "otp", "CODE", "", "<script>"]) {
        expect(await selectedMethodOf(config, { method })).toBe("password");
        expect(document.body.innerHTML).not.toContain("<script>");
        cleanup();
      }
    });
  }

  it("003 EARS-43: a repeated method param takes its FIRST value, like returnTo", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    expect(
      await selectedMethodOf(DOCTOR_FIXTURE, { method: ["code", "password"] }),
    ).toBe("otp");
    cleanup();
    expect(
      await selectedMethodOf(DOCTOR_FIXTURE, { method: ["password", "code"] }),
    ).toBe("password");
  });

  it("003 EARS-43: the preselection is not a lock — the visitor can still switch to «Пароль»", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });
    const user = userEvent.setup();

    render(await doorOf(DOCTOR_FIXTURE, { method: "code" }));
    await user.click(screen.getByTestId("login-method-password"));

    await waitFor(() =>
      expect(
        screen
          .getByTestId("login-method-password")
          .getAttribute("aria-selected"),
      ).toBe("true"),
    );
  });
});

/**
 * 003 EARS-44 — `/login?method=code&handoff=<ref>` hands the Congress sign-in
 * reference to the door, which redeems it once. The mount reads it through a
 * CLOSED shape check (32 random bytes, base64url = 43 characters): anything
 * else is never sent to the api — the page falls back to the EARS-43 state the
 * same way a refused reference does. Without `method=code` there is no hand-off.
 */
describe("003 EARS-44: /login hands a well-formed hand-off reference to the door", () => {
  const REF = "Ab-_0123456789abcdefghijklmnopqrstuvwxyzABC";

  async function handoffOf(
    config: AuthFlowHostConfig,
    params: Params,
  ): Promise<string | null | undefined> {
    const door = (await doorOf(config, params)) as unknown as ReactElement<{
      handoffRef?: string | null;
    }>;
    return door.props.handoffRef;
  }

  for (const [host, config] of [
    ["doctor", DOCTOR_FIXTURE],
    ["Academy", ACADEMY_FIXTURE],
  ] as const) {
    it(`003 EARS-44: on the ${host} host, method=code&handoff=<43-char base64url> hands the reference to the door`, async () => {
      resolveServerAuth.mockResolvedValue({ status: "guest" });

      expect(
        await handoffOf(config, {
          method: "code",
          handoff: REF,
          returnTo: "/account",
        }),
      ).toBe(REF);
    });
  }

  it("003 EARS-44: a malformed reference is never handed over, so nothing is sent", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    for (const handoff of [
      "",
      REF.slice(1),
      `${REF}x`,
      `${REF.slice(1)}=`,
      `${REF.slice(1)}+`,
      "<script>alert(1)</script>",
    ]) {
      expect(
        await handoffOf(DOCTOR_FIXTURE, { method: "code", handoff }),
      ).toBeNull();
    }
  });

  it("003 EARS-44: a repeated handoff param takes its FIRST value, like returnTo", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    expect(
      await handoffOf(DOCTOR_FIXTURE, { method: "code", handoff: [REF, "x"] }),
    ).toBe(REF);
  });

  it("003 EARS-44: without method=code the reference is not redeemed", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    expect(await handoffOf(DOCTOR_FIXTURE, { handoff: REF })).toBeNull();
  });

  for (const [host, config] of [
    ["doctor", DOCTOR_FIXTURE],
    ["Academy", ACADEMY_FIXTURE],
  ] as const) {
    it(`003 EARS-44 (#2659): on the ${host} host, a SIGNED-IN visitor with a link that is NOT their own gets the door (no redirect), handed the reference, the carried landing and the signed-in flag`, async () => {
      resolveServerAuth.mockResolvedValue(DOCTOR);

      const door = (await doorOf(config, {
        method: "code",
        handoff: REF,
        returnTo: "/account/congress",
      })) as unknown as ReactElement<{
        handoffRef?: string | null;
        landing: string;
        signedIn?: boolean;
      }>;

      expect(redirect).not.toHaveBeenCalled();
      expect(door.props.handoffRef).toBe(REF);
      expect(door.props.landing).toBe("/account/congress");
      expect(door.props.signedIn).toBe(true);
    });
  }

  for (const [host, config] of [
    ["doctor", DOCTOR_FIXTURE],
    ["Academy", ACADEMY_FIXTURE],
  ] as const) {
    it(`003 EARS-44 (#2951): on the ${host} host, a SIGNED-IN visitor opening their OWN hand-off link is redirected by the server to the carried target — no login page is rendered`, async () => {
      resolveServerAuth.mockResolvedValue(DOCTOR);
      resolveOwnHandoff.mockResolvedValue(true);

      expect(
        await landingOf(config, {
          method: "code",
          handoff: REF,
          returnTo: "/account/congress",
        }),
      ).toBe("/account/congress");
      // The ownership question is asked with the reference and the request's
      // own headers (the fingerprint-bound session rides them).
      expect(resolveOwnHandoff).toHaveBeenCalledWith(REF, expect.any(Headers));
    });

    it(`003 EARS-44 (#2951): on the ${host} host, an OWN link without a carried target lands where the door would have sent them — this host's arrival landing`, async () => {
      resolveServerAuth.mockResolvedValue(DOCTOR);
      resolveOwnHandoff.mockResolvedValue(true);

      expect(await landingOf(config, { method: "code", handoff: REF })).toBe(
        config.landing.afterLogin,
      );
    });
  }

  it("003 EARS-44 (#2951): a guest's hand-off link never asks the ownership question — there is no session to own it", async () => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });

    await doorOf(DOCTOR_FIXTURE, {
      method: "code",
      handoff: REF,
      returnTo: "/account/congress",
    });
    expect(resolveOwnHandoff).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("003 EARS-44 (#2659): a signed-in visitor with a MALFORMED reference is still sent off /login (#1955)", async () => {
    resolveServerAuth.mockResolvedValue(DOCTOR);

    expect(
      await landingOf(DOCTOR_FIXTURE, {
        method: "code",
        handoff: "not-a-reference",
        returnTo: "/account/congress",
      }),
    ).toBe("/account/congress");
  });
});

/** #2981 — the site key is runtime env, read by the mount per request. */
describe("2981: the sign-in door's site key comes from runtime env", () => {
  type Configured = { config: AuthFlowHostConfig };

  beforeEach(() => {
    resolveServerAuth.mockResolvedValue({ status: "guest" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("2981: a set SMARTCAPTCHA_SITE_KEY reaches the door; unset hands it no key", async () => {
    vi.stubEnv("SMARTCAPTCHA_SITE_KEY", "ysc1_runtime");
    const keyed = (await doorOf(ACADEMY_FIXTURE, {}))
      .props as unknown as Configured;
    expect(keyed.config.botProtection?.siteKey).toBe("ysc1_runtime");

    vi.stubEnv("SMARTCAPTCHA_SITE_KEY", undefined);
    const keyless = (await doorOf(DOCTOR_FIXTURE, {}))
      .props as unknown as Configured;
    expect(keyless.config.botProtection?.siteKey).toBeUndefined();
  });
});
