import { test, expect, type Page } from "@playwright/test";

import { doorPath } from "./support/sign-in-door";

/**
 * 021 EARS-2 (#1538) — the return context in the left half of the split.
 *
 * The browser tier of the clause, and the only tier that can prove what it
 * actually asserts. Three things have to hold together, and none of them is
 * observable from a unit test of the card:
 *
 *   1. the event the doctor came for renders in the SPLIT'S LEFT HALF — the
 *      brand panel — on the wide layout, through the ONE canonical event-card
 *      unit (`data-webinar-card`, `@ds/design-system`), never a second card
 *      built for this surface;
 *   2. NO back-navigation control exists anywhere in that card's subtree — the
 *      owner's explicit condition on the Stage-A pick F-021-2 Б, asserted as a
 *      count of zero links and zero buttons so no future addition can slip one
 *      in;
 *   3. with no resolvable `returnTo` the slot is ABSENT from the tree rather
 *      than an empty frame, and the form stays fully usable (EARS-3's
 *      honest-empty rule; EARS-3's own fuller direct-arrival copy is #1539, not
 *      this slice).
 *
 * Plus the 390 collapse of EARS-16: the same card becomes the background plate
 * ABOVE the form, and exactly one of the two renders per viewport.
 *
 * #3172 — the door renders on the sign-in host: the storefront's `/register`
 * is a 303 entry that records the target as the auth request's intent, and
 * the host resolves the event SERVER-side against this tier's double
 * (`support/sign-in-entry-api.mjs`), before any byte the browser could
 * intercept.
 *
 * Every arrival URL below is the CANONICAL return target 005 EARS-2 defined and
 * the server-side `ParticipationCta` resolver produces — `?returnTo=/webinars/<slug>` — so the tier
 * exercises the same vocabulary the gate emits, never a surface-local one.
 */

/** The slug the upstream double answers for; anything else is a real 404. */
const KNOWN = "prp-pri-gonartroze";

/**
 * The canonical arrival URL for a gate hand-off, built the way the producer
 * builds it (`apps/api/src/events/participation-cta.resolver.ts` → `cta.href`):
 * a same-origin `/webinars/<slug>` return target under the `returnTo` param.
 */
function arrival(slug: string): string {
  // #3172 — the storefront entry records the target as the EARS-71 intent
  // (pinned on the doctor tier, `storefront-entry.spec.ts`); the sign-in
  // host renders the door from it.
  return doorPath("doctor", "register", { eventTarget: slug });
}
const TITLE = "PRP при гонартрозе: показания, протоколы, ошибки";

/** The invariant, asserted over the whole subtree rather than element by element. */
async function expectNoWayBack(page: Page, testId: string) {
  const card = page.getByTestId(testId).locator("[data-webinar-card]");
  await expect(card).toHaveCount(1);
  await expect(
    card.locator("a"),
    "a link inside the return-context card",
  ).toHaveCount(0);
  await expect(
    card.locator("button"),
    "a button inside the return-context card",
  ).toHaveCount(0);
}

