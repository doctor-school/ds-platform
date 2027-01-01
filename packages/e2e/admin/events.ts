import { fillDateTime } from "./date-time-field";
import { Buffer } from "node:buffer";
import { expect, type Page } from "@playwright/test";
import { chooseEventClassification } from "./event-classification";

/**
 * The admin event writers, through the PRODUCTION screens only — no database
 * access, no fixture endpoint. The event is created through the real 007 admin
 * form and moved along its lifecycle through the 007 lifecycle bar, so a spec
 * that needs a published or `live` event gets one the platform itself produced.
 *
 * Shared by the admin flow specs and the storefront e2e suites (#2751): a
 * storefront spec that needs an event in a given state drives these on the
 * admin origin in its own browser context (`signInAsAdmin`) instead of leaning
 * on a fixed seed whose wall clock drifts out of the state it was seeded in.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** A `YYYY-MM-DDTHH:mm` value for the МСК wall clock `offsetMs` from now. */
function mskInput(offsetMs: number): string {
  return new Date(Date.now() + offsetMs + 3 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 16);
}

interface DraftEventOptions {
  startsInMs?: number;
  startsAtMsk?: string;
  durationMin?: number;
  kindTitle?: string;
  audience?: "experts" | "doctors";
  venue?: string | null;
}

/**
 * Create a draft through the admin form and return its id. The page must
 * already be signed in on the admin origin.
 *
 * @param options.startsInMs When the event starts, relative to now (default: a
 *   week ahead). A spec that opens the event `live` passes a start inside the
 *   air window, e.g. a few minutes ahead.
 * @param options.startsAtMsk The exact Moscow start (`YYYY-MM-DDTHH:mm`) instead
 *   of `startsInMs`; options.durationMin The length in minutes (default: 90).
 * @param options.kindTitle / options.audience The 012 classification
 *   (default: the Academy «Эфир» for experts, {@link chooseEventClassification}).
 * @param options.venue «Место проведения» (default: a test place; `null` leaves
 *   the box empty). Filled by default because the 044 congress intake — the
 *   registrar's desk included — refuses an event with no venue (#2517).
 */
export async function createDraftEvent(
  page: Page,
  title: string,
  options: DraftEventOptions = {},
): Promise<string> {
  await page.goto("/events/create");
  await expect(page.getByTestId("event-form")).toBeVisible();
  await page.locator("#title").fill(title);
  await page.locator("#school").fill("Кардиология");
  await fillDateTime(
    page.locator("#startsAt"),
    options.startsAtMsk ?? mskInput(options.startsInMs ?? 7 * DAY_MS),
  );
  await page.locator("#durationMin").fill(String(options.durationMin ?? 90));
  const venue =
    options.venue === undefined ? "Москва, тестовая площадка" : options.venue;
  if (venue !== null) await page.locator("#venue").fill(venue);
  await page.getByTestId("program-pdf").setInputFiles({
    name: "program.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF"),
  });
  await chooseEventClassification(page, {
    ...(options.kindTitle ? { kindTitle: options.kindTitle } : {}),
    ...(options.audience ? { audience: options.audience } : {}),
  });
  await page.getByTestId("submit-event").click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  return page.url().split("/").pop()!;
}

/**
 * 007 EARS-16 (#1749) — a lifecycle button never applies on the first click: it
 * switches the action bar into an inline confirmation, and the command is sent
 * by its confirm button. This is the ONE way an e2e journey fires a transition
 * through the admin screen — click the action, confirm, and wait for the
 * confirmation to go (it ends when the command settles, on success and on a
 * refusal alike).
 */
export async function runLifecycleAction(
  page: Page,
  actionTestId: string,
): Promise<void> {
  await page.getByTestId(actionTestId).click();
  const confirm = page.getByTestId("transition-confirm");
  await expect(confirm).toBeVisible();
  await confirm.getByTestId("transition-confirm-submit").click();
  await expect(confirm).toHaveCount(0, { timeout: 20_000 });
}

export async function publishEvent(page: Page): Promise<void> {
  await runLifecycleAction(page, "action-publish");
  await expect(page.getByTestId("state-published")).toBeVisible({
    timeout: 20_000,
  });
}

/** Create and publish an event on the admin origin, returning its id. */
export async function createPublishedEvent(
  page: Page,
  title: string,
  options: DraftEventOptions = {},
): Promise<string> {
  const id = await createDraftEvent(page, title, options);
  await publishEvent(page);
  return id;
}

