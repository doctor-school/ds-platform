import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { provisionConfirmedAccount, signInPageThroughHost } from "@ds/e2e/host-sign-in";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { expect, test, type Browser, type BrowserContext, type JSHandle, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 024 EARS-2, EARS-10, EARS-16, EARS-22 (#4013) — cards, a clinical case and a
 * companion podcast on the REAL doctor host → NestJS → Postgres → object
 * storage path, in the golden course of those steps.
 *  - accept (lesson 1): a fresh doctor starts the companion on the cards, walks
 *    cards → case → video with the same sound running, finds the stored answers
 *    after «Назад» and after a reload, hears the podcast to its end on its own
 *    step, and the path shows the three steps done;
 *  - reject (lesson 2, the volume): a lost card report and a lost case answer
 *    say so and go through on the retry; an expired audio address is renewed
 *    unseen, one that cannot be renewed is an error with a way out;
 *  - reject (two tabs): the account is switched in another tab while the sound
 *    plays; the old tab's report is refused, it stops, says why and reads
 *    nothing by itself, and the new doctor has no card viewed and 0 %.
 * Desktop 1280 px and phone 390 px with no horizontal scroll, axe clean, no
 * CSP or console error.
 *
 * Canvas: `design-source/doctor-lesson.dc.html` — the companion bar, «шаг ·
 * микрообучение», «шаг · клинический случай», «шаг · подкаст».
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, MAILPIT_URL, IDP_ISSUER, E2E_LEARNING_CONTENT_COURSE_SLUG
 * (`golden-course-content-steps`).
 *   E2E_SHOT_DIR=<dir> [E2E_THEME=dark] pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts learning-content-steps
 */

requireLiveStandEnv(["E2E_DOCTOR_URL", "MAILPIT_URL", "IDP_ISSUER", "E2E_LEARNING_CONTENT_COURSE_SLUG"]);

// The sound goes to no device: Chromium pauses a media element by itself while
// the host's audio output is changing, and the doctor did not ask for that.
test.use({ actionTimeout: 20_000, launchOptions: { args: ["--disable-audio-output"] } });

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
const AUDIO = /\/golden\/learning\/podcast-\d+\.mp3/;

async function state(page: Page, name: string) {
  for (const [size, tag] of [[PHONE, "390"], [DESKTOP, "1280"]] as const) {
    await page.setViewportSize(size);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Contrast is read on settled colours, not mid-transition.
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

const play = (page: Page) => page.getByRole("button", { name: "Слушать подкаст" });
const pause = (page: Page) => page.getByRole("button", { name: "Поставить подкаст на паузу" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const strip = (page: Page, no: number) =>
  page.getByRole("list", { name: "Шаги урока" }).getByRole("link", { name: new RegExp(`^Шаг ${no}\\. `) });

const audioOf = (page: Page) => page.evaluateHandle(() => document.querySelector("audio")!);
const clockOf = (audio: JSHandle<HTMLAudioElement>) => audio.evaluate((a) => a.currentTime);

/** The one audio element of the page is `audio`, and its clock moves on. */
async function playsOn(page: Page, audio: JSHandle<HTMLAudioElement>, after: number) {
  expect(await page.locator("audio").count()).toBe(1);
  expect(await audio.evaluate((a) => a === document.querySelector("audio"))).toBe(true);
  await expect.poll(() => audio.evaluate((a) => a.paused)).toBe(false);
  await expect.poll(() => clockOf(audio)).toBeGreaterThan(after);
  return clockOf(audio);
}

const factStored = (page: Page, kind: string) =>
  page.waitForResponse(
    (r) => FACTS.test(r.url()) && r.ok() && (r.request().postDataJSON() as { kind: string }).kind === kind,
  );

test.describe("024 — cards, a clinical case and a companion podcast", () => {
  test("024 EARS-16, EARS-10: a doctor views every card, ends the case and hears the podcast to its end while walking the lesson, and the three steps are done on the path", async ({ browser }) => {
    test.setTimeout(420_000);
    const { context, page, errors } = await open(browser, "walk");
    await page.getByRole("link", { name: "Начать курс" }).click();

    // Cards: the first one, nothing before it, its illustration loaded.
    await expect(page.getByText("Карточка 1 из 5", { exact: true })).toBeVisible();
    await expect(button(page, "Предыдущая карточка")).toBeDisabled();
    const picture = page.getByRole("img", { name: "Врач накладывает манжету тонометра на плечо пациента" });
    await expect.poll(() => picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    await state(page, "cards");

    // The companion starts: a seekable file, its clock running.
    await expect(page.getByRole("region", { name: "Подкаст к уроку" })).toBeVisible();
    const file = page.waitForResponse((r) => AUDIO.test(r.url()) && r.status() < 400);
    await play(page).click();
    const url = (await file).url();
    const part = await page.request.get(url, { headers: { range: "bytes=100-199" } });
    expect(part.status()).toBe(206);
    expect((await part.body()).byteLength).toBe(100);
    const audio = await audioOf(page);
    let clock = await playsOn(page, audio, 0.5);
    expect(await audio.evaluate((a) => Math.round(a.duration))).toBe(60);
    await state(page, "companion-playing");

    for (let n = 2; n <= 5; n++) {
      const stored = factStored(page, "card-viewed");
      await button(page, "Следующая карточка").click();
      await stored;
      await expect(page.getByText(`Карточка ${n} из 5`, { exact: true })).toBeVisible();
      await expect(page.getByRole("group", { name: new RegExp(`^Карточка ${n} из 5`) })).toBeFocused();
    }
    await expect(button(page, "Следующая карточка")).toBeDisabled();

    // «Дальше» and the strip change the step, not the sound.
    await page.getByRole("link", { name: "Дальше" }).click();
    await expect(page.getByText("Экран 1 из 4", { exact: true })).toBeVisible();
    clock = await playsOn(page, audio, clock);
    await strip(page, 1).click();
    await expect(page.getByText(/^Карточка \d из 5$/)).toBeVisible();
    clock = await playsOn(page, audio, clock);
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
    clock = await playsOn(page, audio, clock);

    // The browser's «Назад» to the case shows the answer, not the older read.
    await strip(page, 3).click();
    await expect(button(page, "Смотреть видео")).toBeVisible();
    await page.goBack();
    await expect(page.getByText("Экран 2 из 4", { exact: true })).toBeVisible();
    await button(page, "Предыдущий экран").click();
    await expect(first).toHaveAttribute("aria-pressed", "true");

    // A reload in the middle: the case and the podcast go on from where they were.
    if (clock < 11) clock = await playsOn(page, audio, 11);
    await expect.poll(() => page.getByRole("img", { name: /^Прослушано/ }).getAttribute("aria-label")).not.toMatch(/^Прослушано 0/);
    await page.reload();
    await expect(page.getByText("Экран 2 из 4", { exact: true })).toBeVisible();
    await expect(page.getByText(/^00:[1-5]\d \/ 01:00$/)).toBeVisible();
    await play(page).click();
    const again = await audioOf(page);
    clock = await playsOn(page, again, 10);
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

    // A starting video takes the sound; the pause keeps the share and the place.
    await page.getByRole("link", { name: "Дальше" }).click();
    if (await play(page).isVisible()) await play(page).click();
    await expect(pause(page)).toBeVisible();
    await button(page, "Смотреть видео").click();
    await expect(play(page)).toBeVisible();
    expect(await again.evaluate((a) => a.paused)).toBe(true);
    const held = await clockOf(again);
    await state(page, "companion-paused");
    expect(await clockOf(again)).toBe(held);

    // The podcast's own step is the same playback, and no bar over it.
    await strip(page, 4).click();
    const seek = page.getByRole("slider", { name: "Место в подкасте" });
    await expect(seek).toHaveValue(String(Math.floor(held)));
    await expect(page.getByRole("region", { name: "Подкаст к уроку" })).toHaveCount(0);
    await play(page).click();
    await playsOn(page, again, held);
    await state(page, "podcast");
    await seek.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(seek).toBeFocused();
    await expect(page.getByText("Прослушано 100 %", { exact: true })).toBeVisible({ timeout: 90_000 });

    // Leaving the lesson ends the sound, the next lesson's companion silent;
    // the three steps are done on the path.
    if (await play(page).isVisible()) await play(page).click();
    await expect.poll(() => again.evaluate((a) => a.paused)).toBe(false);
    await page.getByRole("link", { name: "Дальше" }).click();
    await expect(page.getByText("Карточка 1 из 30", { exact: true })).toBeVisible();
    await expect(play(page)).toBeVisible();
    expect(await again.evaluate((a) => a.paused && !a.isConnected)).toBe(true);
    await page.getByRole("link", { name: "Путь курса" }).click();
    await page.getByRole("button", { name: /^Урок 1, шаг 1\. / }).click();
    await expect(page.getByRole("button", { name: /^Урок 1, шаг 4\. .*Пройден/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Урок 1, шаг 1\. .*Пройден/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Урок 1, шаг 2\. .*Пройден/ })).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });

  test("024 EARS-16, EARS-22: a lost card report and a lost case answer are said and go through on the retry; an expired audio address is renewed unseen, a dead one is an error with a way out; thirty cards and long titles fit", async ({ browser }) => {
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
    // The thirtieth card, with the long title on the way.
    for (let n = 3; n <= 30; n++) await button(page, "Следующая карточка").click();
    await expect(page.getByText("Карточка 30 из 30", { exact: true })).toBeVisible();
    await expect(button(page, "Следующая карточка")).toBeDisabled();
    await state(page, "long-titles");

    // The address expired: read again and played on, nothing said.
    let refused = 0;
    await context.route(AUDIO, (route) => {
      if (refused > 0) return route.continue();
      refused += 1;
      return route.fulfill({ status: 403, body: "" });
    });
    const renewed = page.waitForResponse((r) => /\/v1\/me\/learning\/steps\/[^/]+$/.test(r.url()) && r.ok());
    await play(page).click();
    await renewed;
    const audio = await audioOf(page);
    await playsOn(page, audio, 0.2);
    expect(refused).toBe(1);
    const failure = page.getByText("Подкаст не загрузился. Место, где вы остановились, не потеряно.", { exact: true });
    await expect(failure).toHaveCount(0);
    await context.unroute(AUDIO);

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

    // The address cannot be renewed: the error, then the way out once it can.
    await page.reload();
    await context.route(AUDIO, (route) => route.fulfill({ status: 403, body: "" }));
    await play(page).click();
    await expect(failure).toBeVisible();
    await expect(play(page)).toBeVisible();
    await state(page, "podcast-failed");
    await context.unroute(AUDIO);
    await button(page, "Попробовать ещё раз").click();
    await expect(failure).toHaveCount(0);
    await expect(pause(page)).toBeFocused();
    await playsOn(page, await audioOf(page), 0.2);

    // The browser itself logs the requests this test broke; nothing else is logged.
    expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
    await context.close();
  });

  test("024 EARS-10, EARS-16: after the account is switched in another tab with the sound running the old tab stops, says why and reads nothing by itself, and the new doctor has no card viewed and 0 % of the podcast", async ({ browser }) => {
    test.setTimeout(300_000);
    const { context, page, errors } = await open(browser, "first");
    const second = await account(browser, "second");
    await page.getByRole("link", { name: "Начать курс" }).click();
    const share = page.getByRole("img", { name: /^Прослушано/ });
    const stored = factStored(page, "position");
    await play(page).click();
    const audio = await audioOf(page);
    await playsOn(page, audio, 0.5);
    await stored;
    await expect(share).not.toHaveAttribute("aria-label", /^Прослушано 0\s%$/);

    // The sound plays through the switch: the next report meets the new
    // person's session (409) or, between the two sessions, none (401).
    const own: string[] = [];
    let stopped = false;
    page.on("response", (r) => {
      if (FACTS.test(r.url()) && !r.ok()) stopped = true;
    });
    page.on("request", (r) => {
      if (stopped && /\/v1\/(me\/)?learning\//.test(r.url())) own.push(`${r.method()} ${r.url()}`);
    });
    const refused = page.waitForResponse((r) => FACTS.test(r.url()) && !r.ok(), { timeout: 120_000 });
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
        refusal.status() === 409
          ? "В этом браузере вошли под другим профилем. Обновите страницу, чтобы продолжить."
          : "Сеанс завершён. Обновите страницу, чтобы войти и продолжить.",
    });
    await expect(said).toBeVisible();
    await expect(button(page, "Обновить страницу")).toHaveCount(1);
    await expect.poll(() => audio.evaluate((a) => a.paused && !a.isConnected)).toBe(true);
    await expect(share).toHaveAttribute("aria-label", /^Прослушано 0\s%$/);
    await expect(play(page)).toBeDisabled();
    // A card turned on the stopped screen is nobody's.
    await button(page, "Следующая карточка").click();
    await expect(page.getByText("Карточка 2 из 5", { exact: true })).toBeVisible();

    // The server's word, before the old tab is reloaded: the new doctor has nothing.
    const stepId = new URL(page.url()).pathname.split("/").at(-1)!;
    const theirs = await other.evaluate(async (id) => {
      const res = await fetch(`/v1/me/learning/steps/${id}`);
      return { status: res.status, read: (await res.json()) as unknown };
    }, stepId);
    expect(theirs.status).toBe(200);
    const read = theirs.read as {
      body: { cards: { viewed: boolean }[] };
      companion: { positionSec: number; listenedPercent: number };
    };
    expect(read.body.cards.map((c) => c.viewed)).toEqual([false, false, false, false, false]);
    expect(read.companion).toMatchObject({ positionSec: 0, listenedPercent: 0 });
    expect(own).toEqual([]);

    // The old tab goes on as the new doctor's only with the reload.
    await button(page, "Обновить страницу").click();
    await expect(said).toHaveCount(0);
    await expect(share).toHaveAttribute("aria-label", /^Прослушано 0\s%$/);
    await expect(page.getByText("00:00 / 01:00", { exact: true })).toBeVisible();
    expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
    await context.close();
  });
});
