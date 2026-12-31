import {
  landOnPlayerPage,
  settleClientTurn,
  waitForClientReady,
} from "../lib/page-ready.js";
import {
  expect,
  type Locator,
  type Page,
  type Request,
  type Route,
} from "@playwright/test";
import {
  GOLDEN_EMPTY_SCOPE_SPECIALTY,
  GOLDEN_EMPTY_SPECIALTY,
  golden,
} from "@ds/db/seed/golden";

import {
  ADMIN_ORIGIN,
  createPublishedEvent,
  createPublishedEventKind,
  ensureEventKindRetired,
  retireEventFromStorefronts,
  retireEventKind,
  signInAsAdmin,
} from "../admin/index.js";
import { baseUrlFor, hostById, type HostConfig } from "../hosts.js";
import { type PillEntry, shownDayOf, shownZoneOf } from "../lib/month-pills.js";
import { chooseGuestSpecialty } from "../lib/specialty-choice.js";
import {
  After,
  Before,
  Given,
  Then,
  When,
  type EditorWrites,
  type EventsFeedWorld,
  type StepWorld,
} from "./support/fixtures.js";

/**
 * 019 — the doctor events feed (`/events`) on the golden slot (Issue #2256,
 * #1530). The scenarios live in `019-scenarios.feature` → «The doctor events
 * journeys on the golden dataset». Every count, date and title the feed shows is
 * read from the slot; the only named facts are the golden live doctors'
 * broadcast and the Academy-audience golden upcoming broadcast (EARS-16).
 */
const LIVE = {
  slug: golden.events.live.slug,
  title: "Идущий сейчас эфир (эталон)",
};
const EXPERTS_UPCOMING = {
  slug: golden.events.upcoming.slug,
  title: "Предстоящий эфир (эталон)",
};
const FORMAT_IDS: Readonly<Record<string, string>> = {
  Онлайн: "online",
  Очно: "offline",
  "Очно и онлайн": "hybrid",
};
const DAY_WITH_EVENTS = /, \d+ событи[йея]$/u;
/** The facet parameters of the doctor set (019 LD-1). */
const FACET_PARAMS = ["format", "kind", "city", "specialty", "q", "nmo"];

function feedOf(world: StepWorld): EventsFeedWorld {
  world.eventsFeed ??= { history: [] };
  return world.eventsFeed;
}

function pathAndQuery(page: Page): string {
  const url = new URL(page.url());
  return `${url.pathname}${url.search}`;
}

function params(page: Page): URLSearchParams {
  return new URL(page.url()).searchParams;
}

/** Server-rendered links are live before their client handlers (#2253). */
async function settle(page: Page): Promise<void> {
  await waitForClientReady(page);
}

async function openFeed(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await settle(page);
  await expect(page.getByTestId("events-feed")).toBeVisible();
}

function filterPanel(page: Page): Locator {
  return page.getByTestId("events-column").getByRole("region", {
    name: "Фильтры",
  });
}

function feedCards(page: Page): Locator {
  return page.getByTestId("events-feed").locator("[data-webinar-card]");
}

function liveStrip(page: Page): Locator {
  return page
    .getByTestId("events-live-block")
    .getByTestId("live-event-strip")
    .filter({
      has: page.locator(`a[href="/events/${LIVE.slug}"]`, {
        hasText: LIVE.title,
      }),
    });
}

/** Activate «Показать ещё» and wait until the wider reading has rendered. */
async function showMore(page: Page, world: StepWorld): Promise<string> {
  const more = page.getByTestId("events-feed-show-more");
  await expect(more).toBeVisible();
  const href = await more.getAttribute("href");
  expect(href, "«Показать ещё» carries the wider extent").toBeTruthy();
  feedOf(world).history.push(pathAndQuery(page));
  await more.click();
  await page.waitForURL((url) => `${url.pathname}${url.search}` === href);
  await expect(page.getByTestId("events-feed")).toBeVisible();
  return href!;
}

async function expectFacetsApplied(
  page: Page,
  tense: "past" | null,
  formats: string[],
): Promise<void> {
  const query = params(page);
  expect(query.get("tense")).toBe(tense);
  expect(query.getAll("format").sort()).toEqual(
    formats.map((label) => FORMAT_IDS[label]).sort(),
  );
  await expect(filterPanel(page)).toContainText(`Применено: ${formats.length}`);
}

async function expectNoProjectOrCommerce(page: Page): Promise<void> {
  const text = await page.locator("main").innerText();
  expect(text, "«проект» in a doctor-facing string").not.toMatch(/проект/iu);
  // Same pattern as apps/doctor/e2e/events-purity.spec.ts ("rouble price"); a
  // copy because packages/e2e must not import from an app. No `\b`: it is an
  // ASCII word boundary and never matches before a Cyrillic letter.
  expect(text, "a price in roubles").not.toMatch(
    /₽|руб(\.|л|ей|ля)|(^|[^a-z])rub([^a-z]|$)/i,
  );
  expect(text, "a cart, subscription or payment affordance").not.toMatch(
    /корзин|подписк|оплат|купить/iu,
  );
}

async function expectLanding(
  page: Page,
  path: string,
  title: string,
): Promise<void> {
  await landOnPlayerPage(page, (url) => url.pathname === path);
  await expect(
    page.getByRole("heading", { level: 1, name: title, exact: true }),
  ).toBeVisible();
}

function eventPathOf(host: HostConfig, slug: string): string {
  return `${host.eventsPath}/${slug}`;
}

// ── Arrangement ─────────────────────────────────────────────────────────────

Given("a visitor with no account", async ({ context }) => {
  await context.clearCookies();
  expect(await context.cookies()).toHaveLength(0);
});

Given("the viewport is {int} wide", async ({ page }, width: number) => {
  await page.setViewportSize({ width, height: 900 });
});

When("the {word} opens «События»", async ({ page, host }, _actor: string) => {
  await openFeed(page, host.eventsPath);
});

When(
  "the {word} opens «События» on «Прошедшие» with the format «Онлайн» applied",
  async ({ page, host }, _actor: string) => {
    await openFeed(page, `${host.eventsPath}?tense=past&format=online`);
  },
);

When(
  "the {word} opens «События» with the formats «Онлайн» and «Очно и онлайн» applied",
  async ({ page, host }, _actor: string) => {
    await openFeed(page, `${host.eventsPath}?format=online&format=hybrid`);
  },
);

When(
  "the {word} opens «События» with the format «{}» applied",
  async ({ page, host }, _actor: string, label: string) => {
    const format = FORMAT_IDS[label];
    expect(format, `unknown format «${label}»`).toBeDefined();
    await openFeed(page, `${host.eventsPath}?format=${format}`);
  },
);

// ── EARS-2 (Amendment 2026-12-17): the format mark of every card ─────────────

const FORMAT_MARK_ICONS: Readonly<Record<string, readonly string[]>> = {
  "a camera": ["camera"],
  "a pin": ["pin"],
  "a pin and a camera": ["pin", "camera"],
};

Then(
  "every card in the feed carries the format mark «{}» drawn with {}",
  async ({ page }, label: string, drawn: string) => {
    const icons = FORMAT_MARK_ICONS[drawn];
    expect(icons, `unknown icon set «${drawn}»`).toBeDefined();
    const cards = feedCards(page);
    await expect(cards.first()).toBeVisible();
    const count = await cards.count();
    for (let index = 0; index < count; index += 1) {
      const mark = cards
        .nth(index)
        .locator("[data-time-plate] [data-event-format-mark]");
      await expect(mark).toHaveCount(1);
      await expect(mark.locator("[data-event-format-label]")).toHaveText(label);
      // The icon goes with the word: colour is never the only cue.
      await expect(mark.locator("[data-format-icon]")).toHaveCount(
        icons!.length,
      );
      for (const [at, icon] of icons!.entries()) {
        await expect(
          mark.locator("[data-format-icon]").nth(at),
        ).toHaveAttribute("data-format-icon", icon);
      }
    }
  },
);

// ── EARS-1 / EARS-3: the head, the block order, the day groups ───────────────

