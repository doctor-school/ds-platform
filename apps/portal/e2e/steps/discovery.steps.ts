import { landOnPlayerPage, waitForPlayerPageReady } from "@ds/e2e/page-ready";
import { expect, type Page, type Response } from "@playwright/test";
import { reachFeedCard } from "@ds/e2e/feed-card";
import { Given, Then, When } from "../support/fixtures";

/**
 * 004 discovery-journey step definitions (#559) — the browser translation of the
 * requirements Verification `all` row: a guest opens a sponsor-distributed direct
 * link → reads the page → opens the listing → clicks a card → back, across the
 * upcoming / live / ended / hidden lifecycle states, driven on the live dev
 * stand. The whole journey rides a non-Moscow timezone (playwright.config `bdd`
 * project, America/New_York) to exercise 004 EARS-12 as amended 2026-10-02.
 *
 * 004 is the PUBLIC read side — every step here is a genuine GUEST (cookies cleared,
 * no session), unlike the 005 registration journey. Fixture events are the shared
 * seeded lifecycle events (apps/api/scripts/seed-events.ts, the 004↔007 seam); the
 * slugs are read from env so a stand with differently-named fixtures can override
 * them (the defaults match the shared seed script's slugs).
 *
 * Step titles are DISTINCT from the 005 registration-journey steps
 * (registration.steps.ts) — playwright-bdd merges every step file into one registry,
 * so a duplicated title would be an ambiguous-step error. The shared Background step
 * («the live dev stand is available») is intentionally reused, not redefined.
 */

const SEED = {
  upcoming:
    process.env.E2E_JOURNEY_SLUG_UPCOMING ??
    process.env.E2E_WEBINAR_SLUG ??
    "seed-005-upcoming",
  live: process.env.E2E_WEBINAR_SLUG_LIVE ?? "seed-005-live",
  ended:
    process.env.E2E_JOURNEY_SLUG_ENDED ??
    process.env.E2E_WEBINAR_SLUG_ENDED ??
    "seed-005-ended",
  hidden:
    process.env.E2E_JOURNEY_SLUG_HIDDEN ??
    process.env.E2E_WEBINAR_SLUG_HIDDEN ??
    "seed-005-hidden",
} as const;

const PARTICIPATE = "Участвовать";
const documents = new WeakMap<Page, Response>();

/**
 * The `bdd` project's viewer zone, America/New_York, as `formatEventTime` labels
 * it: «GMT-4» under daylight time, «GMT-5» under standard time — whichever the
 * card's own instant falls in.
 */
const VIEWER_ZONE_LABEL = /GMT-[45]/;

/** Map an EARS-4 outline `state` token to its seeded slug. */
function slugForState(state: string): string {
  switch (state) {
    case "published":
      return SEED.upcoming;
    case "live":
      return SEED.live;
    case "ended":
      return SEED.ended;
    case "hidden":
      return SEED.hidden;
    default:
      throw new Error(`unknown lifecycle state token: ${state}`);
  }
}

// ── The connected discovery arc (EARS-1/EARS-8) ──────────────────────────────

Given(
  "a guest opens the seeded upcoming event by its direct link",
  async ({ page, context, world }) => {
    world.slug = SEED.upcoming;
    // A genuine guest — no session cookie rides the request, so the public 004
    // page renders (never a per-user state, never a soft-wall).
    await context.clearCookies();
    const response = await page.goto(`/webinars/${world.slug}`, {
      waitUntil: "domcontentloaded",
    });
    if (!response?.ok()) throw new Error("Missing public event document");
    documents.set(page, response);
  },
);

Then(
  "the full event page is server-rendered without authentication",
  async ({ page }) => {
    // EARS-1: complete HTML, no "log in to view" soft-wall.
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(
      /авторизуйтесь|войдите для просмотра/i,
    );
  },
);

Then(
  "the page carries the title, a start time in the viewer's zone, and one «Участвовать» CTA",
  async ({ page }) => {
    // EARS-2/EARS-3: the decision set is present (title + start time) and there is
    // EXACTLY ONE primary participation CTA (the guest register handoff).
    await expect(page.getByRole("heading", { level: 1 })).not.toBeEmpty();
    await expectEventTime(page);
    await expect(
      page.getByRole("link", { name: PARTICIPATE, exact: true }),
    ).toHaveCount(1);
  },
);

