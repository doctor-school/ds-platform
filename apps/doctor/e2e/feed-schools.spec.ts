import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from "@playwright/test";

/**
 * 018 EARS-5 (#1500) — «Школы и курсы», the block right after the nearest
 * events (F-018-1 = Б), and its EARS-12 honest states (partial, empty).
 *
 * The events route tier (`playwright.events.config.ts`): the upstream is the
 * stand-in `e2e/support/doctor-events-api.mjs`, which answers the read's
 * contract shape (every open school, the first followed by
 * `FEED_SCHOOL_COURSES_LIMIT` of its courses, then every school in
 * preparation — LD-3). Its fixture specialty is the canvas composition — one
 * open school, its course, a school in preparation; «Неврология» reaches only a
 * school in preparation, and «Кардиология» none. `POST /__e2e/specialty-feed
 * { schoolsFailing, schoolsDelayMs, schoolsCase }` fails or slows the block's
 * read, or swaps the fixture specialty's answer for the school led by its
 * partner course (`"partner"`) or a realistic volume (`"volume"`: three open
 * schools of seven courses each and two schools in preparation), or its course
 * turned into one without a document (`"no-document"`). The read
 * itself is proven against Postgres in
 * `apps/api/test/storefront/feed-schools.e2e-spec.ts`.
 *
 * With `FEED_EVIDENCE_DIR` set, the four parity renders (the volume case) are
 * captured there.
 */
const API = `http://127.0.0.1:${process.env.DOCTOR_EVENTS_FAKE_API_PORT ?? 3214}`;
const FEED = "/feed/travmatologiya-i-ortopediya";
const PARTIAL = "/feed/nevrologiya";
const EMPTY = "/feed/kardiologiya";
const EVIDENCE = process.env.FEED_EVIDENCE_DIR;

async function control(
  request: APIRequestContext,
  data: {
    schoolsFailing?: boolean;
    schoolsDelayMs?: number;
    schoolsCase?: "partner" | "volume" | "no-document";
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
  await page.getByTestId("specialty-feed-schools").waitFor();
  await expect(page.locator("html")).toHaveClass(
    theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/,
  );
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

test("018 EARS-5: the schools block stands right after the nearest events, under its canvas eyebrow and heading", async ({
  page,
}) => {
  await openFeed(page, FEED);
  const kinds = await page
    .locator("[data-feed-block-slot]")
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("data-feed-block-slot")),
    );
  expect(kinds).toEqual(["events", "schools", "lessons", "value", "adjacent"]);
  const block = page.getByTestId("specialty-feed-schools");
  await expect(block).toContainText("Путь в новую специальность");
  await expect(
    block.getByRole("heading", { level: 2, name: "Школы и курсы" }),
  ).toBeVisible();
});

test("018 EARS-5: a course is counted in lessons («N уроков»), never as a series, and every open card is one link", async ({
  page,
  request,
}) => {
  await openFeed(page, FEED);
  const block = page.getByTestId("specialty-feed-schools");
  const links = block.locator('a[data-feed-card="content"]');
  await expect(links).toHaveCount(2);
  expect(
    await links.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("href")),
    ),
  ).toEqual(["/schools/ortobiologiya", "/courses/ortobiologiya-osnovy"]);
  await expect(links.nth(0)).toContainText("Открыть школу →");
  await expect(links.nth(1)).toContainText("9");
  await expect(links.nth(1)).toContainText("уроков");
  await expect(links.nth(1)).toContainText("Курс");
  await expect(links.nth(1)).toContainText("Школа ортобиологии");
  await expect(links.nth(1)).toContainText("Сертификат и НМО");
  expect(await block.innerText()).not.toMatch(/сери[яийею]|сериал/i);

  await control(request, { schoolsCase: "partner" });
  await openFeed(page, FEED);
  await expect(links.nth(1)).toContainText("3");
  await expect(links.nth(1)).toContainText("урока");
  expect(await block.innerText()).not.toMatch(/сери[яийею]|сериал/i);
});

