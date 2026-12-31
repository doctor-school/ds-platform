import { expect, test, type Locator, type Page } from "@playwright/test";
import { type PillEntry, shownDayOf } from "@ds/e2e/month-pills";

/**
 * 004 EARS-19 — the month-calendar view fidelity pin (`/webinars?view=month`,
 * `events-feed-month.dc.html`, design §5.4). Drives the DEV-STAND-gated live portal
 * (guest, no session — the month projection is public) at BOTH breakpoints ×
 * BOTH themes, asserting the canvas STRUCTURE rather than pixels: the 7-column
 * desktop grid + its weekday header + state legend + «← Лента событий» switch link;
 * the mobile dot-grid + selected-day agenda + day selection; the live signal
 * carried in text, never colour-only. `test.skip`s on a bare CI run (no
 * `E2E_PORTAL_URL`), like the sibling live-stand specs.
 *
 * Requires the month to carry seeded events (a live event today, a past event
 * earlier in the month, future events) — see the live-verify seeding recipe on
 * the PR. МСК-no-drift (EARS-12) is covered by the discovery МСК specs; the
 * month grid folds through the same pure helpers.
 */
const DESKTOP = { width: 1280, height: 900 };
const MOBILE = { width: 390, height: 844 };
const THEMES = ["light", "dark"] as const;

/**
 * Wait until the client chunks have run (#3229, slot run): `domcontentloaded` hands
 * back a server-rendered page whose picker ‹ › and dot-grid day buttons are not yet
 * wired, so a click lands on dead markup — the same hydration wait as
 * `@ds/e2e/sign-in`.
 */
async function untilHydrated(page: Page): Promise<void> {
  await page.waitForLoadState("load");
  await page.waitForLoadState("networkidle");
}

async function applyTheme(page: Page, theme: (typeof THEMES)[number]) {
  await page.evaluate(
    (dark) => document.documentElement.classList.toggle("dark", dark),
    theme === "dark",
  );
  await page.waitForTimeout(250);
}

/** The current МСК `{ year, month }` (the page's displayed-month default). */
function mskNowYm(): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  return {
    year: Number(parts.find((p) => p.type === "year")!.value),
    month: Number(parts.find((p) => p.type === "month")!.value),
  };
}

/** `{year, month}` shifted by `delta` months (year boundary handled). */
function shiftYm(ym: { year: number; month: number }, delta: number) {
  const ordinal = ym.year * 12 + (ym.month - 1) + delta;
  return { year: Math.floor(ordinal / 12), month: (ordinal % 12) + 1 };
}

/**
 * The capitalised «Месяц год» title the portal composes (`formatMonthTitle`)
 * — Intl `ru-RU` long month + year, the « г.» era marker stripped.
 */
