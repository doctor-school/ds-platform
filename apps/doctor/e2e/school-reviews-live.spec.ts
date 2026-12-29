import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { ADMIN_ORIGIN, signInAsAdmin } from "@ds/e2e/admin-events";
import {
  provisionConfirmedAccount,
  signInPageThroughHost,
} from "@ds/e2e/host-sign-in";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 023 EARS-18, EARS-19, EARS-20 (#4021) — «A graduate leaves a review → it is
 * absent → staff publish it → it is on the school page» on the REAL doctor host
 * → NestJS → Postgres → admin path. A fresh doctor with a specialty opens a
 * volume school:
 *  - without a done course there is the list and no form;
 *  - after the school's one-download course the form is open at once; an empty
 *    send is refused at both fields, a send whose answer is lost keeps the text;
 *  - the sent review is «На проверке» for its author and absent for a guest.
 * Staff find it in the queue without the doctor and publish it: a guest reads it
 * first in the list, with the specialty and without the name or the address.
 * The doctor changes it: it leaves the page, staff refuse it, and the doctor
 * reads «Не опубликован». Sent and published once more, it is taken down — so
 * the slot's published list ends as it began.
 * Desktop 1280 px and phone 390 px with no horizontal scroll, axe clean.
 *
 * The city is the profile's settlement, which no product screen sets yet: it is
 * held by `apps/api/test/learning/learning-reviews.e2e-spec.ts`.
 *
 * Canvas: `design-source/doctor-school.dc.html`, «Отзывы выпускников».
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, E2E_ADMIN_URL, MAILPIT_URL, IDP_ISSUER,
 * E2E_LEARNING_VOLUME_SCHOOL_SLUGS (its first school) and the stage agent admin
 * (E2E_STAGE_ADMIN_EMAIL, DS_STAGE_AGENT_ADMIN_PASSWORD,
 * DS_STAGE_AGENT_ADMIN_TOTP_SECRET) — the slot's `live/doctor/learning` leg
 * hands all of them; D24 of the key-journey register.
 *   E2E_SHOT_DIR=<dir> pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts school-reviews
 */

requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "E2E_ADMIN_URL",
  "MAILPIT_URL",
  "IDP_ISSUER",
  "E2E_LEARNING_VOLUME_SCHOOL_SLUGS",
  "E2E_STAGE_ADMIN_EMAIL",
  "DS_STAGE_AGENT_ADMIN_PASSWORD",
  "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
]);

// The slot reports are published: keep the staff sign-in and MFA out of them.
test.use({ trace: "off", screenshot: "off", video: "off" });

const DOCTOR_URL = (process.env.E2E_DOCTOR_URL ?? "").replace(/\/$/, "");
const SLUG = (process.env.E2E_LEARNING_VOLUME_SCHOOL_SLUGS ?? "").split(",")[0]!;
const SCHOOL_URL = `${DOCTOR_URL}/schools/${SLUG}`;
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
const SPECIALTY = "Кардиология";

/** The section at both widths: no horizontal scroll, axe clean, a capture each. */
async function state(page: Page, name: string, section: string) {
  for (const [size, tag] of [[PHONE, "390"], [DESKTOP, "1280"]] as const) {
    await page.setViewportSize(size);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    // Contrast is read on settled colours, past the primitives' transitions.
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => undefined)),
      ),
    );
    const { violations } = await new AxeBuilder({ page })
      .options({ rules: MAIN_LANDMARK_RULES })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .exclude('[data-testid="shell-topbar"]')
      .exclude('[data-testid="footer-giant"]')
      .analyze();
    expect(
      violations.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
      ),
    ).toEqual([]);
    if (SHOT_DIR) {
      mkdirSync(SHOT_DIR, { recursive: true });
      await page.locator(section).screenshot({
        path: join(SHOT_DIR, `${name}-${tag}${DARK ? "-dark" : ""}.png`),
      });
    }
  }
}
const REVIEWS = 'section[aria-labelledby="school-reviews"]';