Then(
  "the page head reads «События» with the tense tabs «Прошедшие | Будущие» and «Будущие» selected",
  async ({ page }) => {
    await expect(
      page.getByRole("heading", { level: 1, name: "События", exact: true }),
    ).toHaveCount(1);
    const tabs = page.getByTestId("events-tense-tabs");
    await expect(tabs.getByRole("tab")).toHaveText(["Прошедшие", "Будущие"]);
    await expect(
      tabs.getByRole("tab", { name: "Будущие", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      params(page).has("tense"),
      "the default tense states no `tense`",
    ).toBe(false);
  },
);

Then(
  "the blocks read in the order: the head, «Идёт сейчас», the day feed",
  async ({ page }) => {
    const order = await page
      .locator("[data-feed-block]")
      .evaluateAll((nodes) =>
        nodes.map((node) => (node as HTMLElement).dataset.feedBlock),
      );
    expect(order).toEqual(["head", "live", "feed"]);
  },
);

Then(
  "the events are grouped under their day headings, nearest first",
  async ({ page }) => {
    const groups = page
      .getByTestId("events-feed")
      .locator('section[id^="day-"]');
    await expect(groups.first()).toBeVisible();
    const ids = await groups.evaluateAll((nodes) =>
      nodes.map((node) => node.id),
    );
    for (const id of ids) expect(id).toMatch(/^day-\d{4}-\d{2}-\d{2}$/);
    expect(ids, "day groups nearest first, one per day").toEqual(
      [...new Set(ids)].sort(),
    );
    for (const id of ids) {
      await expect(
        page.locator(`section[id="${id}"] [data-webinar-card]`).first(),
      ).toBeVisible();
    }
  },
);

When(
  "the {word} activates «Показать ещё»",
  async ({ page, world }, _actor: string) => {
    const days = await page.locator('section[id^="day-"]').count();
    const cards = await feedCards(page).count();
    const more = page.getByTestId("events-feed-show-more");
    await expect(more).toHaveText(/^Показать ещё \d+ \(осталось \d+\)$/u);
    // The first number of «Показать ещё K (осталось N)» is what the step adds.
    const step = Number(/\d+/u.exec((await more.innerText()).trim())![0]);
    feedOf(world).horizonBefore = {
      count: params(page).get("count"),
      days,
      cards,
      step,
    };
    await showMore(page, world);
  },
);

Then(
  "the feed extends its horizon and the new range is visible in the URL",
  async ({ page, world }) => {
    const before = feedOf(world).horizonBefore;
    if (!before) throw new Error("«Показать ещё» was not activated before");
    // «Будущие» grows by an event count (019 LD-2, #2908): the URL states
    // how many events the screen holds — exactly the ones before plus the step.
    const count = params(page).get("count");
    expect(count, "the wider extent is URL state").toMatch(/^\d+$/);
    expect(Number(count)).toBe(before.cards + before.step);
    if (before.count)
      expect(Number(count)).toBeGreaterThan(Number(before.count));
    expect(
      await page.locator('section[id^="day-"]').count(),
    ).toBeGreaterThanOrEqual(before.days);
    expect(await feedCards(page).count()).toBe(before.cards + before.step);
  },
);

Then(
  "the screen holds the 10 nearest upcoming events, «Показать ещё 10 \\(осталось N)» adding the next later ones",
  async ({ page }) => {
    // 019 «Amendment — 2026-10-13» (#2884, #2908): «Будущие» pages by exactly
    // 10 events; a day shared by the tenth event and later ones continues on
    // the next step.
    expect(await feedCards(page).count(), "the default upcoming screen").toBe(
      10,
    );
    await expect(page.getByTestId("events-feed-show-more")).toHaveText(
      /^Показать ещё \d+ \(осталось \d+\)$/u,
    );
  },
);

// ── EARS-12 / EARS-11: the guest reading ────────────────────────────────────

Then(
  "the day feed, the compact month and the facet panel are readable",
  async ({ page }) => {
    await expect(page.getByTestId("events-feed")).toBeVisible();
    await expect(feedCards(page).first()).toBeVisible();
    await expect(page.getByTestId("events-compact-month")).toBeVisible();
    await expect(filterPanel(page)).toBeVisible();
    await expect(
      filterPanel(page).getByRole("group", { name: "Формат" }),
    ).toBeVisible();
  },
);

Then(
  "no band under the feed states that an account is needed",
  async ({ page }) => {
    await expect(page.getByTestId("events-guest-gate")).toHaveCount(0);
    await expect(page.getByText(/нужна регистрация/iu)).toHaveCount(0);
  },
);

Then("no «Мои события» block exists in the DOM", async ({ page }) => {
  await expect(page.getByTestId("events-my-events")).toHaveCount(0);
  await expect(page.locator('[data-feed-block="my-events"]')).toHaveCount(0);
});

async function expectUpcomingCard(
  page: Page,
  host: HostConfig,
  world: StepWorld,
): Promise<void> {
  await expect(
    page.getByTestId("events-feed").getByText("Участвовать"),
  ).toHaveCount(0);
  await expect(page.locator('a[href^="/register"]')).toHaveCount(0);
  await expect(page.getByTestId("events-my-events-skeleton")).toHaveCount(0);
  // A live card keeps its strip action (019 «Amendment — 2026-10-06»).
  const cards = feedCards(page).filter({ hasNotText: "В эфире" });
  await expect(cards.first()).toBeVisible();
  const count = await cards.count();
  for (let index = 0; index < count; index += 1) {
    const card = cards.nth(index);
    const links = card.getByRole("link");
    await expect(links).toHaveCount(1);
    await expect(card.getByRole("button")).toHaveCount(0);
    const href = await links.getAttribute("href");
    expect(href).toMatch(new RegExp(`^${host.eventsPath}/[^/?#]+$`));
    await expect(links, "the card link is labelled").toHaveAccessibleName(
      /\S/u,
    );
    const title = (await links.innerText()).trim();
    expect(title.length, "the card link has a title").toBeGreaterThan(0);
    // A cancelled event keeps its card but offers no sign-up (004 EARS-21).
    if ((await card.getByText("Отменено", { exact: true }).count()) === 0)
      feedOf(world).card ??= { title, href: href! };
  }
  if (!feedOf(world).card)
    throw new Error("The feed shows no upcoming card that is not cancelled");
}

Then(
  "an upcoming card is one link to its event page with no action of its own",
  async ({ page, host, world }) => {
    await expectUpcomingCard(page, host, world);
  },
);

When(
  /^the (\w+) opens (?:that|an) upcoming card$/u,
  async ({ page, world }, _actor: string) => {
    const card = feedOf(world).card;
    if (!card) throw new Error("No upcoming card was read before");
    await page
      .getByTestId("events-feed")
      .locator(`a[href="${card.href}"]`)
      .first()
      .click();
  },
);

Then(
  "the {word} lands on that event's page showing its title",
  async ({ page, world }, _actor: string) => {
    const card = feedOf(world).card;
    if (!card) throw new Error("No card was read before");
    await expectLanding(page, card.href, card.title);
  },
);

// ── EARS-6: the live block ──────────────────────────────────────────────────

Then(
  "the «Идёт сейчас» block above the feed carries the golden doctors' broadcast with its live marker and title",
  async ({ page }) => {
    const block = page.getByTestId("events-live-block");
    await expect(block).toBeVisible();
    await expect(block.getByRole("status")).toHaveText("Идёт сейчас");
    await expect(liveStrip(page)).toHaveCount(1);
    await expect(
      liveStrip(page).getByTestId("live-event-strip-title"),
    ).toHaveText(LIVE.title);
    const feed = page.getByTestId("events-feed");
    expect(
      await block.evaluate(
        (node, feedNode) =>
          Boolean(
            node.compareDocumentPosition(feedNode!) &
            Node.DOCUMENT_POSITION_FOLLOWING,
          ),
        await feed.elementHandle(),
      ),
      "the block sits above the feed",
    ).toBe(true);
  },
);

Then("the live block offers no route into a room", async ({ page, host }) => {
  const block = page.getByTestId("events-live-block");
  await expect(block.locator('a[href$="/room"]')).toHaveCount(0);
  await expect(
    liveStrip(page).getByTestId("live-event-strip-action"),
  ).toHaveAttribute("href", eventPathOf(host, LIVE.slug));
});

When(
  "the {word} follows the live block's action on that broadcast",
  async ({ page }, _actor: string) => {
    await liveStrip(page).getByTestId("live-event-strip-action").click();
  },
);

Then(
  "the doctor lands in the room of the golden doctors' broadcast",
  async ({ page, host }) => {
    const room = `${eventPathOf(host, LIVE.slug)}/room`;
    await landOnPlayerPage(page, (url) => url.pathname === room);
    // The room names the broadcast and its exit leads back to
    // the event page — the room of THIS broadcast, not a fallback page.
    await expect(page.getByRole("main")).toContainText(LIVE.title);
    await expect(
      page.getByRole("link", { name: "Выйти из комнаты", exact: true }),
    ).toHaveAttribute("href", eventPathOf(host, LIVE.slug));
  },
);

Then(
  "the visitor lands on the event page of the golden doctors' broadcast",
  async ({ page, host }) => {
    await expectLanding(page, eventPathOf(host, LIVE.slug), LIVE.title);
  },
);

// ── EARS-6 under «Amendment — 2026-10-13»: the strip reads the applied filters ─
//
// #2907: the strip reads the specialty scope and the facets the feed below it
// reads, on the server render and on every refresh. The guest's remembered
// specialty is chosen through the real 017 guest command, and the golden
// doctors' broadcast (Кардиология, kind «Вебинар») is the one live эфир.

/**
 * A specialty whose «моя и смежные» reaches no golden live doctors' эфир yet
 * is not empty: its adjacency carries upcoming эфиры, so the default scope
 * stays «Моя и смежные» rather than falling back to every specialty (019
 * LD-9) — {@link GOLDEN_EMPTY_SCOPE_SPECIALTY} would open on «Все
 * специальности» and show the strip.
 */
const UNREACHED_SPECIALTY = GOLDEN_EMPTY_SPECIALTY;
/** The kind the golden doctors' broadcast carries (`SEED_EVENT_KINDS.vebinar`). */
const LIVE_KIND = "Вебинар";
/** The doctor storefront's live read, through the host's own `/v1/*` proxy. */
const DOCTOR_LIVE_READ = "/v1/storefront/doctor/events/live";
/** A window flag a full page load would wipe — the «without a reload» proof. */
const NO_RELOAD_FLAG = "__e2eLiveScopeNoReload";

function liveBlock(page: Page): Locator {
  return page.getByTestId("events-live-block");
}

function specialtyFacet(page: Page): Locator {
  return filterPanel(page).getByRole("group", { name: "Специальность" });
}

async function readLiveInPage(page: Page, query: string): Promise<string[]> {
  return page.evaluate(async (url) => {
    const res = await fetch(url, {
      credentials: "include",
      headers: { accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`live read ${url} answered ${res.status}`);
    return ((await res.json()) as { slug: string }[]).map((s) => s.slug);
  }, `${DOCTOR_LIVE_READ}${query}`);
}

async function expectNotReloaded(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      (flag) => (window as unknown as Record<string, unknown>)[flag] === true,
      NO_RELOAD_FLAG,
    ),
    "the page was not reloaded",
  ).toBe(true);
}

/** Apply a facet change and wait for the page to answer it in place. */
async function changeFacet(
  page: Page,
  act: () => Promise<void>,
  urlMatches: (url: URL) => boolean,
): Promise<void> {
  await act();
  await page.waitForURL(urlMatches);
  await settle(page);
  await expect(page.getByTestId("events-feed")).toBeVisible();
}

Given(
  "a visitor with no account whose remembered specialty reaches no live event",
  async ({ page, context, host }) => {
    await context.clearCookies();
    await page.goto(host.eventsPath, { waitUntil: "domcontentloaded" });
    // The real 017 guest command: the api writes the `__Host-` cookie itself.
    const chosen = await page.evaluate(async (name) => {
      const search = await fetch(
        `/v1/public/specialties/search?q=${encodeURIComponent(name)}`,
        { headers: { accept: "application/json" } },
      );
      const { entries } = (await search.json()) as {
        entries: { code: string; name: string }[];
      };
      const entry = entries.find((item) => item.name === name);
      if (!entry) throw new Error(`no specialty «${name}» in the book`);
      const res = await fetch("/v1/public/specialty-choice", {
        method: "POST",
        credentials: "include",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "idempotency-key": crypto.randomUUID(),
        },
        body: JSON.stringify({ specialty: entry.code }),
      });
      return res.status;
    }, UNREACHED_SPECIALTY);
    expect(chosen, "the guest specialty choice is accepted").toBe(200);
    expect(
      await readLiveInPage(page, ""),
      `«моя и смежные» over «${UNREACHED_SPECIALTY}» reaches no live эфир`,
    ).toEqual([]);
  },
);

Given(
  "feature 006 reports an open room for an event of another specialty",
  async ({ page }) => {
    expect(await readLiveInPage(page, "?specialty=all")).toContain(LIVE.slug);
  },
);

When(
  "the {word} opens «События» under «Моя и смежные»",
  async ({ page, host }, _actor: string) => {
    await openFeed(page, host.eventsPath);
    await expect(
      specialtyFacet(page).getByRole("button", { name: "Моя и смежные" }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.evaluate((flag) => {
      (window as unknown as Record<string, unknown>)[flag] = true;
    }, NO_RELOAD_FLAG);
  },
);

Then("no «Идёт сейчас» container exists in the DOM", async ({ page }) => {
  await expect(page.getByTestId("events-live-skeleton")).toHaveCount(0);
  await expect(liveBlock(page)).toHaveCount(0);
  await expect(page.locator('[data-feed-block="live"]')).toHaveCount(0);
});

Then("the block stays absent across its next refresh", async ({ page }) => {
  // The block's own interval read (EVENTS_LIVE_REFRESH_SECONDS), not a reload.
  const refresh = await page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === DOCTOR_LIVE_READ &&
      res.request().resourceType() === "fetch",
    { timeout: 60_000 },
  );
  expect(refresh.status()).toBe(200);
  expect(await refresh.json()).toEqual([]);
  await expect(liveBlock(page)).toHaveCount(0);
  await expectNotReloaded(page);
});

When(
  /^the (\w+) switches the specialty scope to «(.+)»$/u,
  async ({ page }, _actor: string, scope: string) => {
    await changeFacet(
      page,
      () =>
        specialtyFacet(page)
          .getByRole("button", { name: scope, exact: true })
          .click(),
      (url) =>
        scope === "Все специальности"
          ? url.searchParams.get("specialty") === "all"
          : !url.searchParams.has("specialty"),
    );
    await expect(
      specialtyFacet(page).getByRole("button", { name: scope, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  },
);

Then(
  "the «Идёт сейчас» block carries that event without a page reload",
  async ({ page }) => {
    await expect(liveBlock(page)).toBeVisible();
    await expect(liveStrip(page)).toHaveCount(1);
    await expectNotReloaded(page);
  },
);

Then(
  "every event the feed marks «В ЭФИРЕ» is present in the block",
  async ({ page }) => {
    const liveCards = feedCards(page).filter({ hasText: "В эфире" });
    const count = await liveCards.count();
    for (let index = 0; index < count; index += 1) {
      const href = await liveCards
        .nth(index)
        .locator('a[href^="/events/"]')
        .first()
        .getAttribute("href");
      expect(href, "a live card links its event page").toBeTruthy();
      await expect(
        liveBlock(page).locator(`a[href^="${href}"]`).first(),
        `the live card ${href} is in the strip`,
      ).toBeVisible();
    }
  },
);

When(
  "the {word} applies a kind that event does not carry",
  async ({ page }, _actor: string) => {
    const kinds = filterPanel(page)
      .getByRole("group", { name: "Вид события" })
      .getByRole("button");
    const other = kinds.filter({ hasNotText: LIVE_KIND }).first();
    await expect(other).toBeVisible();
    await changeFacet(
      page,
      () => other.click(),
      (url) => url.searchParams.getAll("kind").length === 1,
    );
    await expect(other).toHaveAttribute("aria-pressed", "true");
  },
);

When("the {word} clears the kind facet", async ({ page }, _actor: string) => {
  const picked = filterPanel(page)
    .getByRole("group", { name: "Вид события" })
    .locator('button[aria-pressed="true"]');
  await expect(picked).toHaveCount(1);
  await changeFacet(
    page,
    () => picked.click(),
    (url) => !url.searchParams.has("kind"),
  );
});

Then("the page was not reloaded", async ({ page }) => {
  await expectNotReloaded(page);
});

// ── EARS-4 / EARS-8: the compact month ──────────────────────────────────────

Then(
  "the compact month stands in the side column above the facet panel, beside the day feed",
  async ({ page }) => {
    const column = page.getByTestId("events-column");
    const compact = column.getByTestId("events-compact-month");
    await expect(compact).toBeVisible();
    await expect(filterPanel(page)).toBeVisible();
    const compactBox = (await compact.boundingBox())!;
    const panelBox = (await filterPanel(page).boundingBox())!;
    const feedBox = (await page.getByTestId("events-feed").boundingBox())!;
    expect(compactBox.y, "the compact month above the facets").toBeLessThan(
      panelBox.y,
    );
    expect(feedBox.x, "the feed beside the column").toBeGreaterThan(
      compactBox.x + compactBox.width - 1,
    );
  },
);

async function pickCompactDay(
  page: Page,
  world: StepWorld,
  excludedDay?: string,
): Promise<void> {
  const compact = page.getByTestId("events-compact-month");
  const populated = compact.getByRole("button", { name: DAY_WITH_EVENTS });
  const days = excludedDay
    ? populated.filter({
        hasNotText: new RegExp(`^${Number(excludedDay.slice(8))}$`),
      })
    : populated;
  // Late in a month the remaining event days may all lie in the next one.
  for (let paged = 0; (await days.count()) === 0 && paged < 2; paged += 1) {
    const month = await compact.getAttribute("data-month");
    await compact.getByTestId("events-compact-month-next").click();
    await expect(compact).not.toHaveAttribute("data-month", month!);
  }
  expect(await days.count(), "a day carrying events").toBeGreaterThan(0);
  await clickCompactDay(page, world, days.last());
}

/** Clicks a compact-month day, recording what the feed looked like before it. */
async function clickCompactDay(
  page: Page,
  world: StepWorld,
  picked: Locator,
): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __shellSentinel?: string }).__shellSentinel =
      "kept";
  });
  feedOf(world).history.push(pathAndQuery(page));
  feedOf(world).groupsBeforeDay = await page
    .locator('section[id^="day-"]')
    .count();
  feedOf(world).scrollBeforeDay = await page.evaluate(() => window.scrollY);
  feedOf(world).groupTopsBeforeDay = await page
    .locator('section[id^="day-"]')
    .evaluateAll((nodes) =>
      Object.fromEntries(
        nodes.map((node) => [node.id, node.getBoundingClientRect().top]),
      ),
    );
  const label = (await picked.getAttribute("aria-label")) ?? "";
  await picked.click();
  await page.waitForURL((url) => url.searchParams.has("day"));
  feedOf(world).pickedDay = params(page).get("day")!;
  feedOf(world).pickedLabel = label;
}

When(
  "the {word} picks a day carrying events in the compact month",
  async ({ page, world }, _actor: string) => pickCompactDay(page, world),
);

