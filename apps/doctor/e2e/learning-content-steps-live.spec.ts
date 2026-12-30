import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { provisionConfirmedAccount, signInPageThroughHost } from "@ds/e2e/host-sign-in";
import { expectPhoneKeyboardReach } from "@ds/e2e/keyboard-walk";
import { settleClientTurn, waitForClientReady } from "@ds/e2e/page-ready";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 024 EARS-2, EARS-10, EARS-16, EARS-22 (#4013) — cards and a clinical case on
 * the REAL doctor host → NestJS → Postgres → object storage path, in the golden
 * course of those steps.
 *  - accept (lesson 1): a fresh doctor walks cards → case → video, finds the
 *    stored answers after «Назад» and after a reload, and the path shows the
 *    cards and the case done;
 *  - reject (lesson 2, the volume): a lost card report and a lost case answer
 *    say so and go through on the retry; an expired illustration address is
 *    renewed unseen;
 *  - reject (three tabs): the account is switched in another tab while a video
 *    plays and a card is open; each old tab's next report is refused, the tab
 *    says why, reports and reads nothing more, and the new doctor has no card
 *    viewed and 0 % of the video.
 * Desktop 1280 px and phone 390 px with no horizontal scroll, axe clean, no
 * CSP or console error.
 *
 * Canvas: `design-source/doctor-lesson.dc.html` — «шаг · микрообучение»,
 * «шаг · клинический случай».
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, MAILPIT_URL, IDP_ISSUER, E2E_LEARNING_CONTENT_COURSE_SLUG
 * (`golden-course-content-steps`).
 *   E2E_SHOT_DIR=<dir> [E2E_THEME=dark] pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts learning-content-steps
 */

requireLiveStandEnv(["E2E_DOCTOR_URL", "MAILPIT_URL", "IDP_ISSUER", "E2E_LEARNING_CONTENT_COURSE_SLUG"]);

test.use({ actionTimeout: 20_000 });

const DOCTOR_URL = (process.env.E2E_DOCTOR_URL ?? "").replace(/\/$/, "");
const SLUG = process.env.E2E_LEARNING_CONTENT_COURSE_SLUG ?? "";
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const DARK = process.env.E2E_THEME === "dark";
const DARK_INIT = () => {
  try {
    localStorage.setItem("ds-theme", "dark");
  } catch {
    /* storage blocked: the class below still applies */
  }
  // Absent in a document that has not started parsing: the stored theme does it there.
  document.documentElement?.classList.add("dark");
};
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const FACTS = /\/v1\/me\/learning\/facts$/;
const CARD_IMAGE = /\/learning\/cards\/[^/?]+\.webp/;

async function state(page: Page, name: string) {
  for (const [size, tag] of [[PHONE, "390"], [DESKTOP, "1280"]] as const) {
    await page.setViewportSize(size);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Contrast is read on settled colours: hydration enables the step's buttons, and
    // only that starts their fade from the disabled colour. One turn lets the enabling render.
    await waitForClientReady(page);
    await settleClientTurn(page);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    const { violations } = await new AxeBuilder({ page })
      .options({ rules: MAIN_LANDMARK_RULES })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .exclude('[data-testid="recording-player-youtube"]')
      // #2189 / #2180 — the shell's own exclusions, as in a11y-axe.e2e.spec.ts.
      .exclude('[data-testid="shell-topbar"]')
      .exclude('[data-testid="footer-giant"]')
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    if (size === PHONE) await expectPhoneKeyboardReach(page, name);
    if (!SHOT_DIR) continue;
    mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(SHOT_DIR, `steps-${name}-${tag}-${DARK ? "dark" : "light"}.png`), fullPage: true });
  }
}

/** Ready at once; the clock runs only for an embed asked to play (`autoplay=1`). */
const YOUTUBE_FIXTURE = `<!doctype html><html><body style="margin:0;background:#000"><script>
  const post = (m) => parent.postMessage(JSON.stringify(m), "*");
  post({ event: "onReady" });
  const t0 = Date.now();
  if (new URLSearchParams(location.search).get("autoplay") === "1")
    setInterval(() => post({ event: "infoDelivery", info: { playerState: 1, currentTime: Math.min(60, (Date.now() - t0) / 1000) } }), 500);
</script></body></html>`;

interface Drive {
  context: BrowserContext;
  page: Page;
  /** Console errors, page errors and CSP refusals since the course opened. */
  errors: string[];
}

