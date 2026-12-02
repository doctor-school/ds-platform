import { signInAsAdmin } from "@ds/e2e/admin-events";
import { expect, test, type Page } from "@playwright/test";
import { adminWrite } from "./support/admin-write";
import {
  eventListSeeds,
  expectListRows,
  seedListEvent,
  type EventListSeed,
} from "./support/events-list";
import { evidenceShot } from "./support/evidence-shot";

/**
 * 007 EARS-17 / EARS-18 (#4427) — the terminal `cancelled` state on the admin
 * event list (EARS-14): the one-state filter offers «Отменено», narrows the
 * list to the cancelled events alone (one cancelled from `draft`, one from
 * `published`), shows it as a removable chip, and every cancelled row carries
 * the «Отменено» badge; an event that was not cancelled stays out of that
 * filter and keeps its own state. The cancellations go through the real
 * `CancelEvent` command (`POST /v1/admin/events/:id/cancel`) — the admin
 * control that sends it is EARS-18's own slice (#4428).
 *
 * Dev-stand-gated like the rest of `apps/admin/e2e` (`playwright.flows.config.ts`).
 * `E2E_SHOT_DIR` opts into the PR evidence screenshots; unset, the spec still
 * asserts.
 */
const RUN = Date.now().toString(36);
const SEEDS = eventListSeeds(RUN).filter((seed) =>
  ["htn", "dm", "af"].includes(seed.key),
);

const filters = (page: Page) => page.getByTestId("events-filters");
const expectRows = (page: Page, keys: EventListSeed["key"][]) =>
  expectListRows(page, SEEDS, keys);

async function cancelEvent(page: Page, id: string, reason: string) {
  const version = await page.evaluate(async (eventId) => {
    const res = await fetch(`/v1/admin/events/${eventId}`, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    return ((await res.json()) as { version: number }).version;
  }, id);
  await adminWrite(page, {
    path: `/v1/admin/events/${id}/cancel`,
    payload: { reason },
    version,
  });
}

test.describe("007 EARS-17 — a cancelled event on the admin event list", () => {
  test("007 EARS-17: the state filter offers «Отменено» and narrows the list to the cancelled events only", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInAsAdmin(page);
    const ids = new Map<EventListSeed["key"], string>();
    for (const seed of SEEDS)
      ids.set(seed.key, await seedListEvent(page, seed));
    await cancelEvent(page, ids.get("htn")!, "moved");
    await cancelEvent(page, ids.get("af")!, "speaker");
    const narrowed = `/events?q=${RUN}`;

    await test.step("«Отменено» narrows to the cancelled events, as a chip, each with the «Отменено» badge", async () => {
      await page.goto(narrowed);
      await expectRows(page, ["htn", "dm", "af"]);
      await filters(page)
        .getByTestId("events-status")
        .selectOption({ label: "Отменено" });
      await expect(page).toHaveURL(/state=cancelled/);
      await expectRows(page, ["htn", "af"]);
      await expect(
        filters(page).getByRole("button", {
          name: "Убрать фильтр: Отменено",
        }),
      ).toBeVisible();
      for (const key of ["htn", "af"] as const)
        await expect(
          page
            .getByRole("row")
            .filter({ hasText: SEEDS.find((s) => s.key === key)!.title })
            .getByTestId("state-cancelled"),
        ).toHaveText("Отменено");
      await evidenceShot(page, "events-list-cancelled");
    });

    await test.step("an event that was not cancelled stays out of «Отменено» and keeps its state", async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await filters(page)
        .getByTestId("events-status")
        .selectOption("published");
      await expect(page).toHaveURL(/state=published/);
      await expectRows(page, ["dm"]);
      await filters(page)
        .getByRole("button", { name: "Убрать фильтр: Опубликовано" })
        .click();
      await expectRows(page, ["htn", "dm", "af"]);
    });
  });
});