for (const width of [1280, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`023 EARS-5, EARS-13: a course without a document names no certificate on its card and on its course page · ${width} · ${theme}`, async ({
      page,
      request,
    }) => {
      const PROMISE = /сертификат|НМО|документ/i;
      const card = page.locator('a[href="/courses/ortobiologiya-osnovy"]');
      const shoot = async (name: string) => {
        if (EVIDENCE)
          await page.screenshot({
            path: `${EVIDENCE}/${name}-${width}-${theme}.png`,
          });
      };
      await page.setViewportSize({ width, height: 900 });

      // The same course with a document promises it on both screens.
      await openFeed(page, FEED, theme);
      await expect(
        card.getByText("36 академических часов · Сертификат и НМО", {
          exact: true,
        }),
      ).toBeVisible();
      await card.scrollIntoViewIfNeeded();
      await shoot("feed-card-with-document");
      await page.goto("/courses/ortobiologiya-osnovy");
      await expect(
        page.getByRole("heading", { level: 1, name: /^Ортобиология/ }),
      ).toBeVisible();
      await expect(page.locator("main")).toContainText(
        "Сертификат выдаётся за весь курс",
      );
      await expect(page.locator("#node-document")).toBeVisible();
      await shoot("course-page-with-document");

      await control(request, { schoolsCase: "no-document" });
      await openFeed(page, FEED, theme);
      await expect(
        card.getByText("36 академических часов", { exact: true }),
      ).toBeVisible();
      expect(await card.innerText()).not.toMatch(PROMISE);
      await card.scrollIntoViewIfNeeded();
      await shoot("feed-card");
      await card.click();
      await expect(
        page.getByRole("heading", { level: 1, name: /^Ортобиология/ }),
      ).toBeVisible();
      await expect(
        page.getByText(
          "Следующий урок открывается, когда пройден предыдущий. Курс засчитывается, когда пройдены все уроки.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(page.locator("#node-document")).toHaveCount(0);
      expect(await page.locator("main").innerText()).not.toMatch(PROMISE);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
      await shoot("course-page");
    });
  }
}

test("018 EARS-5: a partner course carries the 024 partner mark, and only that course", async ({
  page,
  request,
}) => {
  await openFeed(page, FEED);
  await expect(
    page
      .getByTestId("specialty-feed-schools")
      .getByText("Партнёрский материал"),
  ).toHaveCount(0);
  await control(request, { schoolsCase: "partner" });
  await openFeed(page, FEED);
  const block = page.getByTestId("specialty-feed-schools");
  await expect(block.getByText("Партнёрский материал · Ортомед")).toHaveCount(
    1,
  );
  await expect(
    block
      .locator('a[href="/courses/prp-v-ortopedii"]')
      .getByText("Партнёрский материал · Ортомед"),
  ).toBeVisible();
});

test("018 EARS-5: the first school is the canvas featured card — from 1280 a 200px metric column and a 24px title — and the courses keep the normal size", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openFeed(page, FEED);
  const links = page
    .getByTestId("specialty-feed-schools")
    .locator('a[data-feed-card="content"]');
  const geometry = (index: number) =>
    links.nth(index).evaluate((el) => ({
      column: (el.firstElementChild as HTMLElement).getBoundingClientRect()
        .width,
      title: getComputedStyle(
        el.querySelector("[data-feed-card-title]") as HTMLElement,
      ).fontSize,
    }));
  expect(await geometry(0)).toEqual({ column: 200, title: "24px" });
  expect(await geometry(1)).toEqual({ column: 144, title: "20px" });

  // Phone (canvas `m`): the featured card is the normal size.
  await page.setViewportSize({ width: 390, height: 900 });
  const phone = await Promise.all([geometry(0), geometry(1)]);
  expect(phone[0].title).toBe(phone[1].title);
});

