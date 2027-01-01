import {
  chooseEventClassification,
  fillDateTime,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * 007 EARS-22 (#4432), browser half — «Копировать» on the admin event page.
 *
 * The API e2e (`apps/api/test/admin/copy-event.e2e-spec.ts`) proves the copied
 * and not-copied field sets, the PDF key, the legacy source and the retired-kind
 * refusal. This proves what the operator does and sees: the action sits outside
 * the lifecycle bar, opens an inline form whose МСК date and time is required
 * (an empty submit is refused with a reason and sends nothing), and a valid
 * submit lands on the NEW draft's page — same title, the entered start, state
 * «Черновик» — while the source stays as it was.
 *
 * 007 EARS-23 (#4433): «Это замена отменённого мероприятия» is offered only on a
 * cancelled source; checked, the copy lands as a draft and the cancelled
 * event's admin read names it as the replacement.
 *
 * `E2E_SHOT_DIR` opts into the render evidence the PR body cites.
 *
 * Dev-stand-gated like every other `apps/admin/e2e` flow spec. Run against a
 * booted admin + api:
 *
 *   E2E_ADMIN_URL=http://localhost:3200 IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… pnpm --filter @ds/admin exec playwright test \
 *     --config=playwright.flows.config.ts e2e/event-copy.spec.ts
 */
const SHOT_DIR = process.env.E2E_SHOT_DIR;

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOT_DIR) return;
  await mkdir(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`) });
}

/** A `YYYY-MM-DDTHH:mm` МСК value `days` from now at a fixed time — computed, never a literal. */
function mskDay(days: number, hhmm: string): string {
  const day = new Date(Date.now() + days * 86_400_000 + 3 * 3_600_000)
    .toISOString()
    .slice(0, 10);
  return `${day}T${hhmm}`;
}

/** A real event through the real 007 create form; returns its id. */
async function createEvent(page: Page, title: string): Promise<string> {
  await page.goto("/events/create");
  await expect(page.getByTestId("event-form")).toBeVisible();
  await page.locator("#title").fill(title);
  await page.locator("#school").fill("Кардиология");
  await fillDateTime(page.locator("#startsAt"), mskDay(7, "19:00"));
  await page.locator("#durationMin").fill("90");
  await page.getByTestId("program-pdf").setInputFiles({
    name: "program.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF"),
  });
  await chooseEventClassification(page);
  await page.getByTestId("submit-event").click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  return page.url().split("/").pop()!;
}

/**
 * An admin API call from inside the signed-in page (the session cookie and the
 * admin CSRF proof ride along, as in `packages/e2e/lib/event-authoring-world.ts`).
 * Used only for the precondition the copy form does not own: the cancellation.
 */
async function adminFetch(
  page: Page,
  method: string,
  url: string,
  init: { body?: unknown; version?: number } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  return page.evaluate(
    async (input) => {
      const response = await fetch(input.url, {
        method: input.method,
        credentials: "include",
        headers: {
          accept: "application/json",
          ...(input.body ? { "content-type": "application/json" } : {}),
          ...(input.method === "GET"
            ? {}
            : {
                "x-ds-admin-csrf": decodeURIComponent(
                  document.cookie
                    .split("; ")
                    .find((row) => row.startsWith("__Host-ds_admin_csrf="))
                    ?.split("=")[1] ?? "",
                ),
                "idempotency-key": crypto.randomUUID(),
              }),
          ...(input.version !== undefined
            ? { "if-match": `W/"${input.version}"` }
            : {}),
        },
        ...(input.body ? { body: JSON.stringify(input.body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    },
    { method, url, ...init },
  );
}

test.describe("007 EARS-22 — «Копировать» in the live admin", () => {
  test("007 EARS-22: an empty start is refused in the form; a valid start creates the copy as a draft and opens its page", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const title = `Копируемое мероприятие ${Date.now()}`;
    const sourceId = await createEvent(page, title);

    await page.goto(`/events/${sourceId}`);
    const open = page.getByTestId("event-copy-open");
    await expect(open).toHaveText("Копировать");
    // Outside the lifecycle bar: copying is not a transition of this event.
    await expect(
      page.getByTestId("lifecycle-actions").getByTestId("event-copy-open"),
    ).toHaveCount(0);
    await expect(
      page.getByTestId("event-detail-header").getByTestId("event-copy-open"),
    ).toBeVisible();

    // ── Reject: the start is required, nothing is sent. ────────────────────
    await open.click();
    await expect(page.getByTestId("event-copy-form")).toBeVisible();
    // EARS-23: a source that is not cancelled offers no replacement option.
    await expect(page.getByTestId("event-copy-as-replacement")).toHaveCount(0);
    let copyRequests = 0;
    page.on("request", (req) => {
      if (req.method() === "POST" && /\/events\/[^/]+\/copy$/.test(req.url()))
        copyRequests += 1;
    });
    await page.getByTestId("event-copy-submit").click();
    await expect(page.getByTestId("event-copy-starts-at-error")).toContainText(
      "Укажите дату и время копии.",
    );
    await expect(page.getByTestId("event-copy-starts-at")).toBeFocused();
    expect(copyRequests).toBe(0);
    await expect(page).toHaveURL(new RegExp(`/events/${sourceId}$`));
    await shot(page, "copy-form-required");

    // ── Accept: the copy is a new draft with the entered start. ────────────
    await fillDateTime(
      page.getByTestId("event-copy-starts-at"),
      mskDay(30, "10:30"),
    );
    await shot(page, "copy-form-filled");
    await page.getByTestId("event-copy-submit").click();
    await page.waitForURL(
      (url) =>
        /\/events\/[0-9a-f-]{36}$/.test(url.pathname) &&
        !url.pathname.endsWith(sourceId),
      { timeout: 20_000 },
    );
    expect(copyRequests).toBe(1);
    const copyId = page.url().split("/").pop()!;
    expect(copyId).not.toBe(sourceId);
    const header = page.getByTestId("event-detail-header");
    await expect(header.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(header).toContainText("10:30");
    await expect(page.getByTestId("state-draft")).toBeVisible();
    await expect(page.locator("#title")).toHaveValue(title);
    await shot(page, "copy-landed");

    // ── The source is untouched by the copy. ───────────────────────────────
    await page.goto(`/events/${sourceId}`);
    await expect(
      page.getByTestId("event-detail-header").getByRole("heading", {
        level: 1,
      }),
    ).toHaveText(title);
    await expect(page.getByTestId("event-detail-header")).toContainText(
      "19:00",
    );
  });

  test("007 EARS-23: on a cancelled source the copy form offers «Это замена отменённого мероприятия»; checked, the copy lands as a draft and becomes the replacement", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const title = `Отменённое мероприятие ${Date.now()}`;
    const sourceId = await createEvent(page, title);

    // Precondition (EARS-17): the source is cancelled through `CancelEvent`.
    const before = await adminFetch(
      page,
      "GET",
      `/v1/admin/events/${sourceId}`,
    );
    expect(before.status).toBe(200);
    const cancelled = await adminFetch(
      page,
      "POST",
      `/v1/admin/events/${sourceId}/cancel`,
      { body: { reason: "moved" }, version: before.body.version as number },
    );
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);

    await page.goto(`/events/${sourceId}`);
    await page.getByTestId("event-copy-open").click();
    const option = page.getByTestId("event-copy-as-replacement");
    await expect(option).toBeVisible();
    await expect(page.getByTestId("event-copy-form")).toContainText(
      "Это замена отменённого мероприятия",
    );
    await expect(option).not.toBeChecked();
    await fillDateTime(
      page.getByTestId("event-copy-starts-at"),
      mskDay(30, "11:00"),
    );
    // The native input is `sr-only` behind the painted box; the operator
    // clicks the label, as a mouse would.
    await page
      .getByTestId("event-copy-form")
      .getByText("Это замена отменённого мероприятия")
      .click();
    await expect(option).toBeChecked();
    await shot(page, "copy-replacement-filled");
    await page.getByTestId("event-copy-submit").click();
    await page.waitForURL(
      (url) =>
        /\/events\/[0-9a-f-]{36}$/.test(url.pathname) &&
        !url.pathname.endsWith(sourceId),
      { timeout: 20_000 },
    );
    const copyId = page.url().split("/").pop()!;
    await expect(page.getByTestId("state-draft")).toBeVisible();
    await shot(page, "copy-replacement-landed");

    // The cancelled event now names the copy as its replacement.
    const after = await adminFetch(page, "GET", `/v1/admin/events/${sourceId}`);
    expect(after.status).toBe(200);
    const cancellation = after.body.cancellation as {
      replacement: { id: string } | null;
    } | null;
    expect(cancellation?.replacement?.id).toBe(copyId);
  });
});