test.describe("021 EARS-2: the return context on the wide layout", () => {
  // 004 EARS-12: an online event reads in the viewer's zone, so the browser's
  // zone is pinned rather than inherited from the machine running the tier.
  test.use({
    viewport: { width: 1440, height: 900 },
    timezoneId: "Asia/Bangkok",
  });

  test("021 EARS-2.1: the gate event renders in the split's left half through the shared card unit", async ({
    page,
  }) => {
    await page.goto(arrival(KNOWN));

    const panel = page.getByTestId("return-context-panel");
    await expect(panel).toBeVisible();
    // The left half IS the brand panel — the context takes the place of its
    // value prop rather than standing anywhere else on the page.
    await expect(
      page.getByTestId("auth-brand-panel").getByTestId("return-context-panel"),
    ).toHaveCount(1);
    await expect(panel).toContainText("Вы вернётесь к этому событию");
    await expect(panel.locator("[data-webinar-card]")).toContainText(TITLE);
    await expect(panel.locator("[data-webinar-card]")).toContainText(
      "Школа ортобиологии",
    );
    // The double's event is online: it reads in the viewer's zone with its
    // label (004 EARS-12) — 16:00Z is 23:00 in Asia/Bangkok (МСК+4), not plain МСК.
    // The fixture offers no in-person event: the unit tier pins the clock of its
    // city, and МСК for one without a city.
    const card = panel.locator("[data-webinar-card]");
    await expect(card).toContainText("23:00");
    await expect(card).toContainText("МСК+4");
    await expect(card).not.toContainText(/МСК(?!\+4)/u);

    // The panel is genuinely to the LEFT of the form column (#237 column order).
    const panelBox = await panel.boundingBox();
    const formBox = await page
      .getByTestId("registration-form-card")
      .boundingBox();
    expect(panelBox && formBox).toBeTruthy();
    expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(formBox!.x + 1);

    // The form is untouched by the context beside it.
    await expect(page.getByTestId("register-email")).toBeVisible();
    await expect(page.getByTestId("register-password")).toBeVisible();
  });

  test("021 EARS-2.2: the card carries no back-navigation control at all", async ({
    page,
  }) => {
    await page.goto(arrival(KNOWN));
    await expectNoWayBack(page, "return-context-panel");
  });

  test("021 EARS-2.3: exactly one return-context render exists per viewport", async ({
    page,
  }) => {
    await page.goto(arrival(KNOWN));

    await expect(page.getByTestId("return-context-panel")).toBeVisible();
    // The mobile plate is in the DOM but `display:none` at this width, so the
    // event is announced ONCE — the same one-per-viewport rule the wordmark has.
    await expect(page.getByTestId("return-context-plate")).toBeHidden();
    await expect(page.locator("[data-webinar-card]:visible")).toHaveCount(1);
  });

  test("021 EARS-2.4: with no return context the slot is absent, not an empty frame", async ({
    page,
  }) => {
    await page.goto(doorPath("doctor", "register"));

    await expect(page.getByTestId("return-context-panel")).toHaveCount(0);
    await expect(page.getByTestId("return-context-plate")).toHaveCount(0);
    await expect(page.getByTestId("registration-return-context")).toHaveCount(
      0,
    );
    await expect(page.locator("[data-webinar-card]")).toHaveCount(0);
    // The left half falls back to the brand panel's value prop — the panel is
    // still there, it just carries no reserved or dashed context frame.
    await expect(page.getByTestId("auth-brand-panel")).toBeVisible();
    await expect(page.getByTestId("registration-form-card")).toBeVisible();
    await expect(page.getByTestId("register-email")).toBeVisible();
  });

  test("021 EARS-2.5: an unresolvable `returnTo` is absence too, never a broken card", async ({
    page,
  }) => {
    // A real not-found from the api — a stale, deleted or draft event, and the
    // shape a hand-typed URL takes. It must degrade to the same absence as no
    // param at all rather than surfacing an error on the door.
    await page.goto(arrival("net-takogo-sobytiya"));

    await expect(page.getByTestId("return-context-panel")).toHaveCount(0);
    await expect(page.locator("[data-webinar-card]")).toHaveCount(0);
    await expect(page.getByTestId("registration-form-card")).toBeVisible();
    await expect(page.getByTestId("register-email")).toBeVisible();

    // And a target the shared open-redirect guard rejects (005 EARS-2,
    // `parseReturnTarget`) never even reaches the read: no card, no error, and
    // the door still opens. The guard is the only parser this surface has, so a
    // cross-origin value is absence rather than a fetch of anything.
    // On the sign-in host a browser-sent `returnTo` is never read: only the
    // entry intent is (EARS-71), and the storefront entry records none for a
    // cross-origin target (doctor tier, `storefront-entry.spec.ts`).
    await page.goto(
      `${doorPath("doctor", "register")}&returnTo=${encodeURIComponent("https://evil.example/webinars/" + KNOWN)}`,
    );
    await expect(page.getByTestId("return-context-panel")).toHaveCount(0);
    await expect(page.locator("[data-webinar-card]")).toHaveCount(0);
    await expect(page.getByTestId("register-email")).toBeVisible();
  });
});

test.describe("021 #1945: the landing a gate arrival is promised", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("021 #1945: the published landing is this host's own event route, not the academy's", async ({
    page,
  }) => {
    await page.goto(arrival(KNOWN));

    // The canonical return target stays `/webinars/<slug>` — it is the ONE
    // vocabulary the guard speaks — but `/webinars/*` is an ACADEMY route and is
    // not served on doctor.school at all, so the landing this route publishes
    // (consumed by the EARS-10 confirmation hop) must be the storefront's own
    // `/events/<slug>` page (020-design §1). Publishing the target verbatim is
    // what sent a freshly confirmed doctor to a 404.
    await expect(page.locator("[data-registration-landing]")).toHaveAttribute(
      "data-registration-landing",
      `/events/${KNOWN}`,
    );
  });
});

test.describe("021 EARS-2: the 390 collapse", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("021 EARS-2.6: at 390 the same card is the background plate above the form", async ({
    page,
  }) => {
    await page.goto(arrival(KNOWN));

    const plate = page.getByTestId("return-context-plate");
    await expect(plate).toBeVisible();
    await expect(plate.locator("[data-webinar-card]")).toContainText(TITLE);
    // The panel render is gone with the brand panel itself.
    await expect(page.getByTestId("return-context-panel")).toBeHidden();
    await expect(page.locator("[data-webinar-card]:visible")).toHaveCount(1);

    // ABOVE the form, not beside or below it.
    const plateBox = await plate.boundingBox();
    const formBox = await page
      .getByTestId("registration-form-card")
      .boundingBox();
    expect(plateBox && formBox).toBeTruthy();
    expect(plateBox!.y + plateBox!.height).toBeLessThanOrEqual(formBox!.y + 1);

    await expectNoWayBack(page, "return-context-plate");

    const overflows = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflows, "horizontal overflow at 390").toBe(false);
  });
});