test("018 EARS-5: at a realistic volume every open school and every school in preparation has its card, in read order — only the first school followed by its course", async ({
  page,
  request,
}) => {
  await control(request, { schoolsCase: "volume" });
  await page.setViewportSize({ width: 1280, height: 900 });
  await openFeed(page, FEED);
  const block = page.getByTestId("specialty-feed-schools");
  const items = block.getByTestId("specialty-feed-schools-item");
  await expect(items).toHaveCount(6);
  expect(
    await block
      .locator("a")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href"))),
  ).toEqual([
    "/schools/ortobiologiya",
    "/courses/ortobiologiya-kurs-1",
    "/schools/sportivnaya-travma",
    "/schools/endoprotezirovanie",
  ]);
  // Both schools in preparation stay visible, as «скоро» cards with no link.
  await expect(items.nth(4)).toContainText("Школа артроскопии");
  await expect(items.nth(5)).toContainText("Школа детской ортопедии");
  for (const index of [4, 5]) {
    await expect(items.nth(index)).toContainText("Скоро");
    await expect(items.nth(index).locator("a")).toHaveCount(0);
  }
});

test("018 EARS-5: a school in preparation beside the open ones is a «скоро» card that leads nowhere", async ({
  page,
}) => {
  await openFeed(page, FEED);
  const items = page.getByTestId("specialty-feed-schools-item");
  await expect(items).toHaveCount(3);
  const soon = items.nth(2);
  await expect(soon).toContainText("Школа артроскопии");
  await expect(soon).toContainText("готовится");
  await expect(soon).toContainText("Скоро");
  await expect(soon).toContainText("Первый курс — весной 2027");
  await expect(soon.locator("a")).toHaveCount(0);
});

test("018 EARS-12: a specialty with only a school in preparation keeps the block — «Готовится» and the school", async ({
  page,
}) => {
  await openFeed(page, PARTIAL);
  const block = page.getByTestId("specialty-feed-schools");
  await expect(
    block.getByRole("heading", { level: 2, name: "Школы и курсы" }),
  ).toBeVisible();
  const preparing = block.getByTestId("specialty-feed-schools-preparing");
  await expect(preparing).toContainText("Готовится");
  await expect(preparing).toContainText(
    "Школы по вашей специальности готовятся",
  );
  await expect(preparing).toContainText("Школа нейрореабилитации");
  await expect(preparing).toContainText("Откроется осенью 2027");
  await expect(block.locator("a")).toHaveCount(0);
});

test("018 EARS-12: a specialty no school reaches keeps the block and says so in the canvas dashed frame, with the way to the adjacent areas and the general platform events", async ({
  page,
}) => {
  await openFeed(page, EMPTY);
  const empty = page.getByTestId("specialty-feed-schools-empty");
  await expect(empty).toContainText("По вашей специальности пока нет школ");
  await expect(empty).toHaveCSS("border-top-style", "dashed");
  await expect(empty).toHaveCSS("text-align", "center");
  await expect(
    empty.getByRole("link", { name: "Общие события платформы →" }),
  ).toHaveAttribute("href", "/events?specialty=all");
  await empty.getByRole("link", { name: "Смежные области ↓" }).click();
  await expect(page).toHaveURL(/#specialty-feed-adjacent-heading$/);
  await expect(
    page.getByRole("heading", { level: 2, name: "Смежные области" }),
  ).toBeInViewport();
});

test("018 EARS-5: while the read is in flight the block shows its skeleton, then its cards", async ({
  page,
  request,
}) => {
  await control(request, { schoolsDelayMs: 2500 });
  await page.goto(FEED, { waitUntil: "commit" });
  const loading = page.getByTestId("specialty-feed-schools-loading");
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute("aria-busy", "true");
  await expect(
    page.getByRole("heading", { level: 2, name: "Школы и курсы" }),
  ).toBeVisible();
  await expect(page.getByTestId("specialty-feed-schools-item")).toHaveCount(3, {
    timeout: 15_000,
  });
  await expect(loading).toHaveCount(0);
});

test("018 EARS-5: a failed read is the block's own error, and «Повторить» re-runs only this block", async ({
  page,
  request,
}) => {
  await control(request, { schoolsFailing: true });
  await openFeed(page, FEED);
  const block = page.getByTestId("specialty-feed-schools");
  await expect(block.getByTestId("specialty-feed-schools-error")).toContainText(
    "Не удалось загрузить школы и курсы",
  );
  // The siblings render as usual.
  await expect(page.getByTestId("specialty-feed-events")).toBeVisible();
  await expect(page.getByTestId("specialty-feed-value")).toBeVisible();
  await expect(page.getByTestId("specialty-feed-adjacent")).toBeVisible();

  await control(request, {});
  const documents: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "GET" && req.resourceType() === "document")
      documents.push(req.url());
  });
  await block.getByRole("button", { name: "Повторить" }).click();
  await expect(block.getByTestId("specialty-feed-schools-item")).toHaveCount(3);
  expect(documents).toEqual([]);
});

