import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { ADMIN_ORIGIN, signInAsAdmin } from "@ds/e2e/admin-events";
import { provisionConfirmedAccount, signInPageThroughHost } from "@ds/e2e/host-sign-in";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 024 EARS-16, EARS-23, EARS-28 (#4013) — «A partner's material is labelled and
 * its feedback reaches the staff» on the REAL doctor host → NestJS → Postgres →
 * admin path. Lesson 2 of the 12-module golden course holds a partner's
 * download. A fresh doctor passes lesson 1 and:
 *  - finds «Партнёрский материал · <partner>» on that download only;
 *  - opens the feedback form in place, reads who reads the feedback, cancels it;
 *  - reject: a blank text and one over 2000 characters cannot be sent, a send
 *    whose answer is lost keeps the text and says so;
 *  - accept: the retry stores nothing twice and the thanks replaces the form;
 *  - reject: past ten feedbacks a day the form says to come back tomorrow and
 *    keeps the text.
 * Then a staff member finds it once in the lesson's feedback on its admin
 * screen, under the step's title and without the doctor.
 * Desktop 1280 px and phone 390 px with no horizontal scroll, axe clean.
 *
 * Canvas: `design-source/doctor-lesson.dc.html`, «отзыв о материале».
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, E2E_ADMIN_URL, MAILPIT_URL, IDP_ISSUER,
 * E2E_LEARNING_PARTNER_COURSE_SLUG and the stage agent admin
 * (E2E_STAGE_ADMIN_EMAIL, DS_STAGE_AGENT_ADMIN_PASSWORD,
 * DS_STAGE_AGENT_ADMIN_TOTP_SECRET) — the slot's `live/doctor/learning` leg
 * hands all of them (`staffAdmin`, `tools/staging/live-tiers.mjs`); D17 of the
 * key-journey register.
 *   E2E_SHOT_DIR=<dir> pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts learning-partner-feedback
 */

requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "E2E_ADMIN_URL",
  "MAILPIT_URL",
  "IDP_ISSUER",
  "E2E_LEARNING_PARTNER_COURSE_SLUG",
  "E2E_STAGE_ADMIN_EMAIL",
  "DS_STAGE_AGENT_ADMIN_PASSWORD",
  "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
]);

// The slot reports are published: keep the staff sign-in and MFA out of them.
test.use({ trace: "off", screenshot: "off", video: "off" });

const DOCTOR_URL = (process.env.E2E_DOCTOR_URL ?? "").replace(/\/$/, "");
const SLUG = process.env.E2E_LEARNING_PARTNER_COURSE_SLUG ?? "";
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const DARK = process.env.E2E_THEME === "dark";
const DARK_INIT = () => {
  try {
    localStorage.setItem("ds-theme", "dark");
  } catch {
    /* storage blocked: the class below still applies */
  }
  document.documentElement.classList.add("dark");
};
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function shoot(page: Page, name: string) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOT_DIR, `${name}${DARK ? "-dark" : ""}.png`), fullPage: true });
}