/**
 * 007 `open` — take the PUBLISHED event the page is on to `live` through the
 * lifecycle bar (published → live).
 */
export async function openEventLive(page: Page): Promise<void> {
  await runLifecycleAction(page, "action-open");
  await expect(page.getByTestId("state-live")).toBeVisible({
    timeout: 20_000,
  });
}

/**
 * Take a journey-owned event off every storefront through the 007 lifecycle
 * bar (published → live → ended → hidden). Drafts are already private.
 */
export async function retireEventFromStorefronts(
  page: Page,
  eventId: string,
): Promise<void> {
  await page.goto(`/events/${eventId}`);
  const state = page.getByTestId(/^state-(draft|published|live|ended|hidden)$/);
  await expect(state).toBeVisible({ timeout: 20_000 });
  const current = await state.getAttribute("data-testid");
  if (current === "state-draft" || current === "state-hidden") return;
  if (current === "state-published") await openEventLive(page);
  if (current === "state-live" || current === "state-published") {
    await runLifecycleAction(page, "action-close");
    await expect(page.getByTestId("state-ended")).toBeVisible({
      timeout: 20_000,
    });
  }
  await runLifecycleAction(page, "action-hide");
  await expect(page.getByTestId("state-hidden")).toBeVisible({
    timeout: 20_000,
  });
}

/**
 * The event's public slug, read from the admin event detail (007 `GET
 * /v1/admin/events/:id`) with the signed-in admin's session. Any event kind —
 * the roster read below answers only for an event the congress roster can
 * serve (event days set).
 */
export async function eventSlugFromDetail(
  page: Page,
  eventId: string,
): Promise<string> {
  const read = await page.evaluate(async (id) => {
    const res = await fetch(`/v1/admin/events/${id}`, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    return {
      status: res.status,
      slug: res.ok ? ((await res.json()) as { slug: string }).slug : "",
    };
  }, eventId);
  expect(read.status, "admin event detail").toBe(200);
  return read.slug;
}

/**
 * The event's public slug, read from the roster route itself with the signed-in
 * admin's session (the registration endpoint addresses an event by slug).
 */
export async function eventSlugFromRoster(
  page: Page,
  eventId: string,
): Promise<string> {
  // In-page, like the admin's own data provider: the browser's request carries
  // the same session and device headers the signed-in UI does.
  const read = await page.evaluate(async (id) => {
    const res = await fetch(`/v1/admin/events/${id}/roster`, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    return {
      status: res.status,
      slug: res.ok
        ? ((await res.json()) as { event: { slug: string } }).event.slug
        : "",
    };
  }, eventId);
  expect(read.status, "roster route for the admin").toBe(200);
  return read.slug;
}

/**
 * 007 EARS-17 (#4427) — cancel the event through the real `CancelEvent`
 * command (`POST /v1/admin/events/:id/cancel`) under its current If-Match,
 * with the signed-in admin's session on the admin origin. `publicText` is the
 * operator's optional public text; the reason category stays internal.
 */
export async function cancelEvent(
  page: Page,
  eventId: string,
  options: {
    reason?: "moved" | "partner" | "speaker" | "other";
    publicText?: string;
  } = {},
): Promise<void> {
  const result = await page.evaluate(
    async ({ id, body }) => {
      const read = await fetch(`/v1/admin/events/${id}`, {
        credentials: "include",
        headers: { accept: "application/json" },
      });
      const { version } = (await read.json()) as { version: number };
      const csrf =
        document.cookie
          .split("; ")
          .find((pair) => pair.startsWith("__Host-ds_admin_csrf="))
          ?.split("=")[1] ?? "";
      const res = await fetch(`/v1/admin/events/${id}/cancel`, {
        method: "POST",
        credentials: "include",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "x-ds-admin-csrf": decodeURIComponent(csrf),
          "idempotency-key": crypto.randomUUID(),
          "if-match": `W/"${version}"`,
        },
        body: JSON.stringify(body),
      });
      return { status: res.status, text: await res.text() };
    },
    {
      id: eventId,
      body: {
        reason: options.reason ?? "speaker",
        ...(options.publicText ? { publicText: options.publicText } : {}),
      },
    },
  );
  expect(result.status, `CancelEvent: ${result.text}`).toBe(200);
}
