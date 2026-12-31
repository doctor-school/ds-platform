import {
  createDraftEvent,
  createPublishedEvent,
  expectDateTime,
  fillDateTime,
  readDateTime,
  retireEventFromStorefronts,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { expect, test, type Page } from "@playwright/test";
import { evidenceShot } from "./support/evidence-shot";

/**
 * 007 EARS-19 (#4429), browser half — the reschedule hint under the date field.
 *
 * The API e2e (`apps/api/test/admin/reschedule-event.e2e-spec.ts`) proves the
 * `event.rescheduled` / `event.date_corrected` rows. This proves what the
 * operator sees on the edit form: a `published` event whose start field still
 * holds the stored instant shows no hint; changing it shows «Записавшимся
 * придёт письмо о новом времени.» under the date field, returning it hides the
 * hint again; a saved new start reopens with the hint gone. A `draft` shows no
 * hint whatever its field holds — its date change sends no letter.
 *
 * `E2E_SHOT_DIR` opts into the render evidence the PR body cites, named by the
 * states of the `feature-007-event-reschedule-admin-v1` manifest entry.
 *
 * Dev-stand-gated like every other `apps/admin/e2e` flow spec. Run against a
 * booted admin + api:
 *
 *   E2E_ADMIN_URL=http://localhost:3200 IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… pnpm --filter @ds/admin exec playwright test \
 *     --config=playwright.flows.config.ts e2e/event-reschedule.spec.ts
 */
const HINT = "Записавшимся придёт письмо о новом времени.";

/** The stored start, shifted one week later, as a `YYYY-MM-DDTHH:mm` value. */
function weekLater(stored: string): string {
  const [day, time] = stored.split("T");
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 7);
  return `${next.toISOString().slice(0, 10)}T${time}`;
}

async function startField(page: Page) {
  const field = page.locator("#startsAt");
  await expect(field).toBeVisible();
  return field;
}

test.describe("007 EARS-19 — the reschedule hint in the live admin", () => {
  test("007 EARS-19: a published event states the letter only while its start differs from the stored one; the saved new start reopens without it", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const id = await createPublishedEvent(
      page,
      `Перенос мероприятия ${Date.now()}`,
    );
    try {
      const field = await startField(page);
      const stored = await readDateTime(field);
      expect(stored).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

      // ── The stored start: no hint. ───────────────────────────────────────
      await expect(page.getByText(HINT)).toHaveCount(0);
      await field.scrollIntoViewIfNeeded();
      await evidenceShot(page, "event-reschedule-hint-hidden");

      // ── A different start: the hint under the date field. ────────────────
      const moved = weekLater(stored);
      await fillDateTime(field, moved);
      const hint = page.getByText(HINT);
      await expect(hint).toBeVisible();
      await evidenceShot(page, "event-reschedule-hint-shown", {
        prepare: async () => {
          await field.scrollIntoViewIfNeeded();
        },
      });

      // ── Back to the stored start: the hint goes again. ───────────────────
      await fillDateTime(field, stored);
      await expect(page.getByText(HINT)).toHaveCount(0);

      // ── Saved: the form shows the new start and no hint. ─────────────────
      await fillDateTime(field, moved);
      await expect(page.getByText(HINT)).toBeVisible();
      await page.getByTestId("submit-event").click();
      await expect(page.getByTestId("edit-ok")).toBeVisible({
        timeout: 20_000,
      });
      await page.goto(`/events/${id}`);
      await expect(page.getByTestId("state-published")).toBeVisible();
      await expectDateTime(await startField(page), moved);
      await expect(page.getByText(HINT)).toHaveCount(0);
      await evidenceShot(page, "event-reschedule-saved", {
        prepare: async () => {
          await page.locator("#startsAt").scrollIntoViewIfNeeded();
        },
      });
    } finally {
      await retireEventFromStorefronts(page, id);
    }
  });

  test("007 EARS-19: a draft's start change shows no hint", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await createDraftEvent(page, `Перенос черновика ${Date.now()}`);
    await expect(page.getByTestId("state-draft")).toBeVisible();
    const field = await startField(page);
    await fillDateTime(field, weekLater(await readDateTime(field)));
    await expect(page.getByText(HINT)).toHaveCount(0);
  });
});