When(
  "the guest opens the upcoming-broadcasts listing",
  async ({ page, context }) => {
    await context.clearCookies();
    await page.goto("/webinars", { waitUntil: "networkidle" });
    // Cold-compile guard: on a Next dev stand the route's very first render can
    // beat the seeded read model and paint the empty-state; a single reload lets the
    // populated list settle. A genuinely empty listing still shows the empty-state
    // after the reload, so this never masks a real regression (it just removes a
    // first-compile race from the seeded discovery arc).
    const emptyState = page.getByTestId("events-feed-empty");
    if (await emptyState.isVisible().catch(() => false)) {
      await page.reload({ waitUntil: "networkidle" });
    }
  },
);

Then(
  "the seeded upcoming event appears as a card labeled with the viewer's zone",
  async ({ page, world }) => {
    // EARS-8: the seeded upcoming event is a card linking to its page. The seed
    // is an online event, so after hydration its time plate reads in the
    // viewer's zone with that zone's label (004 «Amendment — 2026-10-02»).
    // The feed pages by 10 (019 LD-2), so the guest scans through «Показать
    // ещё» until the card is on screen (#3229).
    const card = await reachFeedCard(
      page,
      page.locator(`a[href="/webinars/${world.slug}"]`),
    );
    await expect(card).toBeVisible();
    await expect(card.locator("[data-time-plate]")).toContainText(
      VIEWER_ZONE_LABEL,
    );
  },
);

When("the guest activates that listing card", async ({ page, world }) => {
  await page.locator(`a[href="/webinars/${world.slug}"]`).first().click();
});