async function expectCompactDayMoved(
  page: Page,
  world: StepWorld,
): Promise<void> {
  const day = feedOf(world).pickedDay;
  expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const group = page.locator(`section[id="day-${day}"]`);
  await expect(group).toBeInViewport();
  // The feed body actually moved: the picked group rose, or (a group that
  // was not rendered before) the page scrolled down to it.
  const topBefore = feedOf(world).groupTopsBeforeDay?.[`day-${day}`];
  if (topBefore === undefined) {
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(feedOf(world).scrollBeforeDay ?? 0);
  } else {
    await expect
      .poll(async () => (await group.boundingBox())?.y ?? topBefore)
      .toBeLessThan(topBefore);
  }
  expect(
    await page.evaluate(
      () => (window as unknown as { __shellSentinel?: string }).__shellSentinel,
    ),
    "the shell was not reloaded",
  ).toBe("kept");
  const compact = page.getByTestId("events-compact-month");
  await expect(compact).toHaveAttribute(
    "data-selected-day",
    String(Number(day!.slice(8))),
  );
  const label = feedOf(world).pickedLabel;
  if (label) {
    await expect(
      compact.getByRole("button", { name: label, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  }
  // The pick moves the feed; it never narrows the read to that day.
  expect(
    await page.locator('section[id^="day-"]').count(),
    "the day groups around the picked day stay",
  ).toBeGreaterThanOrEqual(feedOf(world).groupsBeforeDay ?? 1);
}

/**
 * A day before today read through the compact month (#4349, 019 row 57): the
 * feed switches to «Прошедшие», whose groups are months, and scrolls to the
 * month group holding that day; every эфир of the day is in it and the shell
 * is the same document.
 */
async function expectCompactDayMovedToPast(
  page: Page,
  eventsPath: string,
  world: StepWorld,
): Promise<void> {
  const day = feedOf(world).pickedDay;
  expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(params(page).get("tense")).toBe("past");
  expect(params(page).get("month")).toBe(day!.slice(0, 7));
  await expect(
    page
      .getByTestId("events-tense-tabs")
      .getByRole("tab", { name: "Прошедшие", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  const group = page
    .getByTestId("events-feed")
    .locator(`section[id="day-${day!.slice(0, 7)}"]`);
  await expect(group).toBeInViewport();
  const month = await publicDoctorRead<{
    entries: PillEntry[];
  }>(page, `/v1/storefront/doctor/events/month?month=${day!.slice(0, 7)}`);
  const ofDay = month.entries.filter((entry) => shownDayOf(entry) === day);
  expect(ofDay.length, "the picked day carries events").toBeGreaterThan(0);
  for (const entry of ofDay) {
    await expect(
      group.locator(`a[href="${eventsPath}/${entry.slug}"]`).first(),
    ).toBeVisible();
  }
  expect(
    await page.evaluate(
      () => (window as unknown as { __shellSentinel?: string }).__shellSentinel,
    ),
    "the shell was not reloaded",
  ).toBe("kept");
  const compact = page.getByTestId("events-compact-month");
  await expect(compact).toHaveAttribute(
    "data-selected-day",
    String(Number(day!.slice(8))),
  );
  const label = feedOf(world).pickedLabel;
  if (label) {
    await expect(
      compact.getByRole("button", { name: label, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  }
}

Then(
  "the URL names that day and the feed body moves to that day without reloading the shell",
  async ({ page, world }) => expectCompactDayMoved(page, world),
);

// ── EARS-5: the month view of the same page ─────────────────────────────────

When(
  "the {word} follows «Календарь на месяц →»",
  async ({ page, world }, _actor: string) => {
    feedOf(world).history.push(pathAndQuery(page));
    await page
      .getByRole("link", { name: "Календарь на месяц →", exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForURL((url) => url.searchParams.get("view") === "month");
  },
);

When(
  "the {word} follows «← Лента событий»",
  async ({ page, world }, _actor: string) => {
    feedOf(world).history.push(pathAndQuery(page));
    await page
      .getByRole("link", { name: "← Лента событий", exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForURL((url) => url.searchParams.get("view") !== "month");
  },
);

Then(
  "the month grid renders on the same route with the facet panel beside it",
  async ({ page, host }) => {
    expect(new URL(page.url()).pathname).toBe(host.eventsPath);
    await expect(page.getByTestId("events-month-view")).toBeVisible();
    await expect(page.getByTestId("month-grid-desktop")).toBeVisible();
    await expect(filterPanel(page)).toBeVisible();
    await expect(
      page.getByTestId("events-column").getByTestId("events-compact-month"),
    ).toHaveCount(0);
  },
);

Then("the day feed renders on the same route", async ({ page, host }) => {
  expect(new URL(page.url()).pathname).toBe(host.eventsPath);
  await expect(page.getByTestId("events-feed")).toBeVisible();
  await expect(page.getByTestId("month-grid-desktop")).toHaveCount(0);
});

Then(
  "the tense «Прошедшие» and the format «Онлайн» are still applied",
  async ({ page }) => {
    await expectFacetsApplied(page, "past", ["Онлайн"]);
  },
);

// ── EARS-7: the facet panel ─────────────────────────────────────────────────

When(
  "the {word} applies the format «Онлайн» in the facet panel",
  async ({ page, world }, _actor: string) => {
    feedOf(world).history.push(pathAndQuery(page));
    await filterPanel(page)
      .getByRole("group", { name: "Формат" })
      .getByRole("button", { name: "Онлайн", exact: true })
      .click();
    await page.waitForURL((url) =>
      url.searchParams.getAll("format").includes("online"),
    );
    await expect(page.getByTestId("events-feed")).toBeVisible();
  },
);

Then(
  "the panel states «Применено: 1» with «Сбросить» and the format «Онлайн» selected",
  async ({ page }) => {
    await expectFacetsApplied(page, null, ["Онлайн"]);
    await expect(
      filterPanel(page).getByRole("link", { name: "Сбросить", exact: true }),
    ).toBeVisible();
    await expect(
      filterPanel(page)
        .getByRole("group", { name: "Формат" })
        .getByRole("button", { name: "Онлайн", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  },
);

Then("every card in the feed reads the format «Онлайн»", async ({ page }) => {
  const cards = feedCards(page);
  await expect(cards.first()).toBeVisible();
  const count = await cards.count();
  // 019 EARS-2 — the card's format mark carries the word (#4803).
  for (let index = 0; index < count; index += 1) {
    await expect(
      cards.nth(index).locator("[data-event-format-label]"),
    ).toHaveText("Онлайн");
  }
});

When("the {word} resets the facets", async ({ page }, _actor: string) => {
  await filterPanel(page)
    .getByRole("link", { name: "Сбросить", exact: true })
    .click();
  await page.waitForURL((url) => !url.searchParams.has("format"));
});

Then("no facet is applied and the URL carries none", async ({ page }) => {
  const query = params(page);
  for (const name of FACET_PARAMS) expect(query.has(name), name).toBe(false);
  await expect(filterPanel(page)).not.toContainText("Применено");
  await expect(feedCards(page).first()).toBeVisible();
});

// ── EARS-9 / LD-9: a specialty with no events falls back to every specialty ──

/** The specialty-scope options of the facet panel (019 LD-1 row 59). */
function scopeOption(page: Page, name: string): Locator {
  return filterPanel(page).getByRole("button", { name, exact: true });
}

/**
 * The golden specialty whose default «Моя и смежные» is empty (#2871): its own
 * direction and its one adjacent direction carry no эфиры.
 */
Given(
  "the {word} has chosen the golden specialty whose «Моя и смежные» has no events",
  async ({ page, host }, _actor: string) => {
    await chooseGuestSpecialty(
      page,
      host.eventsPath,
      GOLDEN_EMPTY_SCOPE_SPECIALTY,
    );
  },
);

/**
 * The golden specialty whose own direction has no эфиры while its managed
 * adjacency leads to directions that do (#2836).
 */
Given(
  "the {word} has chosen the golden specialty with no events of its own",
  async ({ page, host }, _actor: string) => {
    await chooseGuestSpecialty(page, host.eventsPath, GOLDEN_EMPTY_SPECIALTY);
  },
);

Then(
  "the facet panel shows the specialty scope «Моя и смежные» selected as the default and states no applied count",
  async ({ page }) => {
    await expect(scopeOption(page, "Моя и смежные")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(scopeOption(page, "Все специальности")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(filterPanel(page)).not.toContainText("Применено");
  },
);

Then("the feed lists events of the adjacent areas", async ({ page }) => {
  // The chosen specialty's own direction carries no эфиры (#2836), so every
  // card «Моя и смежные» lists comes from an adjacent area.
  await expect(feedCards(page).first()).toBeVisible();
  await expect(page.getByTestId("events-feed")).not.toContainText(
    "Нет событий",
  );
});

Then(
  "the facet panel shows the specialty scope «Все специальности» selected as the default and states no applied count",
  async ({ page }) => {
    await expect(scopeOption(page, "Все специальности")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(scopeOption(page, "Моя и смежные")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(filterPanel(page)).not.toContainText("Применено");
  },
);

Then(
  "the URL carries no specialty facet and the panel offers no «Сбросить»",
  async ({ page }) => {
    const query = params(page);
    for (const name of FACET_PARAMS) expect(query.has(name), name).toBe(false);
    await expect(
      filterPanel(page).getByRole("link", { name: "Сбросить", exact: true }),
    ).toHaveCount(0);
  },
);

Then("the feed lists events of other specialties", async ({ page }) => {
  // The chosen specialty's «Моя и смежные» carries no эфиры (#2871), so
  // every card the fall-back lists belongs to another specialty.
  await expect(feedCards(page).first()).toBeVisible();
  await expect(page.getByTestId("events-feed")).not.toContainText(
    "Нет событий",
  );
});

When(
  "the {word} picks the specialty scope «Моя и смежные» in the facet panel",
  async ({ page }, _actor: string) => {
    await scopeOption(page, "Моя и смежные").click();
    await page.waitForURL(
      (url) => url.searchParams.get("specialty") === "mine-and-adjacent",
    );
    await settle(page);
  },
);

Then(
  "the URL carries the specialty scope «Моя и смежные» and the panel shows it selected and counted with «Сбросить»",
  async ({ page }) => {
    expect(params(page).get("specialty")).toBe("mine-and-adjacent");
    await expect(scopeOption(page, "Моя и смежные")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(scopeOption(page, "Все специальности")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    // «Все специальности» is this visitor's default (LD-9), so the pick is a
    // narrowing: counted, with the reset back to the default.
    await expect(filterPanel(page)).toContainText("Применено: 1");
    await expect(
      filterPanel(page).getByRole("link", { name: "Сбросить", exact: true }),
    ).toBeVisible();
  },
);

When(
  "the {word} applies the format «Онлайн» in the facet panel while the feed is empty",
  async ({ page }, _actor: string) => {
    // The picked «Моя и смежные» of this golden specialty holds no event in
    // any format (019 LD-9), so the read stays on the empty state.
    await filterPanel(page)
      .getByRole("group", { name: "Формат" })
      .getByRole("button", { name: "Онлайн", exact: true })
      .click();
    await page.waitForURL((url) =>
      url.searchParams.getAll("format").includes("online"),
    );
    await expect(emptyFeed(page)).toBeVisible();
  },
);

Then(
  "the URL keeps the specialty scope «Моя и смежные» beside the format «Онлайн» and the panel states «Применено: 2»",
  async ({ page }) => {
    const query = params(page);
    expect(query.get("specialty")).toBe("mine-and-adjacent");
    expect(query.getAll("format")).toEqual(["online"]);
    await expect(scopeOption(page, "Моя и смежные")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(filterPanel(page)).toContainText("Применено: 2");
  },
);

// ── EARS-8: the URL is the state ────────────────────────────────────────────

When(
  /^the (\w+) (?:opens the same URL|copies the URL and opens it) in a fresh browser context$/u,
  async (
    { page, browser, baseURL, httpCredentials, locale, world },
    _actor: string,
  ) => {
    const context = await browser.newContext({
      ...(baseURL ? { baseURL } : {}),
      ...(httpCredentials ? { httpCredentials } : {}),
      ...(locale ? { locale } : {}),
      viewport: page.viewportSize(),
    });
    const fresh = await context.newPage();
    await openFeed(fresh, pathAndQuery(page));
    feedOf(world).freshPage = fresh;
  },
);

Then(
  "the same facets, the same selected day and the same horizon are rendered",
  async ({ page, world }) => {
    const fresh = feedOf(world).freshPage;
    if (!fresh) throw new Error("No fresh browser context was opened");
    try {
      expect(pathAndQuery(fresh)).toBe(pathAndQuery(page));
      await expectFacetsApplied(fresh, null, ["Онлайн"]);
      await expect(fresh.getByTestId("events-compact-month")).toHaveAttribute(
        "data-selected-day",
        String(Number(feedOf(world).pickedDay!.slice(8))),
      );
      const groupsOf = (target: Page) =>
        target
          .locator('section[id^="day-"]')
          .evaluateAll((nodes) => nodes.map((node) => node.id));
      expect(await groupsOf(fresh)).toEqual(await groupsOf(page));
      const cardsOf = (target: Page) =>
        feedCards(target)
          .locator("h3 a")
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute("href")),
          );
      expect(await cardsOf(fresh)).toEqual(await cardsOf(page));
      const tenseOf = (target: Page) =>
        target
          .getByTestId("events-tense-tabs")
          .getByRole("tab", { selected: true })
          .textContent();
      expect(await tenseOf(fresh)).toBe(await tenseOf(page));
      const moreOf = (target: Page) =>
        target
          .getByTestId("events-feed-show-more")
          .getAttribute("href", {
            timeout: 1_000,
          })
          .catch(() => null);
      expect(await moreOf(fresh)).toBe(await moreOf(page));
    } finally {
      await fresh.context().close();
      delete feedOf(world).freshPage;
    }
  },
);

When(
  "the {word} presses the browser back button",
  async ({ page }, _actor: string) => {
    await page.goBack();
  },
);

Then(
  "the previous feed state is rendered rather than the {word} leaving the feed",
  async ({ page, world }, _actor: string) => {
    const previous = feedOf(world).history.at(-1);
    if (!previous) throw new Error("The journey left no previous feed state");
    await page.waitForURL((url) => `${url.pathname}${url.search}` === previous);
    await expect(page.getByTestId("events-feed")).toBeVisible();
    await expectFacetsApplied(page, null, ["Онлайн"]);
  },
);

// ── EARS-10 / EARS-2: «Прошедшие» ───────────────────────────────────────────

When(
  "the {word} switches the tense to «Прошедшие»",
  async ({ page, world }, _actor: string) => {
    feedOf(world).history.push(pathAndQuery(page));
    await page
      .getByTestId("events-tense-tabs")
      .getByRole("tab", { name: "Прошедшие", exact: true })
      .click();
    await page.waitForURL((url) => url.searchParams.get("tense") === "past");
  },
);

Then(
  "the URL carries the past tense and the past events are grouped by month, newest first",
  async ({ page }) => {
    await expect(
      page
        .getByTestId("events-tense-tabs")
        .getByRole("tab", { name: "Прошедшие", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    const groups = page
      .getByTestId("events-feed")
      .locator('section[id^="day-"]');
    await expect(groups.first()).toBeVisible();
    const ids = await groups.evaluateAll((nodes) =>
      nodes.map((node) => node.id),
    );
    for (const id of ids) expect(id).toMatch(/^day-\d{4}-\d{2}$/);
    expect(ids, "month groups newest first, one per month").toEqual(
      [...new Set(ids)].sort().reverse(),
    );
  },
);

Then(
  "no «Идёт сейчас» block, «Мои события» block or archive block renders in the tense",
  async ({ page }) => {
    await expect(page.getByTestId("events-live-block")).toHaveCount(0);
    await expect(page.getByTestId("events-my-events")).toHaveCount(0);
    await expect(page.getByText("Архив записей")).toHaveCount(0);
  },
);

Then("no past card shows the sign-up count of colleagues", async ({ page }) => {
  await expect(feedCards(page).first()).toBeVisible();
  await expect(
    feedCards(page).filter({ hasText: "Коллег записались" }),
  ).toHaveCount(0);
});

When(
  "the {word} activates «Показать ещё» on «Прошедшие»",
  async ({ page, world }, _actor: string) => {
    const more = page.getByTestId("events-feed-show-more");
    await expect(more).toHaveText(/^Показать ещё \d+ \(осталось \d+\)$/u);
    const step = Number(/\d+/u.exec((await more.innerText()).trim())![0]);
    const cards = await feedCards(page).count();
    // 019 «Amendment — 2026-10-12»: the screen holds the 10 most recent past
    // events, a day shared with older ones shown whole.
    expect(cards, "the default past screen").toBeGreaterThanOrEqual(10);
    feedOf(world).pastBefore = { cards, step, from: params(page).get("from") };
    await showMore(page, world);
  },
);

Then(
  "the next older past events are added and the extent in the URL reaches further back",
  async ({ page, world }) => {
    const before = feedOf(world).pastBefore;
    if (!before)
      throw new Error("«Показать ещё» was not activated on «Прошедшие»");
    const from = params(page).get("from");
    expect(from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    if (before.from) expect(from! < before.from).toBe(true);
    // The first number of «Показать ещё K (осталось N)» is what the step adds.
    expect(await feedCards(page).count()).toBe(before.cards + before.step);
  },
);

When(
  "the {word} follows «Смотреть запись» on a past card",
  async ({ page, world }, _actor: string) => {
    const watch = feedCards(page).getByRole("link", {
      name: "Смотреть запись",
      exact: true,
    });
    for (let step = 0; (await watch.count()) === 0 && step < 10; step += 1) {
      await showMore(page, world);
    }
    const card = feedCards(page)
      .filter({
        has: page.getByRole("link", { name: "Смотреть запись", exact: true }),
      })
      .first();
    const link = card.getByRole("link", {
      name: "Смотреть запись",
      exact: true,
    });
    await expect(link).toBeVisible();
    const href = (await link.getAttribute("href"))!;
    const title = (await card.locator("h3").first().innerText()).trim();
    feedOf(world).card = { title, href };
    await link.click();
  },
);

// ── EARS-11: «Мои события» ──────────────────────────────────────────────────

Then(
  "the «Мои события» cut lists at most three upcoming events and none of them live",
  async ({ page, host }) => {
    const block = page.getByTestId("events-my-events");
    await expect(block).toBeVisible();
    const rows = block.locator(`a[href^="${host.eventsPath}/"]`);
    const count = await rows.count();
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(3);
    await expect(
      block.locator(`a[href="${eventPathOf(host, LIVE.slug)}"]`),
    ).toHaveCount(0);
  },
);

When(
  "the {word} follows «Все мои события →»",
  async ({ page }, _actor: string) => {
    await page
      .getByTestId("events-my-events")
      .getByRole("link", { name: "Все мои события →", exact: true })
      .click();
  },
);

// ── EARS-13: the 390 sheet ──────────────────────────────────────────────────

Then(
  "the facet panel is collapsed behind a «Фильтры» control showing the count {int}",
  async ({ page }, count: number) => {
    const open = page.getByTestId("events-filter-open");
    await expect(open).toBeVisible();
    await expect(open).toHaveText(`Фильтры (${count})`);
    await expect(page.getByTestId("events-column")).toBeHidden();
  },
);

When("the {word} opens that control", async ({ page }, _actor: string) => {
  await page.getByTestId("events-filter-open").click();
});

Then(
  "the panel opens as a sheet whose facets are operable, closing on «Показать N событий»",
  async ({ page }) => {
    const sheet = page.getByTestId("events-filter-sheet");
    await expect(sheet).toBeVisible();
    const hybrid = sheet
      .getByRole("group", { name: "Формат" })
      .getByRole("button", { name: "Очно и онлайн", exact: true });
    await expect(hybrid).toHaveAttribute("aria-pressed", "true");
    await hybrid.click();
    await expect(hybrid).toHaveAttribute("aria-pressed", "false");
    const show = sheet.getByTestId("events-filter-show");
    await expect(show).toHaveText(/^Показать \d+ событи[йея]$/u);
    await show.click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId("events-filter-open")).toHaveText(
      "Фильтры (1)",
    );
    expect(params(page).getAll("format")).toEqual(["online"]);
  },
);

// ── EARS-14: events and only events ─────────────────────────────────────────

Then(
  "the screen names no project and carries no price in roubles, cart, subscription or payment affordance",
  async ({ page }) => {
    await expectNoProjectOrCommerce(page);
  },
);

// ── EARS-16: the doctors audience only ──────────────────────────────────────

When(
  "the {word} widens the horizon until it reaches the golden upcoming broadcast's day",
  async ({ page, world }, _actor: string) => {
    if (!world.upcomingStartsAt)
      throw new Error("The golden upcoming broadcast was not read before");
    const day = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Moscow",
    }).format(new Date(world.upcomingStartsAt));
    // «Будущие» steps by an exact count (019 LD-2), so a day can continue on
    // the next step: the day is whole once a later day is on screen or
    // nothing lies beyond.
    for (let step = 0; step < 40; step += 1) {
      const shownDays = await page
        .locator('section[id^="day-"]')
        .evaluateAll((sections) =>
          sections.map((section) => section.id.slice(4)),
        );
      if (shownDays.some((shown) => shown > day)) return;
      if ((await page.getByTestId("events-feed-show-more").count()) === 0) {
        return;
      }
      await showMore(page, world);
    }
    throw new Error(`The feed horizon never reached ${day}`);
  },
);

Then(
  "the golden upcoming broadcast addressed to experts is not listed in the doctor feed",
  async ({ page, host }) => {
    await expect(feedCards(page).first()).toBeVisible();
    await expect(
      page.locator(`a[href="${eventPathOf(host, EXPERTS_UPCOMING.slug)}"]`),
    ).toHaveCount(0);
    await expect(
      page.getByText(EXPERTS_UPCOMING.title, { exact: true }),
    ).toHaveCount(0);
  },
);

// ── EARS-9: the empty and the failed reading ────────────────────────────────

/** The empty reading of the feed block (019 EARS-9, canvas `emptyOf`). */
function emptyFeed(page: Page): Locator {
  return page.getByTestId("events-feed-empty");
}

/** `Поиск: «…»` — the name-search facet as the empty state names it. */
function searchFacetLabel(query: string): string {
  return `Поиск: «${query}»`;
}

When(
  "the {word} opens «События» with the format «Онлайн» and a name search that no event matches",
  async ({ page, host, world }, _actor: string) => {
    // A token no event title carries; the screen says which facet emptied it.
    const query = `нет-такого-события-${Date.now().toString(36)}`;
    feedOf(world).noMatchQuery = query;
    const search = new URLSearchParams({ format: "online", q: query });
    await page.goto(`${host.eventsPath}?${search}`, {
      waitUntil: "domcontentloaded",
    });
    await settle(page);
    await expect(emptyFeed(page)).toBeVisible();
  },
);

function noMatchQueryOf(world: StepWorld): string {
  const query = feedOf(world).noMatchQuery;
  if (!query) throw new Error("No name search was applied before");
  return query;
}

Then(
  "the feed states that no event matches the name-search facet and names that facet",
  async ({ page, world }) => {
    const label = searchFacetLabel(noMatchQueryOf(world));
    await expect(
      emptyFeed(page).getByText(`Нет событий по фильтру «${label}»`, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByTestId("events-feed")).toHaveCount(0);
  },
);

Then(
  "it states how many events the feed holds without that facet and offers to remove exactly that facet beside «Сбросить фильтры»",
  async ({ page, world }) => {
    const label = searchFacetLabel(noMatchQueryOf(world));
    await expect(emptyFeed(page)).toContainText(
      /Без этого фильтра найдётся \d+ событи[йея]\./u,
    );
    const widen = emptyFeed(page).getByRole("link", {
      name: `Убрать фильтр «${label}»`,
      exact: true,
    });
    await expect(widen).toBeVisible();
    // Exactly that facet: the widening keeps the format and drops the search.
    const target = new URL(
      (await widen.getAttribute("href"))!,
      "http://feed.invalid",
    ).searchParams;
    expect(target.getAll("format")).toEqual(["online"]);
    expect(target.has("q")).toBe(false);
    await expect(
      emptyFeed(page).getByRole("link", {
        name: "Сбросить фильтры",
        exact: true,
      }),
    ).toBeVisible();
  },
);

Then(
  "the applied facets and the reset stay visible in the facet panel",
  async ({ page }) => {
    await expect(filterPanel(page)).toContainText(/Применено: \d+/u);
    await expect(
      filterPanel(page).getByRole("link", { name: "Сбросить", exact: true }),
    ).toBeVisible();
    await expect(
      filterPanel(page)
        .getByRole("group", { name: "Формат" })
        .getByRole("button", { name: "Онлайн", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  },
);

When(
  "the {word} removes that facet from the empty state",
  async ({ page, world }, _actor: string) => {
    const label = searchFacetLabel(noMatchQueryOf(world));
    await emptyFeed(page)
      .getByRole("link", { name: `Убрать фильтр «${label}»`, exact: true })
      .click();
    await page.waitForURL((url) => !url.searchParams.has("q"));
  },
);

Then(
  "the feed lists events again with the format «Онлайн» still applied and no name search in the URL",
  async ({ page }) => {
    await expect(feedCards(page).first()).toBeVisible();
    expect(params(page).getAll("format")).toEqual(["online"]);
    expect(params(page).has("q")).toBe(false);
    await expect(emptyFeed(page)).toHaveCount(0);
  },
);

When(
  "the {word} opens «События» from a horizon start that the events read refuses",
  async ({ page, host }, _actor: string) => {
    // A real refusal of the feed read alone: the live, month and facet reads
    // carry no `from`, so only the feed block can fail.
    await page.goto(`${host.eventsPath}?from=0001-01-01`, {
      waitUntil: "domcontentloaded",
    });
    await settle(page);
  },
);

Then(
  "the day feed states the cause in Russian and offers «Повторить»",
  async ({ page }) => {
    const error = page.getByTestId("events-feed-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText("Не удалось загрузить ленту событий");
    await expect(
      error.getByRole("button", { name: "Повторить", exact: true }),
    ).toBeEnabled();
    await expect(page.getByTestId("events-feed")).toHaveCount(0);
  },
);

Then(
  "the «Идёт сейчас» block, the compact month and the facet panel stay usable",
  async ({ page }) => {
    await expect(liveStrip(page)).toBeVisible();
    await expect(
      liveStrip(page).getByTestId("live-event-strip-action"),
    ).toBeEnabled();

    const month = page.getByTestId("events-compact-month");
    const shown = await month.getAttribute("data-month");
    await page.getByTestId("events-compact-month-next").click();
    await expect(month).not.toHaveAttribute("data-month", shown ?? "");

    const online = filterPanel(page)
      .getByRole("group", { name: "Формат" })
      .getByRole("button", { name: "Онлайн", exact: true });
    await expect(online).toBeEnabled();
    await expect(online).toHaveAttribute("aria-pressed", "false");
  },
);

Then("no page-level error screen replaces the feed", async ({ page }) => {
  await expect(page.getByTestId("storefront-shell")).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: "События", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("events-tense-tabs")).toBeVisible();
  await expect(
    page.getByText(/Application error|Internal Server Error/iu),
  ).toHaveCount(0);
});

/** A failed block of the page, by the name the scenarios give it. */
const FAILED_BLOCK = {
  feed: "events-feed-error",
  month: "events-month-error",
} as const;

/** The marker a node keeps while no render replaces it. */
const UNTOUCHED = "__untouchedByRetry";

/**
 * Activates «Повторить» in one failed block and records what the browser sent
 * meanwhile (#2832, 019 EARS-9): the block-retry server action's POSTs, any
 * page re-read (an RSC route fetch — what `router.refresh()` sends — or a
 * document load) and any «Идёт сейчас» re-read, with the action's answer.
 * The month toolbar and the facet panel are marked first, so a later step can
 * tell they were never re-rendered.
 */
async function retryBlock(
  page: Page,
  world: StepWorld,
  block: keyof typeof FAILED_BLOCK,
): Promise<void> {
  const feed = feedOf(world);
  feed.history.push(pathAndQuery(page));
  for (const id of ["month-toolbar", "events-column"]) {
    const node = page.getByTestId(id);
    if ((await node.count()) === 1) {
      await node.evaluate((el, key) => {
        (el as unknown as Record<string, boolean>)[key] = true;
      }, UNTOUCHED);
    }
  }
  const seen = { actions: 0, pageReads: 0, liveReads: 0 };
  const onRequest = (request: Request) => {
    const headers = request.headers();
    const url = new URL(request.url());
    if (request.method() === "POST" && headers["next-action"] !== undefined) {
      seen.actions += 1;
    } else if (headers["next-router-prefetch"] !== undefined) {
      // A viewport link prefetch is neither a route refresh nor a reload; it
      // may start any time after hydration, so it is not a page re-read.
      return;
    } else if (
      request.resourceType() === "document" ||
      headers["rsc"] === "1" ||
      url.searchParams.has("_rsc")
    ) {
      seen.pageReads += 1;
    } else if (url.pathname.endsWith("/events/live")) {
      seen.liveReads += 1;
    }
  };
  page.on("request", onRequest);
  // The retry re-renders and navigates while the action answer streams, so
  // the browser may drop its body; read it in Node before it reaches the page.
  let answer: string | undefined;
  let answeredResolve: () => void = () => {};
  const answered = new Promise<void>((resolve) => {
    answeredResolve = resolve;
  });
  const onAction = async (route: Route) => {
    const request = route.request();
    if (
      request.method() !== "POST" ||
      request.headers()["next-action"] === undefined
    )
      return route.fallback();
    const response = await route.fetch();
    const body = await response.text();
    answer ??= body;
    answeredResolve();
    await route.fulfill({ response, body });
  };
  await page.route("**/*", onAction);
  try {
    const retryControl = page
      .getByTestId(FAILED_BLOCK[block])
      .getByRole("button", { name: "Повторить", exact: true });
    await retryControl.click();
    await answered;
    // The block decodes the answer over several client tasks and only then
    // puts it in place; its «Повторить» stays `aria-busy` until that commit.
    // Anything the answer caused — a route refresh included — has been sent
    // once the busy mark is gone; the next client turn reports it here.
    await expect(
      page.locator(`[data-testid="${FAILED_BLOCK[block]}"] [aria-busy="true"]`),
    ).toHaveCount(0);
    await settleClientTurn(page);
  } finally {
    await page.unroute("**/*", onAction);
    page.off("request", onRequest);
  }
  if (answer === undefined)
    throw new Error("The retry action was not answered");
  feed.retry = { ...seen, answer };
}

When(
  "the {word} activates «Повторить» in the day feed",
  async ({ page, world }, _actor: string) => retryBlock(page, world, "feed"),
);

When(
  "the {word} activates «Повторить» in the month grid",
  async ({ page, world }, _actor: string) => retryBlock(page, world, "month"),
);

function retryOf(world: StepWorld): NonNullable<EventsFeedWorld["retry"]> {
  const retry = feedOf(world).retry;
  expect(retry, "a block's «Повторить» ran").toBeDefined();
  return retry as NonNullable<EventsFeedWorld["retry"]>;
}

Then(
  "only the day feed is read again: one block retry and no page re-read",
  async ({ world }) => {
    const retry = retryOf(world);
    expect(retry.actions, "one block-retry action").toBe(1);
    expect(retry.pageReads, "no route refresh, no reload").toBe(0);
    expect(retry.answer).toContain("events-feed-error");
    expect(retry.answer).not.toContain('"events-column"');
  },
);

Then(
  "the page keeps the URL and the shell, and the day feed states the cause again",
  async ({ page, world }) => {
    expect(pathAndQuery(page)).toBe(feedOf(world).history.at(-1));
    await expect(page.getByTestId("storefront-shell")).toBeVisible();
    await expect(page.getByTestId("events-feed-error")).toContainText(
      "Не удалось загрузить ленту событий",
    );
    await expect(liveStrip(page)).toBeVisible();
  },
);

When(
  "the {word} opens the month view of «События» on a month that the month read refuses",
  async ({ page, host }, _actor: string) => {
    // A real refusal of the month read alone: the month read serves only the
    // years 1900–2999 (#2831), the page codec takes any well-shaped month, and
    // the feed, live and facet reads carry no month.
    await page.goto(`${host.eventsPath}?view=month&month=1899-12`, {
      waitUntil: "domcontentloaded",
    });
    await settle(page);
  },
);

Then(
  "the month grid states the cause in Russian and offers «Повторить» inside the page, its toolbar and the facet panel beside it",
  async ({ page }) => {
    await expect(page.getByTestId("storefront-shell")).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 1, name: "События", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(/Application error|Internal Server Error/iu),
    ).toHaveCount(0);
    const error = page.getByTestId("events-month-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText("Не удалось загрузить календарь");
    await expect(
      error.getByRole("button", { name: "Повторить", exact: true }),
    ).toBeEnabled();
    await expect(page.getByTestId("month-toolbar")).toBeVisible();
    await expect(filterPanel(page)).toBeVisible();
  },
);

Then(
  "only the month grid is read again: one block retry, no page re-read and no re-read of the day feed or «Идёт сейчас»",
  async ({ world }) => {
    const retry = retryOf(world);
    expect(retry.actions, "one block-retry action").toBe(1);
    expect(retry.pageReads, "no route refresh, no reload").toBe(0);
    // The month view does not mount «Идёт сейчас» today, so this guards a
    // future mount: a month-grid retry must never re-read the live block.
    expect(retry.liveReads, "«Идёт сейчас» is not re-read").toBe(0);
    // The action answers the month grid alone — nothing the feed read or the
    // live read renders rides it.
    expect(retry.answer).toContain("events-month-error");
    for (const other of [
      '"month-toolbar"',
      '"events-column"',
      '"events-feed"',
      '"events-feed-subline-counts"',
      '"events-live-block"',
    ]) {
      expect(retry.answer, `the answer carries no ${other}`).not.toContain(
        other,
      );
    }
  },
);

Then(
  "the month grid states the cause again while the month toolbar and the facet panel stay the same, untouched by the retry",
  async ({ page, world }) => {
    expect(pathAndQuery(page)).toBe(feedOf(world).history.at(-1));
    await expect(page.getByTestId("events-month-error")).toContainText(
      "Не удалось загрузить календарь",
    );
    for (const id of ["month-toolbar", "events-column"]) {
      expect(
        await page
          .getByTestId(id)
          .evaluate(
            (el, key) =>
              (el as unknown as Record<string, boolean>)[key] === true,
            UNTOUCHED,
          ),
        `${id} was not re-rendered`,
      ).toBe(true);
    }
  },
);

// ── EARS-15: one shared build in every rendering ────────────────────────────

/** The first opaque background the first card paints. */
async function cardBackground(page: Page): Promise<string> {
  return feedCards(page)
    .first()
    .evaluate((card) => {
      for (const node of [card, ...Array.from(card.querySelectorAll("*"))]) {
        const color = getComputedStyle(node).backgroundColor;
        if (color && color !== "rgba(0, 0, 0, 0)" && color !== "transparent") {
          return color;
        }
      }
      return "";
    });
}

function isDarkClass(value: string | null): boolean {
  return (value ?? "").split(/\s+/u).includes("dark");
}

/** Switch the theme the way a visitor does — the shell's own toggle. */
async function setTheme(page: Page, dark: boolean): Promise<void> {
  const html = page.locator("html");
  if (isDarkClass(await html.getAttribute("class")) === dark) return;
  await page
    .getByTestId("theme-toggle")
    .filter({ visible: true })
    .first()
    .click();
  await expect
    .poll(async () => isDarkClass(await html.getAttribute("class")))
    .toBe(dark);
}

async function expectSharedComposition(page: Page): Promise<void> {
  const order = await page
    .locator("[data-feed-block]")
    .evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLElement).dataset.feedBlock),
    );
  expect(order).toEqual(["head", "live", "feed"]);
  await expect(feedCards(page).first()).toBeVisible();
  // Every event link of the feed sits inside the design-system card unit.
  const outside = await page
    .getByTestId("events-feed")
    .locator(`a[href^="/events/"]`)
    .evaluateAll(
      (links) =>
        links.filter((link) => link.closest("[data-webinar-card]") === null)
          .length,
    );
  expect(outside, "an event link outside the design-system card").toBe(0);
}

When(
  "the {word} opens «События» at 1440 and at 390 wide, in the light and in the dark theme",
  async ({ page, host }, _actor: string) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openFeed(page, host.eventsPath);
  },
);

Then(
  "every rendering composes the shared events module, its cards being the design-system event card",
  async ({ page }) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const dark of [false, true]) {
        await setTheme(page, dark);
        await expectSharedComposition(page);
      }
    }
    await setTheme(page, false);
    await page.setViewportSize({ width: 1440, height: 900 });
  },
);

Then(
  "the facet panel is the shared panel: a side column at 1440 and a counted «Фильтры» sheet at 390",
  async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(
      filterPanel(page).getByRole("group", { name: "Формат" }),
    ).toBeVisible();
    await page.setViewportSize({ width: 390, height: 900 });
    await expect(page.getByTestId("events-column")).toBeHidden();
    const open = page.getByTestId("events-filter-open");
    await expect(open).toHaveText(/^Фильтры( \(\d+\))?$/u);
    await open.click();
    const sheet = page.getByTestId("events-filter-sheet");
    await expect(sheet.getByRole("group", { name: "Формат" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await page.setViewportSize({ width: 1440, height: 900 });
  },
);

Then(
  "the dark theme repaints the cards through the theme tokens",
  async ({ page }) => {
    await setTheme(page, false);
    const light = await cardBackground(page);
    await setTheme(page, true);
    const dark = await cardBackground(page);
    expect(light, "the card paints a surface").not.toBe("");
    expect(dark, "the dark theme changes the card surface").not.toBe(light);
    await setTheme(page, false);
  },
);

// ── EARS-17: the kind dictionary, written by an editor ──────────────────────

Before({ tags: "@editor-write" }, async ({ $testInfo }) => {
  // An editor write needs a stand whose data the run owns; the read-only slot
  // run names the skip instead of writing into the shared golden slot.
  $testInfo.skip(
    !process.env.E2E_ADMIN_URL,
    "@editor-write: E2E_ADMIN_URL names no admin origin this run owns",
  );
});

After({ tags: "@editor-write" }, async ({ world }) => {
  const editor = world.eventsFeed?.editor;
  if (!editor) return;
  // Every record this scenario made is taken down, each on its own: one failed
  // take-down must not leave the rest published, so failures are collected and
  // reported together once every take-down was attempted.
  const failures: string[] = [];
  const attempt = async (what: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      failures.push(`${what}: ${(error as Error).message.split("\n")[0]}`);
    }
  };
  try {
    if (editor.event) {
      const { id } = editor.event;
      await attempt(`event ${id}`, () =>
        retireEventFromStorefronts(editor.page, id),
      );
    }
    if (editor.kind && !editor.kind.retired) {
      const { detailUrl } = editor.kind;
      await attempt(`kind ${detailUrl}`, () =>
        ensureEventKindRetired(editor.page, detailUrl),
      );
    }
    for (const event of editor.run?.events ?? []) {
      if (event.hidden) continue;
      await attempt(`event ${event.id}`, () =>
        retireEventFromStorefronts(editor.page, event.id),
      );
    }
    for (const kind of editor.run?.kinds ?? []) {
      if (kind.retired) continue;
      await attempt(`kind ${kind.detailUrl}`, async () => {
        await ensureEventKindRetired(editor.page, kind.detailUrl);
        kind.retired = true;
      });
    }
  } finally {
    await editor.page.context().close();
  }
  expect(failures, "the editor's records left published").toEqual([]);
});

interface PublishedKind {
  page: Page;
  kind: NonNullable<EditorWrites["kind"]>;
  editor: EditorWrites;
}

function editorKindOf(world: StepWorld): PublishedKind {
  const editor = feedOf(world).editor;
  if (!editor?.kind) throw new Error("No kind was published by an editor");
  return { page: editor.page, kind: editor.kind, editor };
}

Given(
  "an editor publishes a new event kind with a long title in the admin",
  async ({ browser, world }) => {
    const context = await browser.newContext({
      baseURL: ADMIN_ORIGIN,
      locale: "ru-RU",
    });
    const page = await context.newPage();
    const editor: EditorWrites = { page };
    feedOf(world).editor = editor;
    await signInAsAdmin(page);
    // A long title, unique per run, so it wraps on the card and in the panel.
    const title = `Клинический разбор с пациентом ${Date.now().toString(36)}`;
    const detailUrl = await createPublishedEventKind(page, title, ["online"]);
    editor.kind = { title, detailUrl, retired: false };
  },
);

Given(
  "the editor publishes a doctors-audience event of that kind starting within the hour",
  async ({ world }) => {
    const { page, kind, editor } = editorKindOf(world);
    const title = `Разбор по новому типу ${Date.now().toString(36)}`;
    const id = await createPublishedEvent(page, title, {
      startsInMs: 45 * 60 * 1000,
      kindTitle: kind.title,
      audience: "doctors",
    });
    editor.event = { id, title };
  },
);

Given("the editor retires that kind in the admin", async ({ world }) => {
  const { page, kind } = editorKindOf(world);
  await retireEventKind(page, kind.detailUrl);
  kind.retired = true;
});

function kindFacet(page: Page): Locator {
  return filterPanel(page).getByRole("group", { name: "Вид события" });
}

function editorEventOf(world: StepWorld): { title: string } {
  const event = feedOf(world).editor?.event;
  if (!event) throw new Error("No event was published by the editor");
  return event;
}

// «new» right after the publish; «retired» after the editor retired it — 019
// «Amendment — 2026-10-13»: a retired kind stays offered while its events are in
// the reading.
Then("the kind facet offers the new/retired kind", async ({ page, world }) => {
  const { kind } = editorKindOf(world);
  await expect(
    kindFacet(page).getByRole("button", { name: kind.title, exact: true }),
  ).toBeVisible();
});

/** No horizontal overflow: the box holds its own content. */
async function expectNoOverflow(locator: Locator, what: string): Promise<void> {
  const box = await locator.evaluate((node) => ({
    scroll: node.scrollWidth,
    client: node.clientWidth,
  }));
  expect(box.scroll, `${what} overflows horizontally`).toBeLessThanOrEqual(
    box.client,
  );
}

Then(
  "that event's card carries the new kind's label without overflowing the card, the panel or the screen grid",
  async ({ page, world }) => {
    const { kind } = editorKindOf(world);
    const card = feedCards(page).filter({
      hasText: editorEventOf(world).title,
    });
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(kind.title);
    await expectNoOverflow(card, "the card");
    await expectNoOverflow(filterPanel(page), "the facet panel");
    await expectNoOverflow(page.locator("html"), "the screen grid");
  },
);

When(
  "the {word} applies the new/retired kind in the facet panel",
  async ({ page, world }, _actor: string) => {
    const { kind } = editorKindOf(world);
    await kindFacet(page)
      .getByRole("button", { name: kind.title, exact: true })
      .click();
    await page.waitForURL((url) => url.searchParams.has("kind"));
    await expect(page.getByTestId("events-feed")).toBeVisible();
  },
);

Then(
  "the feed lists that event under the applied kind",
  async ({ page, world }) => {
    const { kind } = editorKindOf(world);
    const cards = feedCards(page);
    await expect(
      cards.filter({ hasText: editorEventOf(world).title }),
    ).toHaveCount(1);
    const count = await cards.count();
    for (let index = 0; index < count; index += 1) {
      await expect(cards.nth(index)).toContainText(kind.title);
    }
  },
);

// ── EARS-17: the kind facet at 9 and at 3 kinds ─────────────────────────────

/** Admin writes for 9 kinds + 9 events and their take-down outlast the default (≈40 s locally). */
const KIND_SET_TIMEOUT_MS = 6 * 60 * 1000;
/** Kind titles of mixed length, the longest wrapping on the card and in the panel. */
const KIND_STEMS = [
  "Клинический разбор с пациентом и обсуждением тактики",
  "Школа",
  "Консилиум",
  "Мастер-класс по ультразвуку",
  "Дебаты",
  "Круглый стол специалистов",
  "Лекция",
  "Практикум",
  "Обзор литературы за год",
];

interface KindSetRun {
  page: Page;
  run: NonNullable<EditorWrites["run"]>;
}

function kindSetOf(world: StepWorld): KindSetRun {
  const editor = feedOf(world).editor;
  if (!editor?.run) throw new Error("No kind set was published by an editor");
  return { page: editor.page, run: editor.run };
}

Given(
  "an editor publishes {int} new event kinds in the admin, each carried by a doctors-audience event of this run starting within the hour",
  async ({ browser, world, $testInfo }, total: number) => {
    expect(total, "one stem per kind").toBeLessThanOrEqual(KIND_STEMS.length);
    $testInfo.setTimeout(KIND_SET_TIMEOUT_MS);
    const context = await browser.newContext({
      baseURL: ADMIN_ORIGIN,
      locale: "ru-RU",
    });
    const page = await context.newPage();
    // The token marks this run's kinds and event titles: the feed narrowed by
    // it lists this run's events only, whatever else the stand carries.
    const token = `набор${Date.now().toString(36)}`;
    const run: NonNullable<EditorWrites["run"]> = {
      token,
      kinds: [],
      events: [],
    };
    feedOf(world).editor = { page, run };
    await signInAsAdmin(page);
    for (const stem of KIND_STEMS.slice(0, total)) {
      const title = `${stem} ${token}`;
      const detailUrl = await createPublishedEventKind(page, title, ["online"]);
      run.kinds.push({ title, detailUrl, retired: false });
    }
    for (const [index, kind] of run.kinds.entries()) {
      const title = `Событие ${index + 1} ${token}`;
      const id = await createPublishedEvent(page, title, {
        startsInMs: (45 + index) * 60 * 1000,
        kindTitle: kind.title,
        audience: "doctors",
      });
      run.events.push({ id, title, kindTitle: kind.title });
    }
  },
);

When(
  "the editor retires {int} of those kinds in the admin",
  async ({ world }, count: number) => {
    const { page, run } = kindSetOf(world);
    const published = run.kinds.filter((kind) => !kind.retired);
    expect(published.length).toBeGreaterThanOrEqual(count);
    for (const kind of published.slice(0, count)) {
      await retireEventKind(page, kind.detailUrl);
      kind.retired = true;
    }
  },
);

When(
  "the editor takes the events of the retired kinds off the storefronts in the admin",
  async ({ world }) => {
    const { page, run } = kindSetOf(world);
    const retired = new Set(
      run.kinds.filter((kind) => kind.retired).map((kind) => kind.title),
    );
    for (const event of run.events) {
      if (event.hidden || !retired.has(event.kindTitle)) continue;
      await retireEventFromStorefronts(page, event.id);
      event.hidden = true;
    }
  },
);

When(
  "the {word} opens «События» narrowed by name to this run's events",
  async ({ page, host, world }, _actor: string) => {
    const { run } = kindSetOf(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    const query = new URLSearchParams({ q: run.token });
    await openFeed(page, `${host.eventsPath}?${query.toString()}`);
  },
);

/** The box of a locator, asserted rendered. */
async function boxOf(locator: Locator, what: string) {
  const box = await locator.boundingBox();
  expect(box, `${what} is rendered`).not.toBeNull();
  return box!;
}

/**
 * The kind facet group holds exactly the given kinds: one button per kind,
 * every one inside the panel's width, with no horizontal overflow of the panel.
 */
async function expectKindFacetHolds(
  panel: Locator,
  kinds: readonly string[],
  what: string,
): Promise<void> {
  const group = panel.getByRole("group", { name: "Вид события" });
  await expect(group, `${what}: the kind facet`).toBeVisible();
  const buttons = group.getByRole("button");
  await expect(
    buttons,
    `${what}: one option per kind in the reading`,
  ).toHaveCount(kinds.length);
  for (const title of kinds) {
    await expect(
      group.getByRole("button", { name: title, exact: true }),
      `${what}: the option of «${title}»`,
    ).toBeVisible();
  }
  const frame = await boxOf(panel, `${what}: the panel`);
  for (let index = 0; index < kinds.length; index += 1) {
    const box = await boxOf(buttons.nth(index), `${what}: option ${index + 1}`);
    expect(
      box.x,
      `${what}: option ${index + 1} starts inside the panel`,
    ).toBeGreaterThanOrEqual(frame.x - 0.5);
    expect(
      box.x + box.width,
      `${what}: option ${index + 1} ends inside the panel`,
    ).toBeLessThanOrEqual(frame.x + frame.width + 0.5);
  }
  await expectNoOverflow(panel, `${what}: the panel`);
}

/** Every card of the run holds its kind label inside its own box. */
async function expectCardsHoldTheirKinds(
  page: Page,
  run: NonNullable<EditorWrites["run"]>,
  what: string,
): Promise<void> {
  const cards = feedCards(page);
  const listed = run.events.filter((event) => !event.hidden);
  for (const event of listed) {
    const card = cards.filter({ hasText: event.title });
    await expect(card, `${what}: the card of «${event.title}»`).toHaveCount(1);
    await expect(card).toContainText(event.kindTitle);
    await expectNoOverflow(card, `${what}: the card of «${event.title}»`);
    const frame = await boxOf(card, `${what}: the card`);
    expect(
      frame.x,
      `${what}: the card starts on screen`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      frame.x + frame.width,
      `${what}: the card ends inside the viewport`,
    ).toBeLessThanOrEqual(page.viewportSize()!.width + 0.5);
  }
  await expect(cards, `${what}: only this run's events are listed`).toHaveCount(
    listed.length,
  );
  await expectNoOverflow(page.locator("html"), `${what}: the screen grid`);
}

Then(
  "at 1440 and at 390 wide the kind facet holds exactly the {int} kinds of this run's listed events, and every card holds its kind label, without breaking the panel, the card or the screen grid",
  async ({ page, world }, count: number) => {
    const { run } = kindSetOf(world);
    // 019 «Amendment — 2026-10-13»: the facet offers every kind — published or
    // retired — that a listed event carries, and only those.
    const kinds = [
      ...new Set(
        run.events
          .filter((event) => !event.hidden)
          .map((event) => event.kindTitle),
      ),
    ];
    expect(kinds).toHaveLength(count);

    await page.setViewportSize({ width: 1440, height: 900 });
    await expectKindFacetHolds(filterPanel(page), kinds, "1440");
    // The column sits beside the feed, never over it.
    const column = await boxOf(page.getByTestId("events-column"), "the column");
    const feed = await boxOf(page.getByTestId("events-feed"), "the feed");
    expect(
      column.x >= feed.x + feed.width - 0.5 ||
        column.x + column.width <= feed.x + 0.5,
      "1440: the facet column overlaps the feed",
    ).toBe(true);
    await expectCardsHoldTheirKinds(page, run, "1440");

    await page.setViewportSize({ width: 390, height: 900 });
    await expect(page.getByTestId("events-column")).toBeHidden();
    await expectCardsHoldTheirKinds(page, run, "390");
    await page.getByTestId("events-filter-open").click();
    const sheet = page.getByTestId("events-filter-sheet");
    await expect(sheet).toBeVisible();
    // The sheet slides in (a CSS transition): measure its resting layout.
    await sheet.evaluate((node) =>
      Promise.all(node.getAnimations().map((animation) => animation.finished)),
    );
    await expectKindFacetHolds(sheet, kinds, "390 sheet");
    const sheetBox = await boxOf(sheet, "the sheet");
    expect(
      sheetBox.x + sheetBox.width,
      "390: the sheet ends on screen",
    ).toBeLessThanOrEqual(390 + 0.5);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await page.setViewportSize({ width: 1440, height: 900 });
  },
);

// ── EARS-18: one module on both storefronts ─────────────────────────────────

/** The accessible names of the facet groups a host's panel renders. */
async function facetGroups(page: Page): Promise<string[]> {
  const groups = filterPanel(page).getByRole("group");
  const names: string[] = [];
  const count = await groups.count();
  for (let index = 0; index < count; index += 1) {
    const group = groups.nth(index);
    const label = await group.getAttribute("aria-label");
    const labelledBy = await group.getAttribute("aria-labelledby");
    const name =
      label ??
      (labelledBy
        ? await page.locator(`[id="${labelledBy}"]`).first().innerText()
        : "");
    if (name.trim()) names.push(name.trim());
  }
  return names;
}

/** The event slugs a host's feed lists. */
async function feedSlugs(page: Page, host: HostConfig): Promise<string[]> {
  const prefix = `${host.eventsPath}/`;
  const hrefs = await page
    .getByTestId("events-feed")
    .locator(`a[href^="${prefix}"]`)
    .evaluateAll((links) =>
      links.map((link) => link.getAttribute("href") ?? ""),
    );
  return hrefs.map((href) => href.slice(prefix.length));
}

/** The shared module's structure, read the same way on either host. */
async function moduleShape(page: Page) {
  await expect(page.getByTestId("events-feed")).toBeVisible();
  return {
    tabs: await page
      .getByTestId("events-tense-tabs")
      .getByRole("tab")
      .allInnerTexts(),
    blocks: await page
      .locator("[data-feed-block]")
      .evaluateAll((nodes) =>
        nodes.map((node) => (node as HTMLElement).dataset.feedBlock),
      ),
    dayGroupsHoldCards: await page
      .getByTestId("events-feed")
      .locator('section[id^="day-"]')
      .evaluateAll(
        (sections) =>
          sections.length > 0 &&
          sections.every(
            (section) => section.querySelector("[data-webinar-card]") !== null,
          ),
      ),
    compactMonthInColumn: await page
      .getByTestId("events-column")
      .getByTestId("events-compact-month")
      .isVisible(),
    panelInColumn: await filterPanel(page).isVisible(),
  };
}

When(
  "the {word} opens the events screen on the doctor storefront and on the Academy",
  async ({ page, context, host, world }, _actor: string) => {
    await openFeed(page, host.eventsPath);
    const academy = hostById("academy");
    const academyPage = await context.newPage();
    await academyPage.setViewportSize({ width: 1440, height: 900 });
    await openFeed(academyPage, `${baseUrlFor(academy)}${academy.eventsPath}`);
    feedOf(world).academyPage = academyPage;
  },
);

function academyPageOf(world: StepWorld): Page {
  const academyPage = feedOf(world).academyPage;
  if (!academyPage) throw new Error("The Academy events screen was not opened");
  return academyPage;
}

Then(
  "both render the same shared module: the head with the tense tabs, the block order, day groups of design-system cards, the compact month and the facet panel in the column",
  async ({ page, world }) => {
    const doctor = await moduleShape(page);
    const academy = await moduleShape(academyPageOf(world));
    expect(doctor).toEqual({
      tabs: ["Прошедшие", "Будущие"],
      blocks: ["head", "live", "feed"],
      dayGroupsHoldCards: true,
      compactMonthInColumn: true,
      panelInColumn: true,
    });
    expect(academy).toEqual(doctor);
  },
);

Then(
  "the head copy differs only as the «headerCopy» row cites",
  async ({ page, world }) => {
    const academyPage = academyPageOf(world);
    await expect(
      page.getByRole("heading", { level: 1, name: "События", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("События по вашей специальности и смежным", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      academyPage.getByRole("heading", {
        level: 1,
        name: "Расписание эфиров",
        exact: true,
      }),
    ).toBeVisible();
    // The Academy line is its counts line (эфиры · школы); the doctor head has none.
    await expect(
      academyPage.getByTestId("events-feed-subline-counts"),
    ).toBeVisible();
    await expect(page.getByTestId("events-feed-subline-counts")).toHaveCount(0);
  },
);

Then(
  "the facet sets differ only as the «filterSet» row cites",
  async ({ page, world }) => {
    const doctorSet = ["Специальность", "Формат", "Вид события", "Город"];
    const academySet = ["Проект", "Эксперт", "Тема"];
    const doctor = await facetGroups(page);
    const academy = await facetGroups(academyPageOf(world));
    expect(doctor).toEqual(expect.arrayContaining(["Формат", "Вид события"]));
    for (const name of doctor) expect(doctorSet, name).toContain(name);
    expect(academy.length).toBeGreaterThan(0);
    for (const name of academy) expect(academySet, name).toContain(name);
  },
);

Then(
  "the content sets differ as the «contentSet» row cites: no event is listed on both storefronts",
  async ({ page, host, world }) => {
    const doctor = await feedSlugs(page, host);
    const academy = await feedSlugs(academyPageOf(world), hostById("academy"));
    expect(doctor.length).toBeGreaterThan(0);
    expect(academy.length).toBeGreaterThan(0);
    expect(doctor.filter((slug) => academy.includes(slug))).toEqual([]);
  },
);

// ── Original public 019 obligations (#3499) ────────────────────────────────

type PublicDoctorCard = {
  slug: string;
  title: string;
  href: string;
  recording?: {
    state: string;
    primaryKind: string | null;
    secondaryKind: string | null;
  };
};
type PublicDoctorReading = {
  today: string;
  to: string;
  nextFrom: string | null;
  days: { day: string; items: PublicDoctorCard[] }[];
};
type PublicDoctorState = {
  today?: string;
  liveDay?: string;
  /** The tense the compact-month pick moved the feed to (#4349). */
  pickedTense?: "upcoming" | "past";
  noRecording?: PublicDoctorCard;
  pastQuery?: string;
};
const publicDoctorStates = new WeakMap<StepWorld, PublicDoctorState>();
function publicDoctorState(world: StepWorld): PublicDoctorState {
  let value = publicDoctorStates.get(world);
  if (!value) {
    value = {};
    publicDoctorStates.set(world, value);
  }
  return value;
}
async function publicDoctorRead<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(path);
  expect(response.status(), path).toBe(200);
  return response.json() as Promise<T>;
}
function compactDay(page: Page, day: string): Locator {
  return page
    .getByTestId("events-compact-month")
    .locator("button[aria-pressed]")
    .filter({ hasText: new RegExp(`^${Number(day.slice(8))}$`) });
}

Then(
  "the compact month and the day-grouped feed are visible at the same time",
  async ({ page, world }) => {
    const reading = await publicDoctorRead<PublicDoctorReading>(
      page,
      "/v1/storefront/doctor/events?tense=upcoming",
    );
    expect(reading.today).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    publicDoctorState(world).today = reading.today;
    const compact = page.getByTestId("events-compact-month");
    const feed = page.getByTestId("events-feed");
    await expect(compact).toBeInViewport();
    await expect(feed).toBeInViewport();
    await expect(compact).toHaveAttribute(
      "data-month",
      reading.today.slice(0, 7),
    );
    const compactBox = await boxOf(compact, "compact month");
    const feedBox = await boxOf(feed, "day feed");
    expect(feedBox.x).toBeGreaterThan(compactBox.x + compactBox.width - 1);
    const groups = feed.locator('section[id^="day-"]');
    expect(await groups.count(), "populated day-grouped feed").toBeGreaterThan(
      0,
    );
    for (const group of await groups.all()) {
      await expect(group).toHaveAttribute("id", /^day-\d{4}-\d{2}-\d{2}$/u);
      expect(
        await group.locator("[data-webinar-card]").count(),
      ).toBeGreaterThan(0);
    }
  },
);

Then("«Сегодня» is marked in the compact month", async ({ page, world }) => {
  const today = publicDoctorState(world).today;
  expect(today, "Doctor response supplies today").toBeDefined();
  const cell = compactDay(page, today!);
  await expect(cell).toHaveCount(1);
  // MonthDotGrid gives the selected cell priority; the independent today tint
  // is also checked after the visitor selects another day (019 EARS-4).
  await expect(cell).toHaveAttribute("aria-pressed", "true");
  await expect(cell).toHaveClass(/bg-primary-action/u);
});

Then(
  "a day holding a live эфир carries the live marker",
  async ({ page, world }) => {
    const today = publicDoctorState(world).today!;
    const month = await publicDoctorRead<{
      today: string;
      days: { date: string; count: number; hasLive: boolean }[];
      entries: { slug: string; state: string; startsAt: string }[];
    }>(page, `/v1/storefront/doctor/events/month?month=${today.slice(0, 7)}`);
    expect(month.today).toBe(today);
    const live = await publicDoctorRead<{ slug: string }[]>(
      page,
      DOCTOR_LIVE_READ,
    );
    const entry = month.entries.find(
      (row) =>
        row.state === "live" && live.some((item) => item.slug === row.slug),
    );
    expect(entry, "a real current-month live event is required").toBeDefined();
    const day = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Moscow",
    }).format(new Date(entry!.startsAt));
    const liveDay = month.days.find((row) => row.date === day);
    expect(liveDay?.hasLive, "month contract carries actual live day").toBe(
      true,
    );
    expect(liveDay!.count).toBeGreaterThan(0);
    publicDoctorState(world).liveDay = day;
    await expect(compactDay(page, day).locator(".bg-live")).toBeVisible();
  },
);

/**
 * 019 EARS-4 — the doctor picks another day of the displayed month, so the
 * compact month keeps today and the live day in view. A LATER day keeps the
 * feed on «Будущие»; on a month's last day there is none, and the latest
 * earlier day with events is picked instead — the shared `dayHref` rule
 * (row 57) then switches the feed to «Прошедшие», which the next step asserts
 * as its own branch (#4349).
 */
When(
  "the doctor selects a day in the compact month",
  async ({ page, world }) => {
    const today = publicDoctorState(world).today!;
    const todayDom = Number(today.slice(8));
    const populated = page
      .getByTestId("events-compact-month")
      .getByRole("button", { name: DAY_WITH_EVENTS });
    const numbers = (await populated.allTextContents())
      .map((text) => Number(text.trim()))
      .filter((dom) => Number.isInteger(dom) && dom !== todayDom);
    const later = numbers.filter((dom) => dom > todayDom);
    const earlier = numbers.filter((dom) => dom < todayDom);
    expect(
      numbers.length,
      "another day of the month carries events",
    ).toBeGreaterThan(0);
    const dom = later.length > 0 ? Math.max(...later) : Math.max(...earlier);
    const picked = populated.filter({ hasText: new RegExp(`^${dom}$`) });
    await expect(picked).toHaveCount(1);
    publicDoctorState(world).pickedTense =
      later.length > 0 ? "upcoming" : "past";
    await clickCompactDay(page, world, picked);
  },
);
Then("the URL changes to that day", async ({ page, world }) => {
  expect(params(page).get("day")).toBe(feedOf(world).pickedDay);
  expect(params(page).get("day")).not.toBe(publicDoctorState(world).today);
});
Then(
  "the feed body moves to that day without reloading the shell",
  async ({ page, host, world }) => {
    if (publicDoctorState(world).pickedTense === "past")
      await expectCompactDayMovedToPast(page, host.eventsPath, world);
    else await expectCompactDayMoved(page, world);
    const { today, liveDay } = publicDoctorState(world);
    await expect(compactDay(page, today!)).toHaveClass(/bg-tint/u);
    await expect(compactDay(page, today!).locator("span").first()).toHaveClass(
      /text-primary-action/u,
    );
    await expect(compactDay(page, liveDay!).locator(".bg-live")).toBeVisible();
  },
);

Given(
  "a past event for which feature 014 has published nothing",
  async ({ page, host, world }) => {
    let query = new URLSearchParams({ tense: "past" });
    let selected: PublicDoctorCard | undefined;
    for (let batch = 0; batch < 20; batch += 1) {
      const reading = await publicDoctorRead<PublicDoctorReading>(
        page,
        `/v1/storefront/doctor/events?${query}`,
      );
      selected = reading.days
        .flatMap((day) => day.items)
        .find(
          (card) =>
            card.recording?.state === "preparing" &&
            card.recording.primaryKind === null &&
            card.recording.secondaryKind === null,
        );
      if (selected || !reading.nextFrom) break;
      query = new URLSearchParams({
        tense: "past",
        from: reading.nextFrom,
        to: reading.to,
      });
    }
    expect(
      selected,
      "actual 014 projection with no published raw or edited cut",
    ).toBeDefined();
    const state = publicDoctorState(world);
    state.noRecording = selected!;
    state.pastQuery = query.toString();
    await openFeed(page, host.eventsPath);
  },
);

Then(
  "the card renders without a recording action",
  async ({ page, host, world }) => {
    const state = publicDoctorState(world);
    if (state.pastQuery !== "tense=past") {
      await openFeed(page, `${host.eventsPath}?${state.pastQuery}`);
    }
    const card = feedCards(page).filter({
      has: page.locator(`a[href="${state.noRecording!.href}"]`),
    });
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(state.noRecording!.title);
    await expect(card).toContainText("Без записи");
    await expect(
      card.getByRole("link", { name: /Смотреть запись/iu }),
    ).toHaveCount(0);
    await expect(card.getByRole("button")).toHaveCount(0);
  },
);

Then(
  "no link resolves to a missing recording",
  async ({ page, host, world }) => {
    const event = publicDoctorState(world).noRecording!;
    const card = feedCards(page).filter({
      has: page.locator(`a[href="${event.href}"]`),
    });
    const links = card.getByRole("link");
    await expect(links).toHaveCount(1);
    await expect(links).toHaveAttribute("href", eventPathOf(host, event.slug));
    const response = await page.request.get(event.href);
    expect(response.status(), "ordinary event page is a real destination").toBe(
      200,
    );
    expect(await response.text()).toContain(event.title);
  },
);

Then(
  "no community-discussion link or placeholder control is rendered anywhere in the tense",
  async ({ page }) => {
    await expect(
      page
        .getByTestId("events-tense-tabs")
        .getByRole("tab", { name: "Прошедшие", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    expect(await page.locator("main").innerText()).not.toMatch(
      /обсуждени|сообществ|Запись готовится/iu,
    );
    await expect(
      page.locator('main a[href*="community"], main a[href*="discussion"]'),
    ).toHaveCount(0);
    await expect(
      page
        .getByTestId("events-feed")
        .locator(
          'button:disabled,[role="button"][aria-disabled="true"],a[href="#"]',
        ),
    ).toHaveCount(0);
  },
);

Then("the response carries no «Мои события» cut", async ({ page, host }) => {
  const response = await page.request.get(host.eventsPath);
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(
    html,
    "fresh anonymous server-rendered response has no personal cut",
  ).not.toMatch(
    /data-testid="events-my-events(?:-skeleton|-error)?"|data-feed-block="my-events"/u,
  );
  expect(html).not.toContain('"myEvents":{');
});
Then("no such block exists in the DOM", async ({ page }) => {
  await expect(page.getByTestId("events-my-events")).toHaveCount(0);
  await expect(page.getByTestId("events-my-events-skeleton")).toHaveCount(0);
  await expect(page.locator('[data-feed-block="my-events"]')).toHaveCount(0);
});

// ── Original public navigation and mobile obligations (#3526) ──────────────

Given(
  "the doctor has applied a format facet, selected a day in the month grid and widened the horizon",
  async ({ page, host, world }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openFeed(page, host.eventsPath);
    await filterPanel(page)
      .getByRole("group", { name: "Формат" })
      .getByRole("button", { name: "Онлайн", exact: true })
      .click();
    await page.waitForURL((url) =>
      url.searchParams.getAll("format").includes("online"),
    );
    await settle(page);
    const before = await feedCards(page).count();
    const more = page.getByTestId("events-feed-show-more");
    const step = Number(/\d+/u.exec(await more.innerText())![0]);
    await showMore(page, world);
    await expect(feedCards(page)).toHaveCount(before + step);
    expect(Number(params(page).get("count"))).toBe(before + step);
    await pickCompactDay(page, world);
  },
);

Then(
  "the feed, the month view and the facet panel are fully readable",
  async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(feedCards(page).first()).toBeVisible();
    await expect(page.getByTestId("events-compact-month")).toBeVisible();
    await expect(filterPanel(page)).toBeVisible();
    await page
      .getByRole("link", { name: "Календарь на месяц →", exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForURL((url) => url.searchParams.get("view") === "month");
    await expect(page.getByTestId("month-grid-desktop")).toBeVisible();
    await expect(filterPanel(page)).toBeVisible();
    await page
      .getByRole("link", { name: "← Лента событий", exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForURL((url) => !url.searchParams.has("view"));
    await expect(feedCards(page).first()).toBeVisible();
  },
);

Then(
  "an upcoming card carries no action of its own",
  async ({ page, host, world }) => {
    await expectUpcomingCard(page, host, world);
  },
);

Then(
  "feature 020's event page for that event opens, carrying its one-click sign-up",
  async ({ page, world }) => {
    const card = feedOf(world).card;
    if (!card) throw new Error("No upcoming card was read before");
    await expectLanding(page, card.href, card.title);
    const signup = page.getByTestId("event-signup-cta");
    await expect(signup).toHaveCount(1);
    await expect(signup).toBeVisible();
    await expect(signup).toHaveAccessibleName(/\S/u);
    const target = new URL((await signup.getAttribute("href"))!, page.url());
    expect(target.pathname).toBe("/register");
    // 020 LD-9 (020-design.md «The guest round trip»): the return target is
    // this page's URL including the mode tab, so a hybrid event returns to
    // the tab the page renders; a single-format event has no tab.
    const tabs = page.getByTestId("event-format-tabs");
    const mode =
      (await tabs.count()) > 0 ? await tabs.getAttribute("data-mode") : null;
    expect(target.searchParams.get("returnTo")).toBe(
      mode ? `${card.href}?mode=${mode}` : card.href,
    );
  },
);

When(
  "the doctor opens «События» with two facets applied",
  async ({ page, host }) => {
    await openFeed(page, `${host.eventsPath}?format=online&format=hybrid`);
  },
);

Then(
  "the facet panel is collapsed behind a «Фильтры» control showing the applied count",
  async ({ page }) => {
    await expect(page.getByTestId("events-filter-open")).toHaveText(
      "Фильтры (2)",
    );
    await expect(page.getByTestId("events-column")).toBeHidden();
  },
);

async function expectMobileFacetsOperable(page: Page): Promise<void> {
  const sheet = page.getByTestId("events-filter-sheet");
  await expect(sheet).toBeVisible();
  for (const label of ["Онлайн", "Очно и онлайн"]) {
    const option = sheet
      .getByRole("group", { name: "Формат", exact: true })
      .getByRole("button", { name: label, exact: true });
    await expect(option).toHaveAttribute("aria-pressed", "true");
    await option.click();
    await expect(option).toHaveAttribute("aria-pressed", "false");
    await option.click();
    await expect(option).toHaveAttribute("aria-pressed", "true");
  }
  const kind = sheet
    .getByRole("group", { name: "Вид события", exact: true })
    .getByRole("button", { name: "Вебинар", exact: true });
  await kind.click();
  await expect(kind).toHaveAttribute("aria-pressed", "true");
  await kind.click();
  await expect(kind).toHaveAttribute("aria-pressed", "false");
  const specialty = sheet.getByRole("group", {
    name: "Специальность",
    exact: true,
  });
  for (const [label, value] of [
    ["Все специальности", "all"],
    ["Моя и смежные", null],
  ] as const) {
    const option = specialty.getByRole("button", { name: label, exact: true });
    await option.click();
    await expect(option).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => params(page).get("specialty")).toBe(value);
  }
  const query = "Вебинар";
  const search = sheet.getByRole("searchbox");
  await search.fill(query);
  await expect.poll(() => params(page).get("q")).toBe(query);
  await search.fill("");
  await expect.poll(() => params(page).has("q")).toBe(false);

  // 019 Oct-5 EARS-7/13: validate the real option source before asserting
  // absent optional facets, rather than treating an absent control as a pass.
  const reading = await publicDoctorRead<{
    facets: Record<string, { slug: string; title: string; count: number }[]>;
  }>(
    page,
    "/v1/storefront/doctor/events?tense=upcoming&format=online&format=hybrid",
  );
  for (const [key, label] of [
    ["city", "Город"],
    ["direction", "Направление"],
  ] as const) {
    const options = reading.facets[key] ?? [];
    const group = sheet.getByRole("group", { name: label, exact: true });
    if (options.length === 0) {
      await expect(group, `${key}: no host options (019 Oct-5)`).toHaveCount(0);
    } else {
      const combo = group.getByRole("combobox");
      await combo.click();
      const option = page.getByRole("option", {
        name: options[0]!.title,
        exact: true,
      });
      await expect(option).toBeVisible();
      await option.click();
      await expect.poll(() => params(page).get(key!)).toBe(options[0]!.slug);
    }
  }
  const nmo = sheet.getByRole("switch", { name: "Только с НМО", exact: true });
  if (
    (reading.facets.nmo ?? []).filter((option) => option.count > 0).length < 2
  ) {
    await expect(
      nmo,
      "019 Oct-5: source cannot distinguish both NMO values",
    ).toHaveCount(0);
  } else {
    await nmo.click();
    await expect(nmo).toBeChecked();
    await nmo.click();
    await expect(nmo).not.toBeChecked();
  }
  const show = sheet.getByTestId("events-filter-show");
  await expect(show).toHaveText(/^Показать \d+ событи[йея]$/u);
  await show.click();
  await expect(sheet).toBeHidden();
}

Then(
  "the panel opens as a sheet with every facet operable",
  async ({ page }) => {
    await expectMobileFacetsOperable(page);
  },
);

async function expectInsideMobile(page: Page, locator: Locator): Promise<void> {
  const box = await boxOf(locator, "mobile element");
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
}

async function expectMobileCards(page: Page): Promise<string[]> {
  await expect(feedCards(page).first()).toBeVisible();
  for (const card of await feedCards(page).all()) {
    await expectInsideMobile(page, card);
    const title = card.locator("h3 a");
    await expect(title).toHaveAttribute("href", /^\/events\/[^/?#]+$/u);
    await expect(title).toHaveAccessibleName(/\S/u);
    const geometry = await card.evaluate((node) => {
      const plate = node.querySelector("[data-time-plate]");
      const body = plate?.nextElementSibling;
      return {
        display: getComputedStyle(node).display,
        plateBottom: plate?.getBoundingClientRect().bottom,
        bodyTop: body?.getBoundingClientRect().top,
      };
    });
    expect(geometry.display).toBe("block");
    expect(geometry.plateBottom, "mobile timeplate exists").toBeDefined();
    expect(geometry.bodyTop, "mobile body exists").toBeDefined();
    expect(geometry.bodyTop!).toBeGreaterThanOrEqual(geometry.plateBottom! - 1);
  }
  await expectNoOverflow(page.locator("html"), "mobile screen");
  return feedCards(page).locator("[data-event-recording]").allTextContents();
}

Then(
  "the day feed, the month grid, the live block and the card states render in the canvas mobile composition",
  async ({ page, host, world, $testInfo }) => {
    $testInfo.setTimeout(240_000);
    for (const dark of [false, true]) {
      await openFeed(page, `${host.eventsPath}?format=online&format=hybrid`);
      await setTheme(page, dark);
      await expect(page.getByTestId("events-filter-open")).toHaveText(
        "Фильтры (2)",
      );
      await expect(page.getByTestId("events-column")).toBeHidden();
      await page.getByTestId("events-filter-open").click();
      await expectMobileFacetsOperable(page);
      await openFeed(page, `${host.eventsPath}?format=online&format=hybrid`);
      const live = liveBlock(page);
      await expect(live).toBeVisible();
      await expect(live.getByRole("status").first()).toContainText(
        "Идёт сейчас",
      );
      await expectInsideMobile(page, live);
      const liveBox = await boxOf(live, "live strip");
      const feedBox = await boxOf(page.getByTestId("events-feed"), "day feed");
      expect(feedBox.y).toBeGreaterThanOrEqual(liveBox.y + liveBox.height - 1);
      const liveCards = feedCards(page).filter({ hasText: "В эфире" });
      expect(await liveCards.count(), "real mobile LIVE card").toBeGreaterThan(
        0,
      );
      for (const card of await liveCards.all()) {
        await expect(
          card.getByRole("status").filter({ visible: true }),
        ).toContainText("В эфире");
      }
      await expectMobileCards(page);
      await $testInfo.attach(`mobile-feed-${dark ? "dark" : "light"}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });

      await openFeed(page, `${host.eventsPath}?tense=past`);
      let recordings: string[] = [];
      for (let batch = 0; batch < 20; batch += 1) {
        recordings = await expectMobileCards(page);
        if (
          recordings.some((text) => /Запись\s*·/u.test(text)) &&
          recordings.some((text) => /Без записи/u.test(text))
        )
          break;
        if ((await page.getByTestId("events-feed-show-more").count()) === 0)
          break;
        await showMore(page, world);
        await settle(page);
      }
      expect(
        recordings.some((text) => /Запись\s*·/u.test(text)),
        "real published recording card",
      ).toBe(true);
      expect(
        recordings.some((text) => /Без записи/u.test(text)),
        "real card with no published cut",
      ).toBe(true);
      await $testInfo.attach(`mobile-past-${dark ? "dark" : "light"}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });

      await page
        .getByRole("link", { name: "Календарь на месяц →", exact: true })
        .filter({ visible: true })
        .click();
      await page.waitForURL((url) => url.searchParams.get("view") === "month");
      const month = page.getByTestId("month-calendar-mobile");
      await expect(month).toBeVisible();
      await expect(page.getByTestId("month-grid-desktop")).toBeHidden();
      await expectInsideMobile(page, month);
      const day = month
        .locator('button[aria-pressed="false"]:not([disabled])')
        .first();
      const label = await day.getAttribute("aria-label");
      expect(label, "labelled keyboard-operated day").toMatch(/\S/u);
      const picked = month.getByRole("button", { name: label!, exact: true });
      await picked.focus();
      await page.keyboard.press("Enter");
      await expect(picked).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("day-agenda")).toBeVisible();
      await expectNoOverflow(page.locator("html"), "mobile month");
      await $testInfo.attach(`mobile-month-${dark ? "dark" : "light"}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    }
  },
);

// ── Original archive/feed read-through obligations (#3531) ─────────────────

type DeliveredEvent = PublicDoctorCard & {
  id: string;
  startsAt: string;
  state: string;
  format: string;
  venueTimeZone: string | null;
};
/** The wall clock a delivered card shows to a viewer, or in its city in person (004 EARS-12). */
function deliveredTime(item: DeliveredEvent, viewerZone?: string): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: shownZoneOf(
      {
        participationFormat: item.format,
        venueTimeZone: item.venueTimeZone,
      },
      viewerZone,
    ),
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(item.startsAt));
}
const viewerZoneOf = (page: Page): Promise<string> =>
  page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
/**
 * The order of the cards on the page. The read orders them as Moscow sees them;
 * the page orders them again by what its viewer sees (004 EARS-12 «Order inside
 * a day»): the shown day, live events first, the shown time, the instant, the
 * id. «Прошедшие» is the exact reverse.
 */
function orderedForViewer(
  items: readonly DeliveredEvent[],
  viewerZone: string,
  past: boolean,
): DeliveredEvent[] {
  const ordered = items
    .map((item) => {
      const [day, time] = deliveredTime(item, viewerZone).split(" ");
      const live = item.state === "live" ? 0 : 1;
      return { item, key: [day, live, time, item.startsAt, item.id].join(" ") };
    })
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map(({ item }) => item);
  return past ? ordered.reverse() : ordered;
}
type DeliveredFeed = {
  today: string;
  from: string;
  to: string;
  remaining: number;
  nextBatch: number;
  nextFrom: string | null;
  days: { day: string; items: DeliveredEvent[] }[];
};
const deliveredReads = new WeakMap<
  StepWorld,
  { initial: DeliveredEvent[]; filtered?: DeliveredEvent[] }
>();

async function expectDeliveredFeed(
  page: Page,
): Promise<{ body: DeliveredFeed; items: DeliveredEvent[] }> {
  await settle(page);
  const query = params(page);
  if (!query.has("tense")) query.set("tense", "upcoming");
  for (const key of ["view", "day", "month"]) query.delete(key);
  const body = await publicDoctorRead<DeliveredFeed>(
    page,
    `/v1/storefront/doctor/events?${query}`,
  );
  const items = body.days.flatMap((day) => day.items);
  expect(items.length, "positive delivered set").toBeGreaterThan(0);
  expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
  const shown = orderedForViewer(
    items,
    await viewerZoneOf(page),
    query.get("tense") === "past",
  );
  const cards = feedCards(page);
  await expect(cards).toHaveCount(shown.length);
  expect(
    await cards
      .locator("h3 a")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href"))),
  ).toEqual(shown.map((item) => `/events/${item.slug}`));
  for (const [index, item] of shown.entries()) {
    await expect(cards.nth(index)).toBeVisible();
    await expect(cards.nth(index).locator("h3 a")).toHaveText(item.title);
  }
  return { body, items };
}

Given(
  "the public doctor feed has the Online format selected",
  async ({ page, host }) => {
    await page.context().clearCookies();
    await openFeed(page, `${host.eventsPath}?format=online`);
    await expect(
      filterPanel(page)
        .getByRole("group", { name: "Формат", exact: true })
        .getByRole("button", { name: "Онлайн", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  },
);

Given(
  "a past event whose recording feature 014 has published",
  async ({ page, world }) => {
    const body = await publicDoctorRead<DeliveredFeed>(
      page,
      "/v1/storefront/doctor/events?tense=past&format=online",
    );
    const recorded = body.days
      .flatMap((day) => day.items)
      .find((item) => item.recording?.primaryKind === "edited");
    expect(
      recorded,
      "published recording in the fixed Online past read",
    ).toBeDefined();
    const projection = await publicDoctorRead<{
      state: string;
      recording: { state: string; primaryKind: string };
    }>(page, `/v1/storefront/doctor/events/${recorded!.slug}`);
    expect(projection.state).toBe("ended");
    expect(projection.recording).toMatchObject({
      state: "montage",
      primaryKind: "edited",
    });
    feedOf(world).card = {
      title: recorded!.title,
      href: `/events/${recorded!.slug}`,
    };
  },
);

function originalRecordedCard(page: Page, world: StepWorld): Locator {
  const card = feedOf(world).card;
  if (!card) throw new Error("Published past card was not selected");
  return feedCards(page).filter({
    has: page.locator(`h3 a[href="${card.href}"]`),
  });
}
Then(
  "the same card unit renders in its «прошло — есть запись» state",
  async ({ page, world }) => {
    const card = originalRecordedCard(page, world);
    await expect(card).toBeVisible();
    await expect(card.locator("[data-event-recording]")).toContainText(
      "Запись",
    );
  },
);
Then(
  "the card offers «Смотреть запись» instead of a sign-up action and lists no materials",
  async ({ page, world }) => {
    await expect(
      originalRecordedCard(page, world).getByRole("link", {
        name: "Смотреть запись",
        exact: true,
      }),
    ).toHaveAttribute("href", feedOf(world).card!.href);
    await expect(
      feedCards(page).getByText(/Участвовать|Записаться|Материалы/u),
    ).toHaveCount(0);
  },
);
Then("the past events are grouped by month, newest first", async ({ page }) => {
  expect(params(page).get("tense")).toBe("past");
  const { items } = await expectDeliveredFeed(page);
  const viewerZone = await viewerZoneOf(page);
  const ids = await page
    .getByTestId("events-feed")
    .locator('section[id^="day-"]')
    .evaluateAll((nodes) => nodes.map((node) => node.id));
  expect(ids).toEqual(
    [
      ...new Set(
        items.map(
          (item) => `day-${deliveredTime(item, viewerZone).slice(0, 7)}`,
        ),
      ),
    ]
      .sort()
      .reverse(),
  );
  // Newest first by the time each card shows (004 EARS-12).
  const shown = items.map((item) => deliveredTime(item));
  expect(shown).toEqual([...shown].sort().reverse());
});
// An explicit range bypasses both count-based boundaries under test (019 LD-2).
async function onlineArchive(page: Page) {
  const rows: DeliveredEvent[] = [];
  let from = "1900-01-01";
  for (;;) {
    const range = await publicDoctorRead<DeliveredFeed>(
      page,
      `/v1/storefront/doctor/events?tense=past&format=online&from=${from}`,
    );
    rows.unshift(...range.days.flatMap((day) => day.items));
    // The row cap keeps the oldest whole days of an explicit past range.
    if (range.to > range.today) break;
    expect(range.to > from).toBe(true);
    from = range.to;
  }
  expect(rows.every((item) => item.format === "online")).toBe(true);
  expect(new Set(rows.map((item) => item.id)).size).toBe(rows.length);
  return rows;
}

const archiveDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Moscow",
});
function pastBatch(rows: DeliveredEvent[]) {
  const day = (row: DeliveredEvent) =>
    archiveDay.format(new Date(row.startsAt));
  const last = rows[Math.min(rows.length, 10) - 1];
  if (!last) return [];
  const boundary = day(last);
  return rows.filter((row) => day(row) >= boundary);
}

Then(
  /^the screen holds the 10 most recent past events, «Показать ещё 10 \(осталось N\)» adding the next older ones$/u,
  async ({ page, world }) => {
    const before = await expectDeliveredFeed(page);
    const archive = await onlineArchive(page);
    const first = pastBatch(archive);
    const older = archive.slice(first.length);
    const next = pastBatch(older);
    expect(next.length, "older events for the paging journey").toBeGreaterThan(
      0,
    );
    const ids = (rows: DeliveredEvent[]) => rows.map((row) => row.id);
    const boundary = (rows: DeliveredEvent[]) =>
      archiveDay.format(new Date(rows.at(-1)!.startsAt));
    expect(ids(before.items)).toEqual(ids(first));
    expect(before.body.from).toBe(boundary(first));
    expect(before.body.nextFrom).toBe(boundary(next));
    expect(before.body.nextBatch).toBe(next.length);
    expect(before.body.remaining).toBe(older.length);
    expect(before.items.every((item) => item.format === "online")).toBe(true);
    const more = page.getByTestId("events-feed-show-more");
    await expect(more).toHaveText(
      `Показать ещё ${next.length} (осталось ${older.length})`,
    );
    await showMore(page, world);
    const after = await expectDeliveredFeed(page);
    expect(ids(after.items)).toEqual(ids([...first, ...next]));
    expect(after.items.every((item) => item.format === "online")).toBe(true);
    expect(params(page).get("from")).toBe(boundary(next));
    expect(after.body.from).toBe(boundary(next));
    expect(after.items.map((item) => item.startsAt)).toEqual(
      after.items
        .map((item) => item.startsAt)
        .sort()
        .reverse(),
    );
    expect(after.body.remaining).toBe(older.length - next.length);
    expect(after.body.from < before.body.from).toBe(true);
  },
);
Then(
  "no separate archive page, tab or block below the feed is rendered",
  async ({ page }) => {
    await expect(page.getByText("Архив записей", { exact: true })).toHaveCount(
      0,
    );
    await expect(page.getByRole("tab", { name: /архив/iu })).toHaveCount(0);
    await expect(page.locator('main a[href^="/archive"]')).toHaveCount(0);
    await expect(page).toHaveURL((url) => url.pathname === "/events");
  },
);

When(
  "the doctor read contract answers a feed request",
  async ({ page, host, world }) => {
    await openFeed(page, host.eventsPath);
    const { items } = await expectDeliveredFeed(page);
    expect(
      items.some((item) => item.format !== "online"),
      "non-Online facet positive control",
    ).toBe(true);
    deliveredReads.set(world, { initial: items });
  },
);
Then(
  "every event in the response is rendered or excluded only by the applied facets in the URL",
  async ({ page, world }) => {
    const state = deliveredReads.get(world);
    if (!state) throw new Error("Initial Doctor read was not inspected");
    await filterPanel(page)
      .getByRole("group", { name: "Формат", exact: true })
      .getByRole("button", { name: "Онлайн", exact: true })
      .click();
    await page.waitForURL((url) =>
      url.searchParams.getAll("format").includes("online"),
    );
    const { items } = await expectDeliveredFeed(page);
    expect(items.every((item) => item.format === "online")).toBe(true);
    expect(items.map((item) => item.id)).not.toEqual(
      state.initial.map((item) => item.id),
    );
    state.filtered = items;
  },
);
Then(
  "no event is delivered to the client and hidden there",
  async ({ page, world }) => {
    const before = deliveredReads.get(world)?.filtered;
    if (!before) throw new Error("Online Doctor read was not inspected");
    const more = page.getByTestId("events-feed-show-more");
    await expect(more).toHaveText(/^Показать ещё \d+ \(осталось \d+\)$/u);
    const step = Number(/\d+/u.exec(await more.innerText())![0]);
    await showMore(page, world);
    const { items } = await expectDeliveredFeed(page);
    expect(items.length).toBe(before.length + step);
    expect(items.slice(0, before.length).map((item) => item.id)).toEqual(
      before.map((item) => item.id),
    );
    expect(params(page).getAll("format")).toEqual(["online"]);
    expect(Number(params(page).get("count"))).toBe(items.length);
  },
);

// ── EARS-3 (#2885): a signed-in doctor is targeted on the profile specialty ──

/** The doctor host's remembered-specialty cookie (017 EARS-6). */
const SPECIALTY_COOKIE = "__Host-ds_specialty";
/** The BFF session cookie the sign-in left (003). */
const SESSION_COOKIE_NAME = "__Host-ds_session";

Given("the device remembers no specialty", async ({ context }) => {
  // Only the remembered specialty goes; the session stays, so the feed can
  // target nothing but the profile specialty.
  await context.clearCookies({ name: SPECIALTY_COOKIE });
  const names = (await context.cookies()).map((cookie) => cookie.name);
  expect(names).not.toContain(SPECIALTY_COOKIE);
  expect(names).toContain(SESSION_COOKIE_NAME);
});

Then(
  "the head subline reads «События по вашей специальности и смежным»",
  async ({ page }) => {
    await expect(page.getByTestId("events-feed-subline-scope")).toHaveText(
      "События по вашей специальности и смежным",
    );
  },
);

/** The event pages the day feed links, in order — the viewer-independent identity of a feed. */
async function feedHrefs(page: Page): Promise<(string | null)[]> {
  await expect(feedCards(page).first()).toBeVisible();
  return feedCards(page).evaluateAll((cards) =>
    cards.map(
      (card) =>
        (card.matches("a") ? card : card.querySelector("a"))?.getAttribute(
          "href",
        ) ?? null,
    ),
  );
}

Then(
  "the feed lists the events a guest who chose the doctor's profile specialty reads, not the untargeted feed",
  async ({ page, browser, baseURL, httpCredentials, locale, host }) => {
    const signedIn = await feedHrefs(page);
    const guestFeed = async (specialty?: string) => {
      const context = await browser.newContext({
        ...(baseURL ? { baseURL } : {}),
        ...(httpCredentials ? { httpCredentials } : {}),
        ...(locale ? { locale } : {}),
        viewport: page.viewportSize(),
      });
      try {
        const guest = await context.newPage();
        if (specialty)
          await chooseGuestSpecialty(guest, host.eventsPath, specialty);
        await openFeed(guest, host.eventsPath);
        return await feedHrefs(guest);
      } finally {
        await context.close();
      }
    };
    // Every pooled golden doctor's profile holds the catalogue account's specialty.
    expect(signedIn).toEqual(
      await guestFeed(golden.doctors.verifiedCardiologist.specialtyName),
    );
    expect(signedIn).not.toEqual(await guestFeed());
  },
);