function ruMonthTitle(ym: { year: number; month: number }): string {
  const label = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    month: "long",
    year: "numeric",
  })
    .format(new Date(Date.UTC(ym.year, ym.month - 1, 15, 12)))
    .replace(/\s*г\.?$/, "");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Shading-rule sweep (owner rule, #1052 verdict #2): a cell carries the muted
 * calendar bg ⇔ it is a weekend column (сб/вс — indices 5/6) OR out-of-month
 * filler; every other cell — an EMPTY WEEKDAY included — stays transparent,
 * i.e. reads the card surface behind it. Out-of-month filler is derived from
 * the date labels: cells before the first «1» are the previous month's tail,
 * cells from the second «1» on are the next month's head.
 */
async function collectShadingViolations(grid: Locator): Promise<string[]> {
  return grid.evaluate((root) => {
    const rows = [
      ...root.querySelectorAll(".grid.grid-cols-7.border-b.border-hairline"),
    ];
    const cells = rows.flatMap((row) => [...row.children] as HTMLElement[]);
    const labels = cells.map((c) =>
      parseInt(c.querySelector("span")?.textContent ?? "", 10),
    );
    const firstDay1 = labels.indexOf(1);
    let secondDay1 = -1;
    for (let i = firstDay1 + 1; i < labels.length; i++) {
      if (labels[i] === 1) {
        secondDay1 = i;
        break;
      }
    }
    const bad: string[] = [];
    if (cells.length < 28 || firstDay1 === -1) {
      bad.push(`malformed grid: ${cells.length} cells, firstDay1=${firstDay1}`);
      return bad;
    }
    const TRANSPARENT = "rgba(0, 0, 0, 0)";
    cells.forEach((cell, i) => {
      const inMonth = i >= firstDay1 && (secondDay1 === -1 || i < secondDay1);
      const weekend = i % 7 >= 5;
      const expectMuted = weekend || !inMonth;
      const bg = getComputedStyle(cell).backgroundColor;
      const actualMuted = bg !== TRANSPARENT;
      if (actualMuted !== expectMuted) {
        bad.push(
          `cell ${i} (label ${labels[i]}, col ${i % 7}, inMonth=${inMonth}): bg=${bg}`,
        );
      }
    });
    return bad;
  });
}

test.describe("004 EARS-19 month-calendar view fidelity", () => {
  test.skip(
    !process.env.E2E_PORTAL_URL,
    "requires a live portal (E2E_PORTAL_URL) — manual dev-stand gate",
  );

  test.beforeEach(async ({ context }) => {
    await context.clearCookies();
  });

  for (const theme of THEMES) {
    test(`EARS-19: desktop 7-column grid, legend and switcher render (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize(DESKTOP);
      await page.goto("/webinars?view=month", {
        waitUntil: "domcontentloaded",
      });
      await untilHydrated(page);
      await applyTheme(page, theme);

      // The desktop grid pane (display-only calendar — no ARIA grid roles; the
      // weekday header + ≥35 day cells render as plain, contrast-safe markup).
      const grid = page.getByTestId("month-grid-desktop");
      await expect(grid).toBeVisible();
      await expect(grid.locator("a[href^='/webinars/']").first()).toBeVisible();

      // The displayed month (МСК, capitalised — «<Месяц> <год>») on the picker trigger.
      await expect(
        page.getByTestId("month-toolbar").locator("summary"),
      ).toBeVisible();

      // The state legend — the three labelled swatches (colour is never the only
      // cue). Scoped to the legend container: the «Идёт сейчас» label also
      // appears on every live pill, so a page-wide match is ambiguous when the
      // month carries live events (gate §4.3 D6 legend copy).
      const legend = grid.getByTestId("grid-legend");
      await expect(legend.getByText("Идёт сейчас")).toBeVisible();
      await expect(legend.getByText("Запланировано")).toBeVisible();
      await expect(legend.getByText("Прошло")).toBeVisible();

      // The head switch link back to the feed (gate row 51) — the ONE codec drops
      // only `view`, so the current month (no `month` param) returns to the bare feed.
      const toFeed = page.getByTestId("events-view-switch");
      await expect(toFeed).toHaveText("← Лента событий");
      await expect(toFeed).toHaveAttribute(
        "href",
        /^\/webinars(\?month=\d{4}-\d{2})?$/,
      );

      // Today is outlined + labelled «· сегодня» in the grid (independent of seed).
      await expect(grid.getByText(/· сегодня/)).toBeVisible();

      // At least one event pill links to an event page (EARS-8 pattern).
      await expect(grid.locator('a[href^="/webinars/"]').first()).toBeVisible();
    });

    test(`EARS-19: canvas scale invariants — 11px pills, 118px cells, 300px column + month view span the 1240px content column, header/hero one blue (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto("/webinars?view=month", {
        waitUntil: "domcontentloaded",
      });
      await untilHydrated(page);
      await applyTheme(page, theme);

      const grid = page.getByTestId("month-grid-desktop");
      await expect(grid).toBeVisible();

      // Pill scale — canvas line 234: computed font-size 11px (the #1052 gate
      // defect was the composed page falling back to base 16px).
      const pill = grid.locator("a[href^='/webinars/']").first();
      await expect(pill).toBeVisible();
      expect(await pill.evaluate((el) => getComputedStyle(el).fontSize)).toBe(
        "11px",
      );

      // Pill clamp — canvas `clamp2` (#1052 verdict #2): two lines, one more for
      // a zone label and one more for the word «Отменено» (004 EARS-24).
      const clamps = await grid.evaluate((root) =>
        [...root.querySelectorAll("a[href^='/webinars/']")]
          .map((a) => {
            const text = a.querySelector<HTMLElement>("[class*='line-clamp']");
            if (!text) return { pill: a.textContent, ok: false };
            const cs = getComputedStyle(text);
            const lines = Number(cs.webkitLineClamp);
            return {
              pill: a.textContent,
              ok:
                lines >= 2 &&
                lines <= 4 &&
                cs.overflow === "hidden" &&
                // The clamp actually bites, not just declares (1px tolerance).
                text.getBoundingClientRect().height <=
                  lines * parseFloat(cs.lineHeight) + 1,
            };
          })
          .filter((entry) => !/^\s*\+\d+\s*ещё/u.test(entry.pill ?? "")),
      );
      expect(clamps.length).toBeGreaterThan(0);
      expect(clamps.filter((entry) => !entry.ok)).toEqual([]);

      // Cell scale — canvas line 233: min-height 118px.
      expect(
        await pill.evaluate(
          (el) => getComputedStyle(el.parentElement!.parentElement!).minHeight,
        ),
      ).toBe("118px");

      // Page column — `events-feed.dc.html` «боковая колонка» (:45): the 300px
      // column (filter only in the month view) beside the month view; together
      // they span the 1240px content column at ≥1336px viewports (gate row 52).
      const toolbar = page.getByTestId("month-toolbar");
      const column = await page.getByTestId("events-column").boundingBox();
      const gridBox = await grid.boundingBox();
      expect(column).not.toBeNull();
      expect(gridBox).not.toBeNull();
      expect(column!.width).toBe(300);
      expect(
        Math.abs(gridBox!.x + gridBox!.width - column!.x - 1240),
      ).toBeLessThanOrEqual(0.5);

      // Trigger contrast (owner verdict #1, #1052): «Июль 2026 ▾» reads as a WHITE
      // bordered control on the navy hero — the Button `outline` surface (2px
      // border, an opaque non-blue fill), never the old filled-blue `<summary>`
      // (`bg-primary-action` = the hero blue #114D9E) that blended into the band.
      const trigger = toolbar.locator("summary");
      const triggerStyle = await trigger.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { bg: cs.backgroundColor, borderWidth: cs.borderTopWidth };
      });
      expect(triggerStyle.borderWidth).toBe("2px");
      expect(triggerStyle.bg).not.toBe("rgb(17, 77, 158)");
      expect(triggerStyle.bg).not.toBe("rgba(0, 0, 0, 0)");

      // No pill leaks past its own cell box (the recorded #1052 overflow defect
      // at 4 events/day) — every pill's border box stays inside its cell.
      const overflows = await grid.evaluate((root) => {
        const bad: string[] = [];
        for (const a of root.querySelectorAll("a[href^='/webinars/']")) {
          const cell = a.parentElement!.parentElement!;
          const cr = cell.getBoundingClientRect();
          const ar = a.getBoundingClientRect();
          if (
            ar.right > cr.right + 1 ||
            ar.left < cr.left - 1 ||
            ar.bottom > cr.bottom + 1
          ) {
            bad.push(a.textContent ?? "");
          }
        }
        return bad;
      });
      expect(overflows).toEqual([]);

      // One continuous blue band — the app-shell header and the hero share the
      // same navy fill (owner verdict #4, #1085): #114D9E in BOTH themes — no
      // colour seam between the chrome bar and the poster band.
      const [shellBg, heroBg] = await page.evaluate(() => {
        const shell = document.querySelector("header")!;
        const heroBand = document.querySelector("main header")!;
        return [
          getComputedStyle(shell).backgroundColor,
          getComputedStyle(heroBand).backgroundColor,
        ];
      });
      expect(shellBg).toBe(heroBg);
      expect(shellBg).toBe("rgb(17, 77, 158)");

      // Header AA (owner verdict #4, #1085): the light band is now navy
      // blue.700 (#114D9E, white 8.14:1 full AA), so the desktop nav reverted
      // to its pre-#1083 size — computed 14px at weight ≥ 700 (the large-text
      // `text-xl` route of #1083 was rejected) — and the white chips carry the
      // canvas navy ink #114D9E in BOTH themes (8.14:1 on white).
      const navLink = page
        .getByTestId("shell-nav-desktop")
        .getByRole("link", { name: "Эфиры" });
      const navStyle = await navLink.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight) };
      });
      expect(navStyle.size).toBe(14);
      expect(navStyle.weight).toBeGreaterThanOrEqual(700);
      const loginChip = page.getByTestId("shell-login");
      await expect(loginChip).toBeVisible(); // guest run (cookies cleared)
      const chipStyle = await loginChip.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { color: cs.color, bg: cs.backgroundColor };
      });
      expect(chipStyle.color).toBe("rgb(17, 77, 158)");
      expect(chipStyle.bg).toBe("rgb(255, 255, 255)");

      // Live-pill weight — canvas evLive (owner verdict #3 at #1052, #1080):
      // the red pill's `time · title` run computes weight 700 like a planned
      // pill (the seed carries a live event today).
      const livePill = grid
        .locator("a[href^='/webinars/']")
        .filter({ hasText: "Идёт сейчас" })
        .first();
      await expect(livePill).toBeVisible();
      expect(
        await livePill.evaluate((el) => getComputedStyle(el).fontWeight),
      ).toBe("700");

      // Head parity — the month view shares the feed's canvas head (gate row 50):
      // no «МЕСЯЦ» kicker, no Academy hero tagline.
      const head = page.locator('[data-feed-block="head"]');
      await expect(head.getByText(/^месяц$/i)).toHaveCount(0);
      await expect(page.getByText("Врачи учат врачей")).toHaveCount(0);

      // Legend row — canvas line 155 + owner rule (#1052 verdict #2): the
      // bottom-right accent link is ALWAYS the displayed month + 1, rendered
      // regardless of event data.
      const nextYm = shiftYm(mskNowYm(), 1);
      const nextMonthLink = page.getByTestId("next-month-link");
      await expect(nextMonthLink).toBeVisible();
      await expect(nextMonthLink).toHaveText(`${ruMonthTitle(nextYm)} →`);
      await expect(nextMonthLink).toHaveAttribute(
        "href",
        `/webinars?view=month&month=${nextYm.year}-${String(nextYm.month).padStart(2, "0")}`,
      );

      // Pill cap (scope item 10, canvas update 2026-07-17): a desktop cell
      // renders at most 3 event pills, live-first; a 4+-events day appends the
      // «+N ещё» overflow link instead. The 4+-event day is read off the
      // stand's own month read (the page's guest read), not a seed name: the
      // golden dataset's dense Academy day (#3229), a local seed's busy day.
      const ym = mskNowYm();
      const monthKey = `${ym.year}-${String(ym.month).padStart(2, "0")}`;
      const entries = (await (
        await page.request.get(`/v1/public/events?month=${monthKey}`, {
          headers: { accept: "application/json" },
        })
      ).json()) as PillEntry[];
      const perDay = new Map<string, number>();
      for (const entry of entries) {
        const day = shownDayOf(entry);
        perDay.set(day, (perDay.get(day) ?? 0) + 1);
      }
      const dense = [...perDay].find(([, n]) => n >= 4);
      expect(dense, `${monthKey} carries a day with 4+ events`).toBeDefined();
      const [denseDay, denseCount] = dense!;
      const moreLink = grid.locator(`a[href*="day=${denseDay}"]`, {
        hasText: /^\+\d+ ещё$/,
      });
      await expect(moreLink).toHaveText(`+${denseCount - 3} ещё`);
      expect(
        await moreLink.evaluate(
          (a) =>
            a.parentElement!.querySelectorAll("a[href^='/webinars/']").length,
        ),
        `${denseDay} renders three pills before its overflow link`,
      ).toBe(3);
      const capViolations = await grid.evaluate((root) => {
        const bad: string[] = [];
        const cells = new Set<Element>();
        for (const a of root.querySelectorAll("a[href^='/webinars/']")) {
          cells.add(a.parentElement!.parentElement!);
        }
        for (const cell of cells) {
          const pills = cell.querySelectorAll("a[href^='/webinars/']").length;
          const more = [...cell.querySelectorAll("a")].some((a) =>
            /^\+\d+ ещё$/.test(a.textContent ?? ""),
          );
          if (pills > 3) bad.push(`cell with ${pills} pills`);
          if (more && pills !== 3) {
            bad.push(`overflow cell with ${pills} pills`);
          }
        }
        return bad;
      });
      expect(capViolations).toEqual([]);
    });

    test(`EARS-19: shading rule + always-on next-month link on an empty far-future month (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize(DESKTOP);

      // Current (seeded) month — muted bg ⇔ weekend/out-of-month ONLY; an
      // empty WEEKDAY cell reads the card surface (transparent cell bg).
      await page.goto("/webinars?view=month", {
        waitUntil: "domcontentloaded",
      });
      await untilHydrated(page);
      await applyTheme(page, theme);
      const grid = page.getByTestId("month-grid-desktop");
      await expect(grid).toBeVisible();
      expect(await collectShadingViolations(grid)).toEqual([]);

      // A far-future month with ZERO events (next МСК year, November): the
      // grid still renders, every weekday is empty and unshaded, and the
      // next-month link still renders as displayed + 1 («Декабрь <year+1> →»,
      // the always-on owner rule) — the old counts-conditional rendering
      // would have dropped it here.
      const farYear = mskNowYm().year + 1;
      await page.goto(`/webinars?view=month&month=${farYear}-11`, {
        waitUntil: "domcontentloaded",
      });
      await untilHydrated(page);
      await applyTheme(page, theme);
      const farGrid = page.getByTestId("month-grid-desktop");
      await expect(farGrid).toBeVisible();
      await expect(farGrid.locator("a[href^='/webinars/']")).toHaveCount(0);
      expect(await collectShadingViolations(farGrid)).toEqual([]);

      const farLink = page.getByTestId("next-month-link");
      await expect(farLink).toBeVisible();
      await expect(farLink).toHaveText(
        `${ruMonthTitle({ year: farYear, month: 12 })} →`,
      );
      await expect(farLink).toHaveAttribute(
        "href",
        `/webinars?view=month&month=${farYear}-12`,
      );
    });

    test(`EARS-19: mobile dot-grid + agenda render and day selection works (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize(MOBILE);
      await page.goto("/webinars?view=month", {
        waitUntil: "domcontentloaded",
      });
      await untilHydrated(page);
      await applyTheme(page, theme);

      const mobile = page.getByTestId("month-calendar-mobile");
      await expect(mobile).toBeVisible();
      // The dot-grid renders one button per calendar cell (≥ 28 in-month + filler).
      const dayButtons = mobile.getByRole("button");
      expect(await dayButtons.count()).toBeGreaterThanOrEqual(28);

      // The selected-day agenda renders below the grid (default = today МСК).
      await expect(page.getByTestId("day-agenda")).toBeVisible();

      // Selecting an enabled in-month day updates the agenda without navigation.
      const urlBefore = page.url();
      const enabled = mobile.getByRole("button").filter({ hasNotText: "" });
      const target = enabled.nth(10);
      await target.click();
      await expect(target).toHaveAttribute("aria-pressed", "true");
      expect(page.url()).toBe(urlBefore); // client-side presentation state only
    });

    // 019 EARS-13 (wave-2 gate row 61) — the FEED view at 390 px, the twin of
    // the month view's mobile pin above: the facet column steps behind
    // «Фильтры» (row 60), every card title links this host's own event path,
    // and the page does not overflow horizontally. Its axe arm at 390 lives in
    // `a11y/discovery-axe.e2e.spec.ts`.
    test(`019 EARS-13: mobile feed view renders behind «Фильтры» with linked cards and no overflow (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize(MOBILE);
      await page.goto("/webinars", { waitUntil: "domcontentloaded" });
      await untilHydrated(page);
      await applyTheme(page, theme);

      await expect(page.getByTestId("events-feed-view")).toBeVisible();
      await expect(page.locator('[data-feed-block="feed"]')).toBeVisible();
      await expect(page.getByTestId("events-filter-open")).toBeVisible();
      await expect(page.getByTestId("events-column")).toBeHidden();

      const cards = page.locator("[data-webinar-card]");
      expect(await cards.count()).toBeGreaterThan(0);
      for (const card of await cards.all()) {
        const title = card.getByRole("heading", { level: 3 }).getByRole("link");
        await expect(title).toHaveAttribute("href", /^\/webinars\/[^/?#]+$/);
        await expect(title).toHaveAccessibleName(/\S/);
        await expect(title).toBeVisible();
      }

      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(
        overflow,
        "the feed must not overflow at 390 px",
      ).toBeLessThanOrEqual(1);
    });

    test(`gate row 50: the feed view's head is the canvas head — title, subline, tense tabs, no hero taglines (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto("/webinars", { waitUntil: "domcontentloaded" });
      await untilHydrated(page);
      await applyTheme(page, theme);

      const head = page.locator('[data-feed-block="head"]');
      await expect(head).toBeVisible();
      await expect(
        head.getByRole("heading", { level: 1, name: "Расписание эфиров" }),
      ).toBeVisible();
      // Row 19: the counted subline «N эфиров · M школ» (plain digits).
      await expect(head.getByTestId("events-feed-subline-counts")).toHaveText(
        /^\d+ эфир(а|ов)? · \d+ школ(а|ы)?$/,
      );
      const tabs = head.getByTestId("events-tense-tabs");
      await expect(tabs.getByRole("tab")).toHaveText(["Прошедшие", "Будущие"]);
      await expect(tabs.getByRole("tab", { name: "Будущие" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      // The month view is one link away from the head (gate row 51).
      const toMonth = head.getByTestId("events-view-switch");
      await expect(toMonth).toHaveText("Календарь на месяц →");
      await expect(toMonth).toHaveAttribute("href", "/webinars?view=month");

      // The Academy hero taglines leave the head (row 50) and the cursor-era
      // in-list tabs and «Неделя / Месяц» switcher are gone from the feed view.
      await expect(page.getByText("Врачи учат врачей")).toHaveCount(0);
      await expect(page.getByText("Бесплатно · без бюрократии")).toHaveCount(0);
      await expect(page.getByTestId("view-switcher")).toHaveCount(0);
      await expect(page.getByTestId("event-list-tabs")).toHaveCount(0);
    });

    test(`owner verdict #7: nav «Эфиры» from an event page points at the canonical /webinars and lands on the feed view (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });

      // `/` is the Academy home (#1313); the canonical listing is `/webinars`.
      await page.goto("/webinars", { waitUntil: "domcontentloaded" });
      await untilHydrated(page);
      await applyTheme(page, theme);
      await expect(page.getByTestId("events-feed-view")).toBeVisible();

      // From an event detail page the nav «Эфиры» link points straight at
      // `/webinars` and navigates back to the canonical listing.
      const eventHref = await page
        .getByTestId("events-feed")
        .locator("a[href^='/webinars/']")
        .first()
        .getAttribute("href");
      expect(eventHref).toBeTruthy();
      await page.goto(eventHref!, { waitUntil: "domcontentloaded" });
      await untilHydrated(page);
      await applyTheme(page, theme);
      const broadcastsNav = page
        .getByTestId("shell-nav-desktop")
        .getByRole("link", { name: "Эфиры" });
      await expect(broadcastsNav).toHaveAttribute("href", "/webinars");
      await broadcastsNav.click();
      await page.waitForURL("**/webinars");
      await expect(page.getByTestId("events-feed-view")).toBeVisible();
    });

    test(`owner verdict #4: the picker year ‹ › pages in place — popover stays open, counters swap, no navigation (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto("/webinars?view=month", {
        waitUntil: "domcontentloaded",
      });
      await untilHydrated(page);
      await applyTheme(page, theme);

      const picker = page.getByTestId("month-toolbar").locator("details");
      // Open the disclosure (native <details> — no client state for open/close).
      await picker.locator("summary").click();
      await expect(picker).toHaveJSProperty("open", true);

      const yearLabel = page.getByTestId("month-picker-year");
      const startYear = (await yearLabel.textContent())?.trim();
      const urlBefore = page.url();

      // Step a whole year forward — the current month sits mid-window, so the ›
      // step is an in-place client button (never the edge navigation link).
      await picker.getByRole("button", { name: "Следующий год" }).click();

      // The popover stayed open, the year + counters swapped, NOTHING navigated.
      await expect(picker).toHaveJSProperty("open", true);
      const endYear = (await yearLabel.textContent())?.trim();
      expect(endYear).not.toBe(startYear);
      expect(Number(endYear)).toBe(Number(startYear) + 1);
      expect(page.url()).toBe(urlBefore);
    });

    test(`owner verdict #6: the four month-toolbar controls (picker ‹ › «Сегодня») render one equal height (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto("/webinars?view=month", {
        waitUntil: "domcontentloaded",
      });
      await untilHydrated(page);
      await applyTheme(page, theme);

      const toolbar = page.getByTestId("month-toolbar");
      await expect(toolbar).toBeVisible();

      // The picker trigger (`<summary>`) + the three outline `Button` anchors
      // (‹, ›, «Сегодня» — each carries the `outline` variant's `border-2`) must
      // share ONE rendered height. The trigger regressed SHORTER because its
      // `<details>` wrapper stretched under the toolbar's `items-stretch` while
      // the summary sat at its own content height (owner verdict #6 on #1052).
      const heights = await toolbar.evaluate((root) => {
        // The picker trigger (`<summary>`) + the three outline Button anchors,
        // by their own test ids (the picker popover's month-cell anchors excluded).
        const els = [
          root.querySelector("summary"),
          ...["month-prev", "month-next", "month-today"].map((id) =>
            root.querySelector(`[data-testid="${id}"]`),
          ),
        ].filter(Boolean) as HTMLElement[];
        return els.map(
          (el) => Math.round(el.getBoundingClientRect().height * 100) / 100,
        );
      });
      expect(heights.length).toBe(4);
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(
        1,
      );
    });

    test(`owner verdict #6: the picker year ‹ › pages in place ≥3 steps EACH direction across the former ±1 edge — popover open, no navigation (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto("/webinars?view=month", {
        waitUntil: "domcontentloaded",
      });
      await untilHydrated(page);
      await applyTheme(page, theme);

      const picker = page.getByTestId("month-toolbar").locator("details");
      await picker.locator("summary").click();
      await expect(picker).toHaveJSProperty("open", true);

      const yearLabel = page.getByTestId("month-picker-year");
      const startYear = Number((await yearLabel.textContent())?.trim());
      const urlBefore = page.url();

      // Three consecutive in-place forward steps — the popover stays open, the
      // year advances each time, and NOTHING navigates. The former ±1 window edge
      // (startYear + 1) is now crossed in place, not via a full-page reload.
      for (let i = 1; i <= 3; i++) {
        await picker.getByRole("button", { name: "Следующий год" }).click();
        await expect(picker).toHaveJSProperty("open", true);
        await expect(yearLabel).toHaveText(String(startYear + i));
        expect(page.url()).toBe(urlBefore);
      }

      // …and three in-place steps back land on the start year again.
      for (let i = 2; i >= 0; i--) {
        await picker.getByRole("button", { name: "Предыдущий год" }).click();
        await expect(picker).toHaveJSProperty("open", true);
        await expect(yearLabel).toHaveText(String(startYear + i));
        expect(page.url()).toBe(urlBefore);
      }
      await expect(yearLabel).toHaveText(String(startYear));
    });

    test(`owner verdict #6: the feed body clears the navy head — no day-heading overlap (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto("/webinars", { waitUntil: "domcontentloaded" });
      await untilHydrated(page);
      await applyTheme(page, theme);

      const head = page.locator('[data-feed-block="head"]');
      const feed = page.getByTestId("events-feed");
      await expect(feed).toBeVisible();
      const headBox = await head.boundingBox();
      const feedBox = await feed.boundingBox();
      expect(headBox).not.toBeNull();
      expect(feedBox).not.toBeNull();

      // The day feed (its first day-group heading) starts at or below the head
      // band's bottom edge; it never rides up onto the navy.
      expect(feedBox!.y).toBeGreaterThanOrEqual(
        headBox!.y + headBox!.height - 0.5,
      );
    });

    test(`owner verdict #5: the «← prev month» return link is absent on the current month, present on a future month, and navigates back (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize(DESKTOP);

      // Current month — the back link is withheld (never motivate going back).
      await page.goto("/webinars?view=month", {
        waitUntil: "domcontentloaded",
      });
      await untilHydrated(page);
      await applyTheme(page, theme);
      await expect(page.getByTestId("month-grid-desktop")).toBeVisible();
      await expect(page.getByTestId("prev-month-link")).toHaveCount(0);
      await expect(page.getByTestId("next-month-link")).toBeVisible();

      // A future month — the «← <current month>» return link renders on the left,
      // alongside the always-on next-month link, and points back to the prior month.
      const now = mskNowYm();
      const next = shiftYm(now, 1);
      const nextParam = `${next.year}-${String(next.month).padStart(2, "0")}`;
      const backParam = `${now.year}-${String(now.month).padStart(2, "0")}`;
      await page.goto(`/webinars?view=month&month=${nextParam}`, {
        waitUntil: "domcontentloaded",
      });
      await untilHydrated(page);
      await applyTheme(page, theme);
      const back = page.getByTestId("prev-month-link");
      await expect(back).toBeVisible();
      await expect(back).toHaveText(`← ${ruMonthTitle(now)}`);
      await expect(back).toHaveAttribute(
        "href",
        `/webinars?view=month&month=${backParam}`,
      );

      await back.click();
      await page.waitForURL(`**/webinars?view=month&month=${backParam}`);
      await expect(page.getByTestId("month-grid-desktop")).toBeVisible();
    });
  }
});