/** The doctor's specialty and the one-download course, through the doctor's own endpoints. */
async function chooseSpecialty(page: Page) {
  const status = await page.evaluate(async (name) => {
    const found = await fetch(
      `/v1/public/specialties/search?q=${encodeURIComponent(name)}`,
    );
    const { entries } = (await found.json()) as {
      entries: { id: string; name: string }[];
    };
    const res = await fetch("/v1/me/specialty", {
      method: "PUT",
      credentials: "include",
      headers: {
        "content-type": "application/json",
        "idempotency-key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        specialty: entries.find((e) => e.name === name)!.id,
      }),
    });
    return res.status;
  }, SPECIALTY);
  expect(status).toBe(200);
}

async function finishOneDownloadCourse(page: Page) {
  const state = await page.evaluate(async (slug) => {
    const read = async (url: string) =>
      (await fetch(url, { credentials: "include", cache: "no-store" })).json();
    const school = () => read(`/v1/learning/schools/${slug}`);
    const course = (await school()).courses[5];
    const path = await read(`/v1/learning/courses/${course.slug}/path`);
    const step = path.modules[0].lessons[0].steps[0];
    await fetch("/v1/me/learning/facts", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        eventId: `e2e-${crypto.randomUUID()}`,
        stepId: step.id,
        kind: "opened",
        data: {},
        source: "web",
      }),
    });
    return (await school()).courses[5].state;
  }, SLUG);
  expect(state).toBe("done");
}

