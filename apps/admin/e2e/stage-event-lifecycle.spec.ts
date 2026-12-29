import { randomUUID } from "node:crypto";
import { expect, test as base, type Response } from "@playwright/test";
import {
  createDraftEvent,
  eventSlugFromDetail,
  openEventLive,
  retireEventFromStorefronts,
  signInAsAdmin,
  runLifecycleAction,
} from "@ds/e2e/admin-events";
import { signInPageThroughHost } from "@ds/e2e/host-sign-in";
import { openPlayerPage } from "@ds/e2e/page-ready";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";

const test = base.extend<{ ownedEvent: { id?: string } }>({
  ownedEvent: async ({ page }, use) => {
    const event: { id?: string } = {};
    await use(event);
    const id = event.id;
    if (id) {
      await test.step("Retire the event created by this run", async () => {
        await retireEventFromStorefronts(page, id);
      });
    }
  },
});

// The stage workflow publishes its reports. Keep the staff login and MFA
// challenge out of the trace and captures, including on a failed attempt.
test.use({ trace: "off", screenshot: "off", video: "off" });

function required(name: string): string {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`Stage event lifecycle requires ${name}`);
  return value;
}

function eventResponse(method: string, path: string) {
  return (response: Response): boolean =>
    response.request().method() === method &&
    new URL(response.url()).pathname === path;
}

function versionTag(header: string | null): string {
  return /^(?:W\/)?"(\d+)"$/.exec(header ?? "")?.[1] ?? "absent/non-version";
}

test("Staff publishes an event on both storefronts and ends its open room", async ({
  page: admin,
  browser,
  ownedEvent,
}) => {
  test.setTimeout(240_000);
  const staffCredentials = {
    email: required("E2E_STAGE_ADMIN_EMAIL"),
    password: required("DS_STAGE_AGENT_ADMIN_PASSWORD"),
    totpSecret: required("DS_STAGE_AGENT_ADMIN_TOTP_SECRET"),
  };
  const doctorCredentials = {
    email: required("E2E_DOCTOR_EMAIL"),
    password: required("E2E_DOCTOR_PASSWORD"),
  };
  const doctorOrigin = required("E2E_DOCTOR_URL");
  const academyOrigin = required("E2E_PORTAL_URL");
  const title = `Тестовый эфир ${randomUUID()}`;
  // The same public Rutube video linked in the Academy's footer fixtures.
  const embedRef = "a682bead10b37ce96beef4f3a6d59b08";

  await signInAsAdmin(admin, staffCredentials);
  const id = await createDraftEvent(admin, title, {
    startsInMs: 5 * 60_000,
    audience: "doctors",
  });
  ownedEvent.id = id;
  const detailPath = `/v1/admin/events/${id}`;
  await admin.getByTestId("provider").selectOption("rutube");
  await admin.getByTestId("embed-ref").fill(embedRef);
  const [stream] = await Promise.all([
    admin.waitForResponse(eventResponse("PUT", `${detailPath}/stream`)),
    admin.getByTestId("save-stream").click(),
  ]);
  await expect(admin.getByTestId("stream-ok")).toBeVisible();
  const streamVersion = versionTag(await stream.headerValue("etag"));
  expect(streamVersion, "saved stream event version").toMatch(/^\d+$/);

  // Saving the stream advances the event version. Reopen the admin detail
  // before publishing so the next action uses the version this operator reads.
  const [detail] = await Promise.all([
    admin.waitForResponse(eventResponse("GET", detailPath)),
    admin.reload({ waitUntil: "domcontentloaded" }),
  ]);
  expect(detail.status(), "fresh admin detail").toBe(200);
  const detailVersion = versionTag(await detail.headerValue("etag"));
  expect(detailVersion, "reloaded event version").toBe(streamVersion);
  await expect(admin.getByTestId("state-draft")).toBeVisible();
  const publishButton = admin.getByTestId("action-publish");
  await expect(publishButton).toBeVisible();
  // 007 EARS-16 — the button opens the confirmation; its confirm sends the command.
  await publishButton.click();
  const [publish] = await Promise.all([
    admin.waitForResponse(eventResponse("POST", `${detailPath}/publish`)),
    admin.getByTestId("transition-confirm-submit").click(),
  ]);
  const refusalShown = publish.ok()
    ? false
    : await admin
        .getByTestId("transition-error")
        .waitFor({ state: "visible", timeout: 3_000 })
        .then(
          () => true,
          () => false,
        );
  const publishVersion = versionTag(
    await publish.request().headerValue("if-match"),
  );
  const outcome =
    `Publish HTTP ${publish.status()}, saved stream version ${streamVersion}, ` +
    `sent version ${publishVersion}, refusal shown ${refusalShown}`;
  expect(publish.status(), outcome).toBe(200);
  expect(publishVersion, outcome).toBe(detailVersion);
  await expect(admin.getByTestId("state-published"), outcome).toBeVisible();
  const slug = encodeURIComponent(await eventSlugFromDetail(admin, id));

  const context = await browser.newContext({
    locale: "ru-RU",
    httpCredentials: standHttpCredentials(),
  });
  try {
    const doctor = await context.newPage();
    // Discovery lists are audience-scoped. The two public detail URLs must
    // present the same title from the freshly published event.
    const doctorPath = `/events/${slug}`;
    const doctorUrl = new URL(doctorPath, doctorOrigin).href;
    for (const url of [
      new URL(`/webinars/${slug}`, academyOrigin).href,
      doctorUrl,
    ]) {
      await openPlayerPage(doctor, url);
      await expect(doctor).toHaveURL(url);
      await expect(
        doctor.getByRole("heading", { name: title, exact: true }),
      ).toBeVisible();
    }

    try {
      await signInPageThroughHost(doctor, doctorOrigin, doctorCredentials);
    } catch {
      throw new Error(
        "The stage doctor could not sign in through the sign-in host",
      );
    }
    await openPlayerPage(doctor, doctorUrl);
    await doctor.getByTestId("event-register-one-tap").click();
    await expect(
      doctor.getByText("Вы записаны", { exact: true }),
    ).toBeVisible();

    await openEventLive(admin);
    const roomUrl = `${doctorUrl}/room`;
    await doctor.goto(roomUrl, { waitUntil: "domcontentloaded" });
    await expect(doctor).toHaveURL(roomUrl);
    const player = doctor.getByTestId("room-player-rutube");
    await expect(player).toBeVisible();
    await expect(player).toHaveAttribute(
      "src",
      `https://rutube.ru/play/embed/${embedRef}`,
    );

    await runLifecycleAction(admin, "action-close");
    await expect(admin.getByTestId("state-ended")).toBeVisible();

    // The already-open room learns about the close on an authenticated
    // heartbeat. Wait for the real delivery (the stage cadence is 60 seconds).
    await doctor.bringToFront();
    await expect(doctor.getByTestId("room-player-ended")).toBeVisible({
      timeout: 75_000,
    });
    await expect(player).toHaveCount(0);
    await expect(doctor).toHaveURL(roomUrl);
  } finally {
    await context.close();
  }
});
