import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import pg from "pg";
import {
  ADMIN_ORIGIN,
  createDraftEvent,
  createPublishedEvent,
  eventSlugFromDetail,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import {
  provisionConfirmedAccount,
  signInPageThroughHost,
} from "@ds/e2e/host-sign-in";

import { DOCTOR_BASE } from "./support/doctor-session";
import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 020 EARS-31 (#4437) — a registration on an event cancelled from `published`
 * stays in «Мои события» → «Предстоящие» while its start is ahead, marked
 * «Отменено» by the shared card (badge in the time plate, struck time, muted
 * card — the owner's Stage-A pick on `account-my-events.dc.html` /
 * `unit-event-card-cancel.js`), with no room affordance, counted in the tab and
 * never listed in «Записи»; its link opens the cancelled page.
 *
 * Self-provisioning on the real stack: a fresh `platform_admin` creates and
 * publishes two doctor events through the admin screens, a fresh doctor
 * registers for both in one tap on the doctor event page, then the admin
 * cancels one through the real `CancelEvent` command (007 EARS-17). The
 * membership and count arithmetic is proven against the database in
 * `apps/api/test/registration/my-events.e2e-spec.ts`; this tier proves the
 * doctor host renders it.
 *
 * Reject contrast: an event cancelled from `draft` stays out of both tabs and
 * both counts even when the doctor holds a registration on it. The sign-up
 * command refuses a draft, so that one registration row is written on the
 * stand database (`DATABASE_URL`, the branch database) exactly as the api e2e
 * seeds it; the draft itself is created and cancelled through the admin.
 *
 * ENV SET — export ALL of these to run this spec (a bare environment stays
 * inert-green, the #1871 gate, `support/live-stand-env.ts`):
 *
 * | variable            | value on the dev stand                          |
 * | ------------------- | ----------------------------------------------- |
 * | `E2E_DOCTOR_URL`    | the running doctor storefront origin            |
 * | `E2E_ADMIN_URL`     | the running admin origin                        |
 * | `MAILPIT_URL`       | the stand's Mailpit (account confirmation)      |
 * | `IDP_ISSUER`        | the stand's IdP (admin bootstrap)               |
 * | `IDP_SERVICE_TOKEN` | the IdP service token (admin bootstrap)         |
 * | `DATABASE_URL`      | the api's branch database (draft registration)  |
 *
 * `E2E_SHOT_DIR` opts into the PR evidence screenshots (light and dark at 1280
 * and 390); unset, the spec still asserts.
 */
requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "E2E_ADMIN_URL",
  "MAILPIT_URL",
  "IDP_ISSUER",
  "IDP_SERVICE_TOKEN",
  "DATABASE_URL",
]);

const DAY_MS = 24 * 60 * 60 * 1000;
const RUN = Date.now().toString(36);

/** Cancel the event through the real `CancelEvent` command, under its If-Match. */
async function cancelEvent(admin: Page, id: string): Promise<void> {
  const status = await admin.evaluate(async (eventId) => {
    const read = await fetch(`/v1/admin/events/${eventId}`, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    const { version } = (await read.json()) as { version: number };
    const csrf =
      document.cookie
        .split("; ")
        .find((pair) => pair.startsWith("__Host-ds_admin_csrf="))
        ?.split("=")[1] ?? "";
    const res = await fetch(`/v1/admin/events/${eventId}/cancel`, {
      method: "POST",
      credentials: "include",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-ds-admin-csrf": decodeURIComponent(csrf),
        "idempotency-key": crypto.randomUUID(),
        "if-match": `W/"${version}"`,
      },
      body: JSON.stringify({ reason: "speaker" }),
    });
    return res.status;
  }, id);
  expect(status, "CancelEvent").toBe(200);
}

/** Write the registration the sign-up command would refuse (a draft event). */
async function seedRegistration(email: string, eventId: string): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO registrations (user_id, event_id)
         SELECT id, $2 FROM users WHERE email = $1`,
      [email, eventId],
    );
  } finally {
    await client.end();
  }
}

async function withAdmin<T>(
  browser: Browser,
  run: (admin: Page) => Promise<T>,
): Promise<T> {
  const context = await browser.newContext({ baseURL: ADMIN_ORIGIN });
  try {
    const admin = await context.newPage();
    await signInAsAdmin(admin);
    return await run(admin);
  } finally {
    await context.close();
  }
}

async function registerOneTap(page: Page, slug: string): Promise<void> {
  await page.goto(new URL(`/events/${slug}`, DOCTOR_BASE).href);
  await page.getByTestId("event-register-one-tap").click();
  await expect(page.getByText("Вы записаны", { exact: true })).toBeVisible();
}

test("020 EARS-31: a cancelled registration stays in «Предстоящие» marked «Отменено», counted, never in «Записи», and opens the cancelled page", async ({
  browser,
  page,
}) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1280, height: 900 });

  const events = await withAdmin(browser, async (admin) => {
    const created: { id: string; slug: string }[] = [];
    for (const [title, startsInMs] of [
      [`Отменяемый эфир ${RUN}`, 6 * DAY_MS],
      [`Предстоящий эфир ${RUN}`, 7 * DAY_MS],
    ] as const) {
      const id = await createPublishedEvent(admin, title, {
        startsInMs,
        audience: "doctors",
      });
      created.push({ id, slug: await eventSlugFromDetail(admin, id) });
    }
    const draftId = await createDraftEvent(
      admin,
      `Отменённый черновик ${RUN}`,
      { startsInMs: 5 * DAY_MS, audience: "doctors" },
    );
    created.push({
      id: draftId,
      slug: await eventSlugFromDetail(admin, draftId),
    });
    return created;
  });
  const [cancelled, upcoming, cancelledDraft] = events as [
    { id: string; slug: string },
    { id: string; slug: string },
    { id: string; slug: string },
  ];

  const nonce = randomUUID();
  const account = {
    email: `e2e-4437-${nonce}@ds.test`,
    password: `Doc-${nonce}-aA1!`,
  };
  await provisionConfirmedAccount(browser, "doctor", DOCTOR_BASE, account);
  await signInPageThroughHost(page, DOCTOR_BASE, account);
  await registerOneTap(page, cancelled.slug);
  await registerOneTap(page, upcoming.slug);
  await seedRegistration(account.email, cancelledDraft.id);

  await withAdmin(browser, async (admin) => {
    await cancelEvent(admin, cancelled.id);
    await cancelEvent(admin, cancelledDraft.id);
  });

  const myEventsUrl = new URL("/account/events", DOCTOR_BASE).href;
  const cardOf = (slug: string) =>
    page.locator("[data-webinar-card]").filter({
      has: page.locator(`a[href="/events/${slug}"]`),
    });

  await test.step("«Предстоящие» lists both in their order, the cancelled one marked", async () => {
    await page.goto(myEventsUrl);
    await expect(
      page.getByRole("heading", { level: 1, name: "Мои события" }),
    ).toBeVisible();
    const tabs = page.getByTestId("event-list-tabs").getByRole("tab");
    await expect(tabs.nth(0)).toHaveText("Предстоящие · 2");
    await expect(tabs.nth(1)).toHaveText("Записи · 0");

    const hrefs = await page
      .locator("[data-webinar-card] h3 a[href]")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
    expect(hrefs).toEqual([
      `/events/${cancelled.slug}`,
      `/events/${upcoming.slug}`,
    ]);

    const card = cardOf(cancelled.slug);
    await expect(card).toHaveAttribute("data-cancelled", "");
    const badge = card.locator("[data-time-plate] [data-cancelled-badge]");
    await expect(badge).toHaveText("Отменено");
    await expect(badge).toBeVisible();
    // The badge sits inside the card, never over its top edge (the clipped
    // sticker the owner flagged on the canvas).
    const [cardBox, badgeBox] = await Promise.all([
      card.boundingBox(),
      badge.boundingBox(),
    ]);
    expect(badgeBox!.y).toBeGreaterThanOrEqual(cardBox!.y);
    const timeDecoration = await card
      .locator("[data-time-plate] .tabular-nums")
      .evaluate((el) => getComputedStyle(el).textDecorationLine);
    expect(timeDecoration).toContain("line-through");
    await expect(card.getByRole("link", { name: "Войти в эфир" })).toHaveCount(
      0,
    );
    await expect(cardOf(upcoming.slug)).not.toHaveAttribute(
      "data-cancelled",
      "",
    );
    // Reject contrast: the draft-cancelled registration is in no row.
    await expect(cardOf(cancelledDraft.slug)).toHaveCount(0);
    await shot(page, "my-events-cancelled-1280-light");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(
      cardOf(cancelled.slug).locator("[data-cancelled-badge]"),
    ).toBeVisible();
    await shot(page, "my-events-cancelled-390-light");

    // Dark: the doctor host reads the theme before paint from `ds-theme`.
    await page.evaluate(() => localStorage.setItem("ds-theme", "dark"));
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/(^| )dark( |$)/);
    await expect(
      cardOf(cancelled.slug).locator("[data-cancelled-badge]"),
    ).toBeVisible();
    await shot(page, "my-events-cancelled-390-dark");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.reload();
    await expect(
      cardOf(cancelled.slug).locator("[data-cancelled-badge]"),
    ).toBeVisible();
    await shot(page, "my-events-cancelled-1280-dark");
    await page.evaluate(() => localStorage.removeItem("ds-theme"));
  });

  await test.step("«Записи» lists neither cancelled event", async () => {
    await page.goto(`${myEventsUrl}?tab=recordings`);
    const tabs = page.getByTestId("event-list-tabs").getByRole("tab");
    await expect(tabs.nth(1)).toHaveText("Записи · 0");
    await expect(cardOf(cancelled.slug)).toHaveCount(0);
    await expect(cardOf(cancelledDraft.slug)).toHaveCount(0);
  });

  await test.step("the cancelled row opens the cancelled event page", async () => {
    await page.goto(myEventsUrl);
    await cardOf(cancelled.slug).locator("h3 a").click();
    await expect(page).toHaveURL(
      new URL(`/events/${cancelled.slug}`, DOCTOR_BASE).href,
    );
  });
});

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SHOT_DIR;
  if (!dir) return;
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: false });
}
