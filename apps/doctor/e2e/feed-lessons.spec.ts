import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from "@playwright/test";

/**
 * 018 EARS-6 (#1501) — «Уроки», the block after the schools and courses: the
 * lesson of the day, its guest gate (EARS-11) and its honest states (EARS-12).
 *
 * The events route tier (`playwright.events.config.ts`): the upstream is the
 * stand-in `e2e/support/doctor-events-api.mjs`, which answers the read's
 * contract shape — a lesson for its fixture specialty, `gate` for a guest, and
 * none for «Кардиология». `POST /__e2e/specialty-feed { lessonsFailing,
 * lessonsDelayMs, lessonsCase }` fails or slows the block's read, or sets the
 * signed-in doctor's state of the lesson. The read itself is proven against
 * Postgres in `apps/api/test/storefront/feed-lessons.e2e-spec.ts`.
 *
 * With `FEED_EVIDENCE_DIR` set, the parity renders are captured there.
 */
const API = `http://127.0.0.1:${process.env.DOCTOR_EVENTS_FAKE_API_PORT ?? 3214}`;
const FEED = "/feed/travmatologiya-i-ortopediya";
const EMPTY = "/feed/kardiologiya";
const STEP =
  "/courses/ortobiologiya-osnovy/steps/00000000-0000-4000-8000-000000000101";
const EVIDENCE = process.env.FEED_EVIDENCE_DIR;

async function control(
  request: APIRequestContext,
  data: {
    lessonsFailing?: boolean;
    lessonsDelayMs?: number;
    lessonsCase?: "started" | "done";
  },
) {
  await request.post(`${API}/__e2e/specialty-feed`, { data });
}

async function openFeed(
  page: Page,
  path: string,
  theme: "light" | "dark" = "light",
) {
  await page.addInitScript((value: string) => {
    window.localStorage.setItem("ds-theme", value);
  }, theme);
  await page.goto(path);
  await expect(page.locator("html")).toHaveClass(
    theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/,
  );
  const block = page.getByTestId("specialty-feed-lessons");
  await expect(
    block.getByRole("heading", { level: 2, name: "Уроки" }),
  ).toBeVisible();
  return block;
}

async function signIn(context: BrowserContext, baseURL: string) {
  await context.addCookies([
    {
      name: "__Host-ds_session",
      value: "e2e-doctor",
      domain: new URL(baseURL).hostname,
      path: "/",
      secure: true,
      httpOnly: true,
    },
  ]);
}

test.afterEach(async ({ request }) => {
  await control(request, {});
});

test("018 EARS-6: the lessons block stands after the schools and before «Зачем это мне», under its canvas eyebrow and heading", async ({
  page,
}) => {
  const block = await openFeed(page, FEED);
  expect(
    await page
      .locator("[data-feed-block-slot]")
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("data-feed-block-slot")),
      ),
  ).toEqual(["events", "schools", "lessons", "value", "adjacent"]);
  await expect(block).toContainText("Учитесь в своём темпе");
});

test("018 EARS-6: a signed-in doctor sees the lesson of the day through the doctor content card, and the card is the one link to the lesson's first step", async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL!);
  const block = await openFeed(page, FEED);
  const card = block.locator('a[data-feed-card="content"]');
  await expect(card).toHaveCount(1);
  await expect(block.locator("a")).toHaveCount(1);
  for (const part of [
    "Урок дня",
    "Школа ортобиологии",
    "Клинический случай: разрыв ПКС у бегуньи",
    "Курс «Ортобиология: от биологии тканей до протоколов»",
    "14 мин",
    "урок дня · 23 августа",
    "Смотреть урок →",
  ])
    await expect(card).toContainText(part);
  await expect(card).toHaveAttribute("href", STEP);
  await card.click();
  await expect(page).toHaveURL(new RegExp(`${STEP}$`));
});

test("018 EARS-6: a started lesson continues; a done one is marked and its call promises no repeat", async ({
  page,
  context,
  baseURL,
  request,
}) => {
  await signIn(context, baseURL!);
  await control(request, { lessonsCase: "started" });
  const block = await openFeed(page, FEED);
  const card = block.locator('a[data-feed-card="content"]');
  await expect(card).toContainText("Продолжить →");
  await expect(card).toHaveAttribute("href", STEP);

  await control(request, { lessonsCase: "done" });
  await openFeed(page, FEED);
  await expect(card).toContainText("✓ Завершено");
  await expect(card).toContainText("Открыть урок →");
  await expect(card).not.toContainText(/повтор|заново|снова/i);
  await expect(card).toHaveAttribute("href", STEP);
});

