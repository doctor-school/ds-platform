import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * 018 EARS-7 (#1502) — «Зачем это мне» on the specialty feed, backend-free: the
 * envelope comes from the events tier's stand-in
 * (`e2e/support/doctor-events-api.mjs`), which carries the same editorial
 * copy the api serves; the api side is
 * `apps/api/test/storefront/specialty-feed.e2e-spec.ts`.
 *
 * LD-9: the page names nobody who finances the learning — checked on the whole
 * visible text of the feed page at both breakpoints in both themes. The doctor
 * theme is class-based and read from `localStorage["ds-theme"]` before paint,
 * so the theme is set by init script, not by `colorScheme`.
 */
const FEED = "/feed/travmatologiya-i-ortopediya";

const ITEMS = [
  ["Новая специальность", "Школа ведёт в новый трек — например, ортобиологию."],
  [
    "Международная стажировка",
    "Лучшие участники школ едут на клинические базы.",
  ],
  ["Наставничество у эксперта", "Разбор ваших случаев с автором школы."],
] as const;

/** LD-9 / R:113 — wording that names or implies a financier of the learning. */
const PARTNER_WORDING = /партн[её]р/i;
const PAYER_WORDING = [
  /оплачива/i,
  PARTNER_WORDING,
  /за сч[её]т/i,
  /инвестор/i,
  /спонсор/i,
  /трудоустройств/i,
];

async function openFeed(page: Page, theme: "light" | "dark") {
  await page.addInitScript((value: string) => {
    window.localStorage.setItem("ds-theme", value);
  }, theme);
  await page.goto(FEED);
  await page.getByTestId("specialty-feed-value").waitFor();
  await expect(page.locator("html")).toHaveClass(
    theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/,
  );
}

test("EARS-7: the value block renders its three items and ends on them", async ({
  page,
}) => {
  await openFeed(page, "light");
  const block = page.getByTestId("specialty-feed-value");
  await expect(
    block.getByRole("heading", { level: 2, name: "Зачем это мне" }),
  ).toBeVisible();
  await expect(block).toContainText("Ценность");

  const items = block.getByTestId("specialty-feed-value-item");
  await expect(items).toHaveCount(3);
  for (const [index, [title, body]] of ITEMS.entries()) {
    await expect(
      items.nth(index).getByRole("heading", { level: 3, name: title }),
    ).toBeVisible();
    await expect(items.nth(index)).toContainText(body);
  }

  // The block ends on the item list: no closing strip is built (LD-9).
  const text = (await block.innerText()).trim();
  expect(text.endsWith(ITEMS[2]![1])).toBe(true);
  // #4778: a specialty's courses may lead to no document, so the block
  // promises none.
  expect(text).not.toMatch(/сертификат|документ/i);
});

test("EARS-7: the three items fill the row in equal columns on desktop and stack on a phone", async ({
  page,
}) => {
  const boxes = () =>
    page.getByTestId("specialty-feed-value-items").evaluate((list) => {
      const row = list.getBoundingClientRect();
      return {
        row: row.width,
        items: [...list.children].map((item) => {
          const box = item.getBoundingClientRect();
          return { top: box.top, left: box.left, width: box.width };
        }),
      };
    });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openFeed(page, "light");
  const desktop = await boxes();
  expect(new Set(desktop.items.map((item) => item.top)).size).toBe(1);
  // Equal thirds of the row, give or take its borders and gaps.
  for (const item of desktop.items) {
    expect(Math.abs(item.width - desktop.row / 3)).toBeLessThan(6);
  }

  await page.setViewportSize({ width: 390, height: 900 });
  const phone = await boxes();
  expect(new Set(phone.items.map((item) => item.left)).size).toBe(1);
  expect(new Set(phone.items.map((item) => item.top)).size).toBe(3);
});

test("EARS-7: the value block sits after the events, the schools and the lessons, before the adjacent areas (F-018-1)", async ({
  page,
}) => {
  await openFeed(page, "light");
  const slots = page.locator("[data-feed-block-slot]");
  const kinds = await slots.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-feed-block-slot")),
  );
  expect(kinds).toEqual(["events", "schools", "lessons", "value", "adjacent"]);
});

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`EARS-7: no visible text of the feed page names who finances the learning · ${width} · ${theme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await openFeed(page, theme);
      await expect(page.getByTestId("specialty-feed-value-item")).toHaveCount(
        3,
      );
      // The feature's own text (poster band + every block): no payer wording.
      // A partner course of the schools block carries the 024 partner mark
      // (023 EARS-22; 018 Non-goals) — the mark is the partner's name on its
      // own course, not a statement of who pays, so it is read off first.
      const feed = (
        await page.getByTestId("specialty-feed").innerText()
      ).replace(/партн[её]рский материал · [^\n]*/gi, "");
      for (const banned of PAYER_WORDING) {
        expect(feed, String(banned)).not.toMatch(banned);
      }
      // The whole page, 017's shell included: its footer names partners as an
      // audience («Экспертам и партнёрам»), which is not a financing statement,
      // so the page-wide pass checks every payer stem except that word.
      const page_ = (await page.locator("body").innerText()).replace(
        /партн[её]рский материал · [^\n]*/gi,
        "",
      );
      for (const banned of PAYER_WORDING.filter((w) => w !== PARTNER_WORDING)) {
        expect(page_, String(banned)).not.toMatch(banned);
      }
      expect(page_).not.toMatch(/оплачивают партн[её]ры платформы/i);
    });
  }
}

test("EARS-7: the feed route is axe-clean with the value block", async ({
  page,
}) => {
  await openFeed(page, "light");
  // Scoped to the feed, as the events block's axe check is: the shell's own
  // chrome carries its own axe coverage (`e2e/a11y-axe.e2e.spec.ts`).
  for (const theme of ["light", "dark"] as const) {
    if (theme === "dark") await openFeed(page, "dark");
    const results = await new AxeBuilder({ page })
      .include('[data-testid="specialty-feed"]')
      .analyze();
    expect(
      results.violations.map(
        (v) =>
          `${theme} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`,
      ),
    ).toEqual([]);
  }
});
