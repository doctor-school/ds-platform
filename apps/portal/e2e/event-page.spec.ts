import { expect, test, type Page } from "@playwright/test";
import {
  CANCEL_PUBLIC_TEXT,
  expectCancelledPage,
  expectDraftCancelledNotFound,
  provisionCancelledEvents,
} from "@ds/e2e/cancelled-event-page";

import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 020 EARS-30 (#4436) — the cancelled event page on the Academy storefront,
 * from the same shared core as the doctor host
 * (`apps/doctor/e2e/event-page-states.spec.ts`, which also drives a doctor who
 * held a registration). An event cancelled from `published` shows the
 * cancellation notice and the operator's public text in place of the
 * participation area, with no CTA, room, «Вы записаны», calendar or points
 * statement and never the internal reason category; an event cancelled while a
 * draft stays not-found like an unknown slug.
 *
 * Self-provisioning on the real stack: a fresh `platform_admin` creates and
 * publishes the Academy events through the admin screens and cancels them
 * through the real `CancelEvent` command (007 EARS-17). The «перенесено →»
 * link is proven by the shared core's unit tests (`packages/event-page`) and
 * the public read's API e2e (004 EARS-20) until the copy-as-replacement
 * command (007 EARS-23) ships with its own e2e.
 *
 * ENV SET — export ALL of these to run this spec (a bare environment stays
 * inert-green, the #1871 gate, `support/live-stand-env.ts`):
 *
 * | variable            | value on the dev stand                          |
 * | ------------------- | ----------------------------------------------- |
 * | `E2E_PORTAL_URL`    | the running Academy storefront origin           |
 * | `E2E_ADMIN_URL`     | the running admin origin                        |
 * | `IDP_ISSUER`        | the stand's IdP (admin bootstrap)               |
 * | `IDP_SERVICE_TOKEN` | the IdP service token (admin bootstrap)         |
 *
 * `E2E_SHOT_DIR` opts into the PR evidence screenshots; unset, the spec still
 * asserts.
 */
requireLiveStandEnv([
  "E2E_PORTAL_URL",
  "E2E_ADMIN_URL",
  "IDP_ISSUER",
  "IDP_SERVICE_TOKEN",
]);

const RUN = Date.now().toString(36);
const at = (slug: string) =>
  new URL(`/webinars/${slug}`, process.env.E2E_PORTAL_URL).href;

test("020 EARS-30: a cancelled event's page on the Academy host shows the notice and the public text and no participation; a draft-cancelled one is not found", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const events = await provisionCancelledEvents(browser, "experts", RUN);

  const guest = await browser.newContext({ locale: "ru-RU" });
  try {
    const visitor = await guest.newPage();
    await test.step("a guest reads the notice with the public text, and without one", async () => {
      for (const [width, height] of [
        [1280, 900],
        [390, 844],
      ] as const) {
        await visitor.setViewportSize({ width, height });
        await expectCancelledPage(
          visitor,
          at(events.withText.slug),
          CANCEL_PUBLIC_TEXT,
        );
        await shot(visitor, `academy-text-${width}`);
        await expectCancelledPage(visitor, at(events.bare.slug), null);
        await shot(visitor, `academy-bare-${width}`);
      }
    });
    await test.step("an event cancelled as a draft is not found, like an unknown slug", async () => {
      await expectDraftCancelledNotFound(
        visitor,
        at(events.draft.slug),
        at(`no-such-event-${RUN}`),
      );
      await expect(visitor.getByTestId("event-cancelled-card")).toHaveCount(0);
    });
  } finally {
    await guest.close();
  }
});

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SHOT_DIR;
  if (!dir) return;
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}