test("018 EARS-5: a signed-in doctor's started and finished courses show their own state", async ({
  page,
  context,
  baseURL,
  request,
}) => {
  await signIn(context, baseURL!);
  await openFeed(page, FEED);
  const block = page.getByTestId("specialty-feed-schools");
  await expect(
    block.locator('a[href="/courses/ortobiologiya-osnovy"]'),
  ).toContainText("Продолжить — урок 4 →");
  await control(request, { schoolsCase: "partner" });
  await openFeed(page, FEED);
  await expect(
    block.locator('a[href="/courses/prp-v-ortopedii"]'),
  ).toContainText("✓ Завершено");
});

for (const path of [FEED, PARTIAL, EMPTY]) {
  test(`018 EARS-5: no «проект», series, partner news, Academy podcast, price, cart, subscription or payment anywhere on the page · ${path}`, async ({
    page,
  }) => {
    await openFeed(page, path);
    // EARS-5 bans these from «any doctor-facing string or block of this
    // feature», so the scan reads the page's `<main>`; the shell footer around
    // it is 017's chrome (its Academy crossing, EARS-14), not this feature's.
    const feed = await page.locator("main").innerText();
    for (const banned of [
      /проект/i,
      /сери[яийею]|сериал/i,
      /новост/i,
      /подкаст/i,
    ]) {
      expect(feed, String(banned)).not.toMatch(banned);
    }
    // No price, cart, subscription or payment affordance anywhere on the
    // surface, the shell included.
    const body = await page.locator("body").innerText();
    for (const banned of [
      /₽|рубл|(?<![а-яё])руб\./i,
      /цена|стоимост/i,
      /корзин/i,
      /подписк/i,
      /оплат/i,
      /купить|покупк/i,
    ]) {
      expect(body, String(banned)).not.toMatch(banned);
    }
    // No Academy project card or Academy material card in the feed.
    await expect(
      page
        .getByTestId("specialty-feed")
        .locator(
          "[data-project-card-skeleton], [data-feed-card]:not([data-feed-card='content'])",
        ),
    ).toHaveCount(0);
  });
}

test("018 EARS-5: the feed is axe-clean with the schools block in each of its states", async ({
  page,
}) => {
  for (const path of [FEED, PARTIAL, EMPTY]) {
    for (const theme of ["light", "dark"] as const) {
      await openFeed(page, path, theme);
      const results = await new AxeBuilder({ page })
        .include('[data-testid="specialty-feed-schools"]')
        .analyze();
      expect(
        results.violations.map(
          (v) =>
            `${path} ${theme} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`,
        ),
      ).toEqual([]);
    }
  }
});

for (const width of [1280, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`018 EARS-5: the block renders without overflow at a realistic volume · ${width} · ${theme}`, async ({
      page,
      request,
    }) => {
      await control(request, { schoolsCase: "volume" });
      await page.setViewportSize({ width, height: 900 });
      await openFeed(page, FEED, theme);
      const block = page.getByTestId("specialty-feed-schools");
      await expect(
        block.getByTestId("specialty-feed-schools-item"),
      ).toHaveCount(6);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      if (EVIDENCE) {
        await block.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: `${EVIDENCE}/ev1500-feed-schools-${width}-${theme}.png`,
          fullPage: true,
        });
      }
    });
  }
}