test.describe("023 — the graduate reviews of a school", () => {
  test("023 EARS-18, EARS-19, EARS-20: a graduate's review is absent until staff publish it, then stands on the school page with the specialty and without the name; a changed one leaves the page and is refused", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const doctor = {
      email: `e2e-4021-${RUN}@ds.test`,
      password: `Doc-${Date.now()}-aA1!`,
    };
    const text = `Стал увереннее отбирать пациентов и объяснять им, чего ждать. ${RUN}`;
    await provisionConfirmedAccount(browser, "doctor", DOCTOR_URL, doctor);
    const context = await browser.newContext({ locale: "ru-RU", viewport: DESKTOP });
    const guests = await browser.newContext({ locale: "ru-RU", viewport: DESKTOP });
    if (DARK)
      for (const c of [context, guests]) await c.addInitScript(DARK_INIT);
    const page = await context.newPage();
    const guest = await guests.newPage();
    await signInPageThroughHost(page, DOCTOR_URL, doctor);
    await page.goto(SCHOOL_URL);
    await chooseSpecialty(page);

    const section = page.locator(REVIEWS);
    const field = section.getByLabel("Что курс дал вам в практике");
    const send = section.getByRole("button", { name: "Отправить отзыв" });
    const star = (n: number) =>
      section.getByRole("button", { name: `Оценка ${n} из 5` });
    const published = guest.locator(REVIEWS).getByTestId("school-review");

    // EARS-18 — a doctor without a done course reads the reviews and has no form.
    await expect(section.getByTestId("school-review").first()).toBeVisible();
    await expect(field).toHaveCount(0);

    // The graduate: the form is open at once, over the reviews.
    await finishOneDownloadCourse(page);
    await page.reload();
    await expect(field).toBeVisible();
    await expect(send).toBeEnabled();
    await state(page, "form", REVIEWS);

    // Reject: an empty send.
    await send.click();
    await expect(
      section.getByText("Поставьте оценку — от одной до пяти звёзд."),
    ).toBeVisible();
    await expect(
      section.getByText("Напишите отзыв — хватит одного предложения."),
    ).toBeVisible();
    await expect(star(1)).toBeFocused();
    await state(page, "form-errors", REVIEWS);

    // Reject: a send whose answer is lost keeps the text; the retry stores it once.
    await star(5).click();
    await field.fill(text);
    const endpoint = /\/v1\/me\/learning\/courses\/[^/]+\/review$/;
    await context.route(endpoint, async (route) => {
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    });
    await send.click();
    await expect(
      section.getByText("Отзыв не отправился. Текст сохранён — попробуйте ещё раз."),
    ).toBeVisible();
    await expect(field).toHaveValue(text);
    await state(page, "form-failed", REVIEWS);
    await context.unroute(endpoint);
    await send.click();
    await expect(section.getByText("На проверке", { exact: true })).toBeVisible();
    await state(page, "own-pending", REVIEWS);

    // EARS-19 — absent for everyone until staff decide.
    await guest.goto(SCHOOL_URL);
    await expect(published.first()).toBeVisible();
    await expect(guest.locator(REVIEWS)).not.toContainText(RUN);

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
    /** The review in the queue: the longest waiting stand first, so it is on the last page. */
    const inQueue = async (marker: string) => {
      await admin.goto("/learning");
      await admin.getByTestId("learning-reviews-link").click();
      const queue = admin.getByTestId("review-moderation");
      const item = queue
        .getByTestId("review-moderation-item")
        .filter({ hasText: marker });
      const next = queue.getByRole("button", { name: "Вперёд" });
      await expect(queue.getByTestId("review-moderation-item").first()).toBeVisible();
      while ((await item.count()) === 0) {
        await expect(next).toBeEnabled();
        const answered = admin.waitForResponse(/\/v1\/admin\/learning\/reviews\?/);
        await next.click();
        await answered;
        await expect(
          queue.getByRole("button", { name: "Опубликовать" }).first(),
        ).toBeEnabled();
      }
      await expect(item).toHaveCount(1);
      return { queue, item };
    };
    const first = await inQueue(text);
    await expect(first.item).toContainText(`Подпись на странице: ${SPECIALTY}`);
    await expect(first.queue).not.toContainText(doctor.email);
    await first.item.getByRole("button", { name: "Опубликовать" }).click();
    await expect(first.queue.getByRole("status")).toHaveText(/Отзыв опубликован\./);

    // EARS-20 — the latest review of the page, for a guest, without the doctor.
    await guest.reload();
    await expect(published.first()).toContainText(text);
    await expect(published.first()).toContainText(SPECIALTY);
    await expect(guest.locator(REVIEWS)).not.toContainText(doctor.email);
    await page.reload();
    await expect(section.getByText("Опубликован", { exact: true })).toBeVisible();
    await state(page, "own-published", REVIEWS);

    // EARS-18 — a changed review leaves the page until it is checked again.
    await section.getByRole("button", { name: "Изменить отзыв" }).click();
    await expect(
      section.getByText(
        "После отправки отзыв снова пройдёт проверку, до неё он не виден на странице.",
      ),
    ).toBeVisible();
    const changed = `Поправил отзыв. ${RUN}`;
    await field.fill(changed);
    await star(3).click();
    await send.click();
    await expect(section.getByText("На проверке", { exact: true })).toBeVisible();
    await guest.reload();
    await expect(published.first()).toBeVisible();
    await expect(guest.locator(REVIEWS)).not.toContainText(RUN);

    const second = await inQueue(changed);
    await second.item.getByRole("button", { name: "Не публиковать" }).click();
    await expect(second.queue.getByRole("status")).toHaveText(/Отзыв не опубликован\./);
    await page.reload();
    await expect(section.getByText("Не опубликован", { exact: true })).toBeVisible();
    await state(page, "own-rejected", REVIEWS);
    await guest.reload();
    await expect(guest.locator(REVIEWS)).not.toContainText(RUN);

    // EARS-19 — a published review can be taken down: published once more, then removed.
    const last = `Отправил ещё раз. ${RUN}`;
    await section.getByRole("button", { name: "Изменить отзыв" }).click();
    await field.fill(last);
    await send.click();
    await expect(section.getByText("На проверке", { exact: true })).toBeVisible();
    const third = await inQueue(last);
    await third.item.getByRole("button", { name: "Опубликовать" }).click();
    await expect(third.queue.getByRole("status")).toHaveText(/Отзыв опубликован\./);
    await guest.reload();
    await expect(published.first()).toContainText(last);
    await third.queue.getByLabel("Состояние").selectOption("published");
    await third.item.getByRole("button", { name: "Снять с публикации" }).click();
    await expect(third.queue.getByRole("status")).toHaveText(/Отзыв снят с публикации\./);
    await expect(third.item).toHaveCount(0);
    await guest.reload();
    await expect(published.first()).toBeVisible();
    await expect(guest.locator(REVIEWS)).not.toContainText(RUN);
    await page.reload();
    await expect(section.getByText("Не опубликован", { exact: true })).toBeVisible();

    await staff.close();
    await guests.close();
    await context.close();
  });
});
