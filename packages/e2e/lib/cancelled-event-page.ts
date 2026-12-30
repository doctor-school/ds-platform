import { expect, type Browser, type Page } from "@playwright/test";

import {
  ADMIN_ORIGIN,
  cancelEvent,
  createDraftEvent,
  createPublishedEvent,
  eventSlugFromDetail,
  signInAsAdmin,
} from "../admin";
import { notFoundHeading } from "./not-found-page";

/**
 * 020 EARS-30 (#4436) — the cancelled event page as a browser sees it on either
 * storefront host, for the two host live-stand specs
 * (`apps/doctor/e2e/event-page-states.spec.ts`,
 * `apps/portal/e2e/event-page.spec.ts`). The events are provisioned on the real
 * stack: a fresh `platform_admin` creates and publishes them through the admin
 * screens and cancels them through the real `CancelEvent` command (007
 * EARS-17).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** The operator's public text the cancelled-with-text event carries. */
export const CANCEL_PUBLIC_TEXT =
  "Лектор заболел. Эфир проведём в другой день — ссылка на него появится на этой странице.";

export interface CancelledEvents {
  /** Published, then cancelled with {@link CANCEL_PUBLIC_TEXT}. */
  withText: { id: string; slug: string };
  /** Published, then cancelled with no public text. */
  bare: { id: string; slug: string };
  /** Cancelled while still a draft — never public. */
  draft: { id: string; slug: string };
}

/**
 * Provision the three cancelled events for one storefront audience (`doctors`
 * for the doctor host, `experts` for the Academy). `beforeCancel` runs between
 * publishing and cancelling — a spec registers its doctor there.
 */
export async function provisionCancelledEvents(
  browser: Browser,
  audience: "doctors" | "experts",
  run: string,
  beforeCancel?: (events: CancelledEvents) => Promise<void>,
): Promise<CancelledEvents> {
  const withAdmin = async <T>(task: (admin: Page) => Promise<T>) => {
    const context = await browser.newContext({ baseURL: ADMIN_ORIGIN });
    try {
      const admin = await context.newPage();
      await signInAsAdmin(admin);
      return await task(admin);
    } finally {
      await context.close();
    }
  };
  const events = await withAdmin(async (admin) => {
    const make = async (
      title: string,
      startsInMs: number,
      publish: boolean,
    ) => {
      const options = { startsInMs, audience } as const;
      const id = publish
        ? await createPublishedEvent(admin, title, options)
        : await createDraftEvent(admin, title, options);
      return { id, slug: await eventSlugFromDetail(admin, id) };
    };
    return {
      withText: await make(`PRP при гонартрозе ${run}`, 8 * DAY_MS, true),
      bare: await make(`Ударно-волновая терапия ${run}`, 9 * DAY_MS, true),
      draft: await make(`Черновик к отмене ${run}`, 10 * DAY_MS, false),
    };
  });
  if (beforeCancel) await beforeCancel(events);
  await withAdmin(async (admin) => {
    await cancelEvent(admin, events.withText.id, {
      reason: "speaker",
      publicText: CANCEL_PUBLIC_TEXT,
    });
    await cancelEvent(admin, events.bare.id, { reason: "other" });
    await cancelEvent(admin, events.draft.id, {
      reason: "partner",
      publicText: "Этот текст не должен стать публичным",
    });
  });
  return events;
}

/**
 * The page of an event cancelled from `published`: the notice in place of the
 * participation area, the public text only when given, and no participation
 * control, statement or internal reason category anywhere.
 */
export async function expectCancelledPage(
  page: Page,
  url: string,
  publicText: string | null,
): Promise<void> {
  const response = await page.goto(url);
  expect(response?.status(), `HTTP status of ${url}`).toBe(200);
  const card = page.getByTestId("event-cancelled-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Событие отменено");
  // One zone on the page (004 EARS-12, #4560): the sentence names the label the
  // hero settles on after hydration, whatever zone the browser runs in.
  await expect(async () => {
    const hero = await page.getByTestId("event-page-hero").innerText();
    const zone = /\((МСК(?:[+−]\d+(?::\d{2})?)?)\)/u.exec(hero)?.[1];
    expect(zone, "the hero's zone label").toBeDefined();
    expect(await card.innerText()).toContain(` ${zone}. Всем, кто записался`);
  }).toPass();
  const plate = card.getByTestId("event-cancelled-time");
  await expect(plate).toContainText("Отменено");
  const decoration = await plate
    .getByTestId("event-cancelled-time-value")
    .evaluate((el) => getComputedStyle(el).textDecorationLine);
  expect(decoration).toContain("line-through");
  if (publicText === null) {
    await expect(card.getByTestId("event-cancelled-text")).toHaveCount(0);
  } else {
    await expect(card.getByTestId("event-cancelled-text")).toContainText(
      `Сообщение организаторов${publicText}`,
    );
  }
  await expect(page.getByTestId("event-signup-card")).toHaveCount(0);
  await expect(page.getByTestId("event-format-block")).toHaveCount(0);
  const text = await page.locator("main").innerText();
  expect(text).not.toMatch(
    /Участвовать|Вы записаны|Уже записал|Войти в эфир|календар|Pul|speaker|other|partner/u,
  );
}

/**
 * An event cancelled while a draft was never public: its address renders the
 * same not-found page as an unknown slug on the same host (004 EARS-6).
 */
export async function expectDraftCancelledNotFound(
  page: Page,
  url: string,
  unknownUrl: string,
): Promise<void> {
  for (const address of [url, unknownUrl]) {
    await page.goto(address);
    await expect(notFoundHeading(page)).toBeVisible();
    await expect(page.getByTestId("event-cancelled-card")).toHaveCount(0);
    await expect(
      page.getByText("Этот текст не должен стать публичным"),
    ).toHaveCount(0);
  }
}