test("018 EARS-6, EARS-11: a guest's card shows the lesson's public metadata and «нужна регистрация», and leads to registration with this feed as the return target", async ({
  page,
}) => {
  const block = await openFeed(page, FEED);
  const card = block.locator('a[data-feed-card="content"]');
  await expect(card).toContainText("Клинический случай: разрыв ПКС у бегуньи");
  await expect(card).toContainText("Смотреть — нужна регистрация →");
  await expect(card).not.toContainText("Смотреть урок →");
  await expect(card).toHaveAttribute(
    "href",
    `/register?returnTo=${encodeURIComponent(FEED)}`,
  );
  const entry = page.waitForRequest(
    (req) => new URL(req.url()).pathname === "/register",
  );
  await card.click();
  expect(new URL((await entry).url()).searchParams.get("returnTo")).toBe(FEED);
  await expect(page).not.toHaveURL(new RegExp(`${FEED}$`));
});

test("018 EARS-6: a specialty with no lesson to start keeps the block and says so in the canvas dashed frame", async ({
  page,
}) => {
  const block = await openFeed(page, EMPTY);
  const empty = block.getByTestId("specialty-feed-lessons-empty");
  await expect(empty).toHaveText("По вашей специальности пока нет уроков");
  await expect(empty).toHaveCSS("border-top-style", "dashed");
  await expect(block.locator("a")).toHaveCount(0);
});

test("018 EARS-6: while the read is in flight the block shows its skeleton, then its card", async ({
  page,
  request,
}) => {
  await control(request, { lessonsDelayMs: 2500 });
  await page.goto(FEED, { waitUntil: "commit" });
  const loading = page.getByTestId("specialty-feed-lessons-loading");
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute("aria-busy", "true");
  await expect(page.getByTestId("specialty-feed-lessons-item")).toBeVisible({
    timeout: 15_000,
  });
  await expect(loading).toHaveCount(0);
});

test("018 EARS-6: a failed read is the block's own error, and «Повторить» re-runs only this block", async ({
  page,
  request,
}) => {
  await control(request, { lessonsFailing: true });
  const block = await openFeed(page, FEED);
  await expect(block.getByTestId("specialty-feed-lessons-error")).toContainText(
    "Не удалось загрузить уроки",
  );
  // The siblings render as usual.
  for (const kind of ["events", "schools", "value", "adjacent"])
    await expect(page.getByTestId(`specialty-feed-${kind}`)).toBeVisible();

  // A repeat that fails again stays the block's error.
  const retry = block.getByRole("button", { name: "Повторить" });
  await retry.click();
  await expect(retry).toBeEnabled();
  await expect(block.getByTestId("specialty-feed-lessons-error")).toBeVisible();

  await control(request, {});
  const documents: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "GET" && req.resourceType() === "document")
      documents.push(req.url());
  });
  await retry.click();
  await expect(block.getByTestId("specialty-feed-lessons-item")).toBeVisible();
  expect(documents).toEqual([]);
});

for (const path of [FEED, EMPTY]) {
  test(`018 EARS-6: no all-lessons link and no mention of the mobile application anywhere on the page · ${path}`, async ({
    page,
  }) => {
    const block = await openFeed(page, path);
    await expect(block.getByText(/все\s+(\d+\s+)?урок/i)).toHaveCount(0);
    // No points or money wording in the block either (no read exposes an award).
    expect(await block.innerText()).not.toMatch(
      /pul|очк|бесплатн|₽|цена|стоимост|оплат/i,
    );
    expect(await page.locator("body").innerText()).not.toMatch(
      /приложени|на телефоне|QR|App ?Store|Google Play|RuStore/i,
    );
    await expect(
      page.locator(
        'a[href*="apps.apple.com"], a[href*="play.google.com"], a[href*="rustore.ru"]',
      ),
    ).toHaveCount(0);
  });
}

for (const width of [1280, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`018 EARS-6: the block renders in every state without overflow and axe-clean · ${width} · ${theme}`, async ({
      page,
      context,
      baseURL,
      request,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const check = async (state: string, path: string) => {
        const block = await openFeed(page, path, theme);
        await expect(
          block.locator(
            '[data-testid="specialty-feed-lessons-item"], [data-testid="specialty-feed-lessons-empty"], [data-testid="specialty-feed-lessons-error"]',
          ),
        ).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          ),
        ).toBeLessThanOrEqual(0);
        const results = await new AxeBuilder({ page })
          .include('[data-testid="specialty-feed-lessons"]')
          .analyze();
        expect(
          results.violations.map(
            (v) =>
              `${state} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`,
          ),
        ).toEqual([]);
        if (EVIDENCE)
          await page.screenshot({
            path: `${EVIDENCE}/head-feed-lessons-${state}-${width}-${theme}.png`,
            fullPage: true,
          });
      };
      await check("gate", FEED);
      await check("empty", EMPTY);
      await control(request, { lessonsFailing: true });
      await check("error", FEED);
      await signIn(context, baseURL!);
      await control(request, {});
      await check("normal", FEED);
      await control(request, { lessonsCase: "started" });
      await check("started", FEED);
      await control(request, { lessonsCase: "done" });
      await check("done", FEED);
    });
  }
}