async function axeClean(page: Page) {
  // Contrast is read on settled colours: a hydrated action leaving its disabled
  // state, or a footer action swapped in place by the re-read, runs the
  // primitives' 150 ms colour transition, and a mid-transition sample is no
  // colour the reader is left with. The pulse of an event on air (#4839) never
  // ends: only finite animations are waited out.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page })
    .options({ rules: MAIN_LANDMARK_RULES })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    // The provider frame is the provider's document, not ours.
    .exclude('[data-testid="recording-player-youtube"]')
    // #2189 / #2180 — the shared shell's topbar contrast and the footer's
    // aria-hidden giant wordmark, the same leaf exclusions as a11y-axe.e2e.spec.ts.
    .exclude('[data-testid="shell-topbar"]')
    .exclude('[data-testid="footer-giant"]')
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** One state at both widths: no horizontal scroll, axe clean. */
async function state(page: Page, name: string) {
  for (const [size, tag] of [[PHONE, "390"], [DESKTOP, "1280"]] as const) {
    await page.setViewportSize(size);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axeClean(page);
    await shoot(page, `${name}-${tag}`);
  }
}

/**
 * A YouTube embed stand-in on the provider origin: ready, then — only when the
 * embed asked to start playing (`autoplay=1`, EARS-16) — the clock at 2× real
 * time. Without it the stand-in sits cued at 0, as the real player waits for a
 * second tap on its own play button.
 */
const YOUTUBE_FIXTURE = `<!doctype html><html><body style="margin:0;background:#000"><script>
  const post = (m) => parent.postMessage(JSON.stringify(m), "*");
  post({ event: "onReady" });
  const autoplay = new URLSearchParams(location.search).get("autoplay") === "1";
  const t0 = Date.now();
  setInterval(() => {
    if (!autoplay) return post({ event: "infoDelivery", info: { playerState: 5, currentTime: 0 } });
    const currentTime = Math.min(60, ((Date.now() - t0) / 1000) * 2);
    post({ event: "infoDelivery", info: { playerState: 1, currentTime } });
  }, 500);
</script></body></html>`;

test.describe("024 — the feedback on a partner's material", () => {
  test("024 EARS-16, EARS-23, EARS-28: a partner's download is marked; the doctor's feedback on it is refused blank or too long, survives a lost answer, is stored once, stops at the daily limit, and the staff read it on the lesson's admin screen without the doctor", async ({ browser }) => {
    test.setTimeout(360_000);
    const doctor = { email: `e2e-4013-${RUN}@ds.test`, password: `Doc-${Date.now()}-aA1!` };
    await provisionConfirmedAccount(browser, "doctor", DOCTOR_URL, doctor);
    const context = await browser.newContext({ locale: "ru-RU", viewport: DESKTOP });
    if (DARK) await context.addInitScript(DARK_INIT);
    await context.route("https://www.youtube.com/embed/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: YOUTUBE_FIXTURE }),
    );
    const page = await context.newPage();
    await signInPageThroughHost(page, DOCTOR_URL, doctor);
    const mark = page.getByText(/^Партнёрский материал/);
    const link = page.getByRole("button", { name: "Оставить отзыв о материале" });
    const watch = async () => {
      const button = page.getByRole("button", { name: "Смотреть видео" });
      await expect(button).toBeEnabled();
      await expect(mark).toHaveCount(0);
      await expect(link).toHaveCount(0);
      await button.click();
      await expect(page.getByText("Просмотрено 100 %", { exact: true })).toBeVisible({ timeout: 90_000 });
      await page.getByRole("link", { name: "Дальше" }).click();
    };

    // Lesson 1: the video, then the exit test.
    await page.goto(`${DOCTOR_URL}/courses/${SLUG}`);
    await page.getByRole("link", { name: "Начать курс" }).click();
    await watch();
    await expect(page.getByRole("button", { name: "Начать тест" })).toBeEnabled();
    await expect(mark).toHaveCount(0);
    await page.getByRole("button", { name: "Начать тест" }).click();
    for (let i = 0; i < 2; i++) {
      await page.getByRole("radiogroup").getByText("Верно", { exact: true }).click();
      await page.getByRole("button", { name: "Ответить" }).click();
    }
    await expect(page.getByText(/Тест сдан: 100\s%/)).toBeVisible();

    // Lesson 2: the video, then the partner's download.
    await page.goto(`${DOCTOR_URL}/courses/${SLUG}`);
    await page.getByRole("button", { name: /Урок 2, шаг 1\. .*Вы здесь/ }).click();
    await page.getByTestId("node-summary").getByRole("link", { name: /^(Начать|Продолжить)$/ }).click();
    await watch();
    await expect(page.getByRole("link", { name: "Скачать" })).toBeVisible();
    await expect(mark).toHaveText(/^Партнёрский материал · \S.*$/);
    await expect(link).toBeEnabled();
    await state(page, "step-partner");

    // EARS-23 — the form opens in place by keyboard and says who reads the feedback.
    const field = page.getByRole("textbox", { name: "Ваш отзыв о материале" });
    const send = page.getByRole("button", { name: "Отправить отзыв" });
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    await expect(link).toHaveCount(0);
    await expect(
      page.getByText(
        "Отзыв читают сотрудники Doctor.School. Партнёр получает только обезличенную сводку — без вашего имени и текста.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(send).toBeDisabled();
    await state(page, "feedback-form");
    await field.fill("Черновик");
    await page.getByRole("button", { name: "Отмена" }).click();
    await expect(field).toHaveCount(0);
    await expect(link).toBeFocused();
    await link.click();
    await expect(field).toHaveValue("");

    // Reject: blank, over the limit, and a send that is stored but whose answer is lost.
    await field.fill("   ");
    await expect(send).toBeDisabled();
    await field.fill("я".repeat(2001));
    await expect(page.getByText("Отзыв длиннее 2000 символов. Сократите его на 1.", { exact: true })).toBeVisible();
    await expect(send).toBeDisabled();
    await state(page, "feedback-too-long");
    const text = `Схема нагрузки по неделям пригодилась. Не хватило критериев для возврата к бегу. ${RUN}`;
    await field.fill(`  ${text}  `);
    await expect(send).toBeEnabled();
    const endpoint = /\/v1\/me\/learning\/steps\/[^/]+\/feedback$/;
    let lost = 0;
    await context.route(endpoint, async (route) => {
      lost = (await route.fetch()).status();
      await route.abort();
    });
    await send.click();
    await expect(page.getByText("Отзыв не отправился. Текст сохранён — попробуйте ещё раз.", { exact: true })).toBeVisible();
    expect(lost).toBe(201);
    await expect(field).toHaveValue(`  ${text}  `);
    await expect(field).toBeFocused();
    await state(page, "feedback-error");

    // Accept: the retry answers the stored feedback and the thanks replaces the form.
    await context.unroute(endpoint);
    const stored = page.waitForResponse((r) => r.request().method() === "POST" && endpoint.test(r.url()));
    await send.click();
    const reply = await stored;
    expect(reply.status()).toBe(201);
    const thanks = page.getByRole("status").filter({ hasText: "Спасибо, отзыв отправлен. Его прочитают сотрудники Doctor.School." });
    await expect(thanks).toBeFocused();
    await expect(field).toHaveCount(0);
    await expect(link).toHaveCount(0);
    await state(page, "feedback-sent");

    const { stepId } = (await reply.json()) as { stepId: string };
    const { lessonId, step } = await page.evaluate(async (id) => {
      const res = await fetch(`/v1/me/learning/steps/${id}`, { credentials: "include" });
      return (await res.json()) as { lessonId: string; step: { title: string } };
    }, stepId);

    // Reject: nine more make the ten of a day; the eleventh is refused and kept in the form.
    const more = Array.from({ length: 9 }, (_, i) => `Ещё отзыв ${i + 1}. ${RUN}`);
    const statuses = await page.evaluate(
      async ({ id, texts }) => {
        const out: number[] = [];
        for (const body of texts) {
          const res = await fetch(`/v1/me/learning/steps/${id}/feedback`, {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
            body: JSON.stringify({ text: body }),
          });
          out.push(res.status);
        }
        return out;
      },
      { id: stepId, texts: more },
    );
    // Nine, not eight: the retried send took one place, not two.
    expect(statuses).toEqual(more.map(() => 201));
    await page.reload();
    await link.click();
    const eleventh = `Одиннадцатый отзыв. ${RUN}`;
    await field.fill(eleventh);
    const refused = page.waitForResponse((r) => r.request().method() === "POST" && endpoint.test(r.url()));
    await send.click();
    expect((await refused).status()).toBe(429);
    await expect(
      page.getByText("Вы уже отправили много отзывов об этом материале. Попробуйте завтра.", { exact: true }),
    ).toBeVisible();
    await expect(field).toHaveValue(eleventh);
    await expect(field).toBeFocused();
    await state(page, "feedback-limit");
    await context.close();

    // EARS-28 — the staff find it once in the lesson's feedback, newest first, without the doctor.
    const staff = await browser.newContext({
      baseURL: ADMIN_ORIGIN,
      viewport: DESKTOP,
      httpCredentials: standHttpCredentials(),
    });
    const admin = await staff.newPage();
    await signInAsAdmin(admin, {
      email: process.env.E2E_STAGE_ADMIN_EMAIL ?? "",
      password: process.env.DS_STAGE_AGENT_ADMIN_PASSWORD ?? "",
      totpSecret: process.env.DS_STAGE_AGENT_ADMIN_TOTP_SECRET ?? "",
    });
    await admin.goto(`/learning/lessons/${lessonId}`);
    const feedback = admin.getByTestId("lesson-feedback");
    const items = feedback.getByTestId("lesson-feedback-item");
    await expect(items.first().getByTestId("lesson-feedback-text")).toHaveText(more.at(-1)!);
    const item = items.filter({ hasText: text });
    await expect(item).toHaveCount(1);
    await expect(item).toContainText(step.title);
    await expect(feedback).not.toContainText(eleventh);
    await expect(feedback).not.toContainText(doctor.email);
    await staff.close();
  });
});