Then("the guest lands on that same event's page", async ({ page, world }) => {
  // EARS-8 → EARS-1: clicking the card navigates to the correct event page.
  await landOnPlayerPage(page, new RegExp(`/webinars/${world.slug}(?:$|[?#])`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

When("the guest navigates back to the listing", async ({ page }) => {
  // The browser back button — the closing leg of the discovery arc.
  await page.goBack({ waitUntil: "domcontentloaded" });
});

Then("the upcoming-broadcasts listing is shown again", async ({ page }) => {
  await page.waitForURL(/\/webinars(?:$|[?#])/);
  // The always-present poster header proves we are back on the listing surface.
  await expect(page.getByText("Расписание эфиров").first()).toBeVisible();
});

// ── Lifecycle renders from the single state machine (EARS-4) ──────────────────

Given(
  "a guest opens the seeded {string} event by its direct link",
  async ({ page, context, world }, state: string) => {
    world.slug = slugForState(state);
    await context.clearCookies();
    await page.goto(`/webinars/${world.slug}`, {
      waitUntil: "domcontentloaded",
    });
  },
);

Then(
  "the event page hero shows the {string} lifecycle signal",
  async ({ page }, badge: string) => {
    // EARS-4: the hero lifecycle badge reflects the state machine — never a
    // contradictory signal. The upcoming badge carries the Stage-B countdown
    // suffix «Скоро · через N дней» (#3229 slot run; the same reading as
    // `event-page.e2e.spec.ts` EARS-4), so the badge is the WHOLE text or its head.
    await expect(
      page.getByText(new RegExp(`^${badge}(\\s·\\s.+)?$`)).first(),
    ).toBeVisible();
  },
);

Then(
  "the participation affordance matches the {string} lifecycle state",
  async ({ page }, state: string) => {
    const cta = page.getByRole("link", { name: PARTICIPATE, exact: true });
    if (state === "published" || state === "live") {
      // Registrable states carry EXACTLY ONE «Участвовать» CTA (register-during-live
      // is a normal path — the room is 006/#584, never a `/room` link here).
      await expect(cta).toHaveCount(1);
    } else {
      // `ended` carries NO participation affordance — never a dead link (EARS-4).
      await expect(cta).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Записаться", exact: true }),
      ).toHaveCount(0);
    }
  },
);

// ── Hidden direct link degrades gracefully (EARS-5) ─────────────────────────

Given(
  "a guest opens the seeded hidden event by its direct link",
  async ({ page, context, world }) => {
    world.slug = SEED.hidden;
    await context.clearCookies();
    // Capture the response so the reachable-200 assertion can read the status.
    world.lastStatus =
      (
        await page.goto(`/webinars/${world.slug}`, {
          waitUntil: "domcontentloaded",
        })
      )?.status() ?? 0;
  },
);

Then(
  "the hidden page is a reachable 200 on the same URL, not a 404 or a redirect",
  async ({ page, world }) => {
    // EARS-5 (owner variant «а»): a previously-distributed link degrades to a
    // reachable page in place — never a 404 dead-end, never a 3xx bounce.
    expect(world.lastStatus).toBe(200);
    expect(new URL(page.url()).pathname).toBe(`/webinars/${world.slug}`);
  },
);

Then(
  "the «мероприятие скрыто» notice is shown with no participation CTA",
  async ({ page }) => {
    await expect(
      page.getByText("Скрыто", { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByText("Мероприятие скрыто").first()).toBeVisible();
    // No participation affordance in any of its verbs (the fourth CTA-less render).
    await expect(
      page.getByRole("link", { name: PARTICIPATE, exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Записаться", exact: true }),
    ).toHaveCount(0);
  },
);

// ── Server and hydrated event time (004 EARS-12) ────────────────────────────

async function expectEventTime(page: Page) {
  const response = documents.get(page);
  if (!response) throw new Error("Missing direct-link response");
  const read = await page.request.get(
    `/v1/public/events/${encodeURIComponent(SEED.upcoming)}`,
  );
  expect(read.status()).toBe(200);
  const event = (await read.json()) as { startsAt: string; format: string };
  expect(["online", "hybrid", "offline"]).toContain(event.format);
  const instant = new Date(event.startsAt);
  const moscow = "Europe/Moscow";
  const time = (timeZone: string) => {
    const clock = new Intl.DateTimeFormat("ru-RU", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(instant);
    const zone =
      timeZone === moscow
        ? "МСК"
        : new Intl.DateTimeFormat("en-US", {
            timeZone,
            timeZoneName: "shortOffset",
          })
            .formatToParts(instant)
            .find((part) => part.type === "timeZoneName")!.value;
    return `${clock} (${zone})`;
  };
  // Read the original navigation without running Next's hydration scripts.
  const hero = await page.evaluate(
    (html) =>
      new DOMParser()
        .parseFromString(html, "text/html")
        .querySelector('[data-testid="event-page-hero"]')?.textContent,
    await response.text(),
  );
  expect(hero).toContain(time(moscow));
  await waitForPlayerPageReady(page);
  const zone = event.format === "offline" ? moscow : "America/New_York";
  await expect(page.getByTestId("event-page-hero")).toContainText(time(zone));
}

Then(
  "every time on the page is labeled МСК with no drift to the viewer timezone",
  async ({ page }) => {
    await expectEventTime(page);
  },
);

Then(
  "every online or hybrid card time reads in the viewer's zone and every offline card time in МСК",
  async ({ page }) => {
    const cards = page
      .getByTestId("events-feed")
      .locator("[data-webinar-card]");
    await expect(cards.first()).toBeVisible();
    const count = await cards.count();
    for (let index = 0; index < count; index++) {
      const card = cards.nth(index);
      const format = (
        (await card.locator("[data-event-format-label]").textContent()) ?? ""
      ).trim();
      const plate = card.locator("[data-time-plate]");
      if (format === "Очно") {
        // An offline event is attended at the venue: its time stays Moscow time.
        await expect(plate).toContainText("МСК");
      } else {
        // Online and hybrid re-format to the viewer's zone after hydration.
        expect(["Онлайн", "Очно и онлайн"]).toContain(format);
        await expect(plate).toContainText(VIEWER_ZONE_LABEL);
        await expect(plate).not.toContainText("МСК");
      }
    }
  },
);