/** A fresh doctor's account. */
async function account(browser: Browser, who: string) {
  const doctor = { email: `e2e-4013-${who}-${RUN}@ds.test`, password: `Doc-${Date.now()}-aA1!` };
  await provisionConfirmedAccount(browser, "doctor", DOCTOR_URL, doctor);
  return doctor;
}

/** A fresh doctor signed in, on the course path. */
async function open(browser: Browser, who: string): Promise<Drive> {
  const doctor = await account(browser, who);
  const context = await browser.newContext({
    locale: "ru-RU",
    viewport: DESKTOP,
    httpCredentials: standHttpCredentials(),
  });
  if (DARK) await context.addInitScript(DARK_INIT);
  await context.route("https://www.youtube.com/embed/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: YOUTUBE_FIXTURE }),
  );
  const page = await context.newPage();
  await signInPageThroughHost(page, DOCTOR_URL, doctor);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`page: ${e.stack ?? e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()} ${m.location().url}`);
  });
  await page.goto(`${DOCTOR_URL}/courses/${SLUG}`);
  return { context, page, errors };
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const strip = (page: Page, no: number) =>
  page.getByRole("list", { name: "Шаги урока" }).getByRole("link", { name: new RegExp(`^Шаг ${no}\\. `) });

const loads = (picture: Locator) =>
  expect.poll(() => picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

const factStored = (page: Page, kind: string) =>
  page.waitForResponse(
    (r) => FACTS.test(r.url()) && r.ok() && (r.request().postDataJSON() as { kind: string }).kind === kind,
  );

test.describe("024 — cards and a clinical case", () => {
  test("024 EARS-16, EARS-10: a doctor views every card and ends the case while walking the lesson, and both steps are done on the path", async ({ browser }) => {
    test.setTimeout(300_000);
    const { context, page, errors } = await open(browser, "walk");
    await page.getByRole("link", { name: "Начать курс" }).click();

    // Cards: the first one, nothing before it, its illustration loaded.
    await expect(page.getByText("Карточка 1 из 5", { exact: true })).toBeVisible();
    await expect(button(page, "Предыдущая карточка")).toBeDisabled();
    const picture = page.getByRole("img", { name: "Врач накладывает манжету тонометра на плечо пациента" });
    await loads(picture);
    await state(page, "cards");

    for (let n = 2; n <= 5; n++) {
      const stored = factStored(page, "card-viewed");
      await button(page, "Следующая карточка").click();
      await stored;
      await expect(page.getByText(`Карточка ${n} из 5`, { exact: true })).toBeVisible();
      await expect(page.getByRole("group", { name: new RegExp(`^Карточка ${n} из 5`) })).toBeFocused();
    }
    await expect(button(page, "Следующая карточка")).toBeDisabled();

    // «Дальше», the strip and the browser's «Назад» change the step.
    await page.getByRole("link", { name: "Дальше" }).click();
    await expect(page.getByText("Экран 1 из 4", { exact: true })).toBeVisible();
    await strip(page, 1).click();
    await expect(page.getByText(/^Карточка \d из 5$/)).toBeVisible();
    await page.goBack();
    await expect(page.getByText("Экран 1 из 4", { exact: true })).toBeVisible();

    // The case: no way on before the answer is stored.
    const next = button(page, "Следующий экран");
    await expect(next).toBeDisabled();
    await state(page, "case-question");
    const first = button(page, "Повторю измерение через одну–две минуты на той же руке");
    let stored = factStored(page, "case-answered");
    await first.click();
    await stored;
    await expect(page.getByText("Ответ сохранён. Разбор ответа — на следующем экране случая.", { exact: true })).toBeVisible();
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await state(page, "case-answered");

    // The browser's «Назад» to the case shows the answer, not the older read.
    await strip(page, 3).click();
    await expect(button(page, "Смотреть видео")).toBeVisible();
    await page.goBack();
    await expect(page.getByText("Экран 2 из 4", { exact: true })).toBeVisible();
    await button(page, "Предыдущий экран").click();
    await expect(first).toHaveAttribute("aria-pressed", "true");

    // A reload in the middle: the case goes on from where it was.
    await page.reload();
    await expect(page.getByText("Экран 2 из 4", { exact: true })).toBeVisible();
    await button(page, "Предыдущий экран").click();
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await next.click();
    await next.click();
    await expect(next).toBeDisabled();
    stored = factStored(page, "case-answered");
    await button(page, "Гипертензия подтверждена: порог для домашних измерений — 135/85").click();
    await stored;
    await next.click();
    stored = factStored(page, "case-end");
    await button(page, "Завершить случай").click();
    await stored;
    await expect(page.getByText("Случай завершён.", { exact: true })).toBeVisible();
    await state(page, "case-ended");

    // The lesson goes on to its video and then to the next lesson; both steps
    // are done on the path.
    await page.getByRole("link", { name: "Дальше" }).click();
    await expect(button(page, "Смотреть видео")).toBeVisible();
    await page.getByRole("link", { name: "Дальше" }).click();
    await expect(page.getByText("Карточка 1 из 30", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Путь курса" }).click();
    await page.getByRole("button", { name: /^Урок 1, шаг 1\. / }).click();
    await expect(page.getByRole("button", { name: /^Урок 1, шаг 1\. .*Пройден/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Урок 1, шаг 2\. .*Пройден/ })).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });

  test("024 EARS-16, EARS-22: a lost card report and a lost case answer are said and go through on the retry; an expired illustration address is renewed unseen; thirty cards and long titles fit", async ({ browser }) => {
    test.setTimeout(300_000);
    const { context, page, errors } = await open(browser, "lost");
    await page.getByRole("button", { name: /^Урок 2, шаг 1\. / }).click();
    await page.getByTestId("node-summary").getByRole("link", { name: /^(Начать|Продолжить)$/ }).click();
    await expect(page.getByText("Карточка 1 из 30", { exact: true })).toBeVisible();

    // A lost report: said once, sent again by hand.
    await context.route(FACTS, (route) => route.abort());
    await button(page, "Следующая карточка").click();
    const lost = page.getByText("Не удалось отметить просмотренные карточки. Проверьте связь и отправьте отметку ещё раз.", { exact: true });
    await expect(lost).toBeVisible();
    await state(page, "cards-lost");
    await context.unroute(FACTS);
    let stored = factStored(page, "card-viewed");
    await button(page, "Отправить ещё раз").click();
    await stored;
    await expect(lost).toHaveCount(0);
    for (let n = 3; n <= 6; n++) await button(page, "Следующая карточка").click();

    // The address of the seventh card's illustration expired: read again, nothing said.
    let refused = 0;
    await context.route(CARD_IMAGE, (route) => {
      if (refused > 0) return route.continue();
      refused += 1;
      return route.fulfill({ status: 403, body: "" });
    });
    const renewed = page.waitForResponse((r) => /\/v1\/me\/learning\/steps\/[^/]+$/.test(r.url()) && r.ok());
    await button(page, "Следующая карточка").click();
    await renewed;
    await loads(page.getByRole("img", { name: "Иллюстрация к карточке «Одышка при нагрузке»" }));
    expect(refused).toBe(1);
    await expect(page.getByRole("button", { name: /^(Отправить ещё раз|Обновить страницу)$/ })).toHaveCount(0);
    await context.unroute(CARD_IMAGE);

    // The thirtieth card, with the long title on the way.
    for (let n = 8; n <= 30; n++) await button(page, "Следующая карточка").click();
    await expect(page.getByText("Карточка 30 из 30", { exact: true })).toBeVisible();
    await expect(button(page, "Следующая карточка")).toBeDisabled();
    await state(page, "long-titles");

    // An answer stored but its reply lost: never «сохранён» before the server said so.
    await strip(page, 2).click();
    await expect(page.getByText("Экран 1 из 20", { exact: true })).toBeVisible();
    let status = 0;
    await context.route(FACTS, async (route) => {
      if ((route.request().postDataJSON() as { kind: string }).kind !== "case-answered") return route.continue();
      status = (await route.fetch()).status();
      await route.abort();
    });
    const options = page.getByRole("group").getByRole("button");
    await options.first().click();
    const answerLost = page.getByText("Ответ не отправился. Проверьте связь и отправьте его ещё раз.", { exact: true });
    await expect(answerLost).toBeVisible();
    expect(status).toBeGreaterThanOrEqual(200);
    expect(status).toBeLessThan(300);
    await expect(page.getByText(/Ответ сохранён/)).toHaveCount(0);
    await expect(button(page, "Следующий экран")).toBeDisabled();
    await state(page, "case-lost");
    await context.unroute(FACTS);
    stored = factStored(page, "case-answered");
    await button(page, "Отправить ещё раз").click();
    await stored;
    await expect(page.getByText(/Ответ сохранён/)).toBeVisible();
    await expect(answerLost).toHaveCount(0);

    // The browser itself logs the requests this test broke; nothing else is logged.
    expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
    await context.close();
  });

  test("024 EARS-10, EARS-16: after the account is switched in another tab the old tabs with a running video and an open card say why, report and read nothing more, and the new doctor has no card viewed and 0 % of the video", async ({ browser }) => {
    test.setTimeout(300_000);
    const { context, page, errors } = await open(browser, "first");
    const second = await account(browser, "second");
    let stored = factStored(page, "card-viewed");
    await page.getByRole("link", { name: "Начать курс" }).click();
    await expect(page.getByText("Карточка 1 из 5", { exact: true })).toBeVisible();
    await stored;

    // A second tab of the same doctor stays on the cards.
    const cards = await context.newPage();
    stored = factStored(cards, "card-viewed");
    await cards.goto(page.url());
    await expect(cards.getByText("Карточка 2 из 5", { exact: true })).toBeVisible();
    await stored;

    await strip(page, 3).click();
    const share = page.getByRole("img", { name: /^Просмотрено/ });
    stored = factStored(page, "position");
    await button(page, "Смотреть видео").click();
    await stored;
    await expect(share).not.toHaveAttribute("aria-label", /^Просмотрено 0\s%$/);

    // The video plays through the switch: the next report meets the new
    // person's session (409) or, between the two sessions, none (401).
    const own: string[] = [];
    for (const tab of [page, cards]) {
      let stopped = false;
      tab.on("response", (r) => {
        if (FACTS.test(r.url()) && !r.ok()) stopped = true;
      });
      tab.on("request", (r) => {
        if (stopped && /\/v1\/(me\/)?learning\//.test(r.url())) own.push(`${r.method()} ${r.url()}`);
      });
    }
    const refusalOf = (tab: Page) =>
      tab.waitForResponse((r) => FACTS.test(r.url()) && !r.ok(), { timeout: 120_000 });
    const changed = "В этом браузере вошли под другим профилем. Обновите страницу, чтобы продолжить.";
    const refused = refusalOf(page);
    const other = await context.newPage();
    await other.goto(`${DOCTOR_URL}/account`);
    await other.getByRole("button", { name: "Выйти из аккаунта" }).click();
    await expect(other).toHaveURL(`${DOCTOR_URL}/`);
    await signInPageThroughHost(other, DOCTOR_URL, second);

    const refusal = await refused;
    expect([401, 409]).toContain(refusal.status());
    if (refusal.status() === 409)
      expect(await refusal.json()).toMatchObject({ errorCode: "LEARNING_READER_CHANGED" });
    const said = page.getByRole("alert").filter({
      hasText:
        refusal.status() === 409 ? changed : "Сеанс завершён. Обновите страницу, чтобы войти и продолжить.",
    });
    await expect(said).toBeVisible();
    await expect(button(page, "Обновить страницу")).toHaveCount(1);
    // The share of the previous person is not the new one's.
    await expect(share).toHaveCount(0);

    // The card tab made no report during the switch: its next one is refused.
    const cardRefused = refusalOf(cards);
    await button(cards, "Следующая карточка").click();
    expect((await cardRefused).status()).toBe(409);
    await expect(cards.getByRole("alert").filter({ hasText: changed })).toBeVisible();
    await expect(button(cards, "Обновить страницу")).toHaveCount(1);
    // A card turned on the stopped screen is nobody's.
    await button(cards, "Следующая карточка").click();
    await expect(cards.getByText("Карточка 4 из 5", { exact: true })).toBeVisible();
    // Longer than the 10 s of playback between two position reports.
    await page.waitForTimeout(12_000);
    expect(own).toEqual([]);

    // The server's word, before the old tabs are reloaded: the new doctor has nothing.
    const readAsSecond = async (tab: Page) => {
      const theirs = await other.evaluate(async (id) => {
        const res = await fetch(`/v1/me/learning/steps/${id}`);
        return { status: res.status, read: (await res.json()) as unknown };
      }, new URL(tab.url()).pathname.split("/").at(-1)!);
      expect(theirs.status).toBe(200);
      return (theirs.read as { body: unknown }).body;
    };
    const cardsRead = (await readAsSecond(cards)) as { cards: { viewed: boolean }[] };
    expect(cardsRead.cards.map((c) => c.viewed)).toEqual([false, false, false, false, false]);
    expect(await readAsSecond(page)).toMatchObject({ positionSec: 0, watchedPercent: 0 });

    // The old tab goes on as the new doctor's only with the reload.
    await button(page, "Обновить страницу").click();
    await expect(said).toHaveCount(0);
    await expect(share).toHaveAttribute("aria-label", /^Просмотрено 0\s%$/);
    await expect(button(page, "Смотреть видео")).toBeVisible();
    expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
    await context.close();
  });
});
