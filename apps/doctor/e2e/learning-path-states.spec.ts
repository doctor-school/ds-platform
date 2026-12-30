import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { expectPhoneKeyboardReach } from "@ds/e2e/keyboard-walk";
import { waitForClientReady } from "@ds/e2e/page-ready";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

/**
 * 024 EARS-14 (#4016) — the course path whose read fails. The first read is made
 * on the server, so a stand cannot fail it on request: here the upstream double
 * does (`POST /__e2e/course-path {failing}`). The other states of the path are
 * driven on a real stand (`learning-path-live.spec.ts`; the empty course in
 * `learning-question-formats-live.spec.ts`).
 *
 * The same page proves the shared Tab walk of the course journeys
 * (`@ds/e2e/keyboard-walk`, EARS-25): it passes here and fails on a control
 * taken out of the tab order and on one that shows no focus.
 *
 *   API_PROXY_TARGET=http://127.0.0.1:3214 pnpm --filter @ds/doctor build
 *   pnpm --filter @ds/doctor exec playwright test --config=playwright.events.config.ts learning-path-states
 */

const API = `http://127.0.0.1:${process.env.DOCTOR_EVENTS_FAKE_API_PORT ?? 3214}`;
const COURSE = "/courses/ortobiologiya-osnovy";
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

const failPath = (request: APIRequestContext, failing: boolean) =>
  request.post(`${API}/__e2e/course-path`, { data: { failing } });

const firstStep = (page: Page) =>
  page.getByRole("button", { name: /^Урок 1, шаг 1\. / });

async function axeClean(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .options({ rules: MAIN_LANDMARK_RULES })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    // #2189 / #2180 — the shell's own exclusions, as in learning-path-live.spec.ts.
    .exclude('[data-testid="shell-topbar"]')
    .exclude('[data-testid="footer-giant"]')
    .analyze();
  expect(
    violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
}

test.afterEach(({ request }) => failPath(request, false));

test("024 EARS-14: a failed read of the path shows the alert with «Повторить», which loads the path once the read succeeds", async ({
  page,
  request,
}) => {
  await failPath(request, true);
  await page.goto(COURSE);
  const alert = page.getByText("Не удалось загрузить путь курса.", {
    exact: true,
  });
  const retry = page.getByRole("button", { name: "Повторить", exact: true });
  for (const size of [PHONE, DESKTOP]) {
    await page.setViewportSize(size);
    await waitForClientReady(page);
    await expect(alert).toBeVisible();
    await expect(retry).toBeVisible();
    await expect(firstStep(page)).toHaveCount(0);
    await axeClean(page);
    if (size === PHONE) await expectPhoneKeyboardReach(page, "path-error");
  }

  // Reject: the read fails again, the alert stays.
  const refused = page.waitForResponse((r) => r.url().endsWith("/path"));
  await retry.click();
  expect((await refused).status()).toBe(503);
  await expect(alert).toBeVisible();
  await expect(firstStep(page)).toHaveCount(0);

  // Accept: the read succeeds, the path takes the alert's place without a reload.
  await failPath(request, false);
  await retry.click();
  await expect(firstStep(page)).toBeVisible();
  await expect(alert).toHaveCount(0);
  await expect(retry).toHaveCount(0);
});

test("024 EARS-25: the Tab walk of the course journeys passes on the path and names a control it cannot reach or that shows no focus", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto(COURSE);
  await waitForClientReady(page);
  await expectPhoneKeyboardReach(page, "path");

  const step = firstStep(page);
  await step.evaluate((el) => el.setAttribute("tabindex", "-1"));
  await expect(expectPhoneKeyboardReach(page, "path")).rejects.toThrow(
    /Урок 1, шаг 1\..*Tab does not reach it/,
  );
  await step.evaluate((el) => el.removeAttribute("tabindex"));

  // The mark of a path node is drawn on its box: none of it may show the focus.
  const still = await page.addStyleTag({
    content:
      '[id^="node-"], [id^="node-"] * { box-shadow: none !important; outline: none !important; border-color: black !important; }',
  });
  await expect(expectPhoneKeyboardReach(page, "path")).rejects.toThrow(
    /Урок 1, шаг 1\..*focused without a visible mark/,
  );
  await still.evaluate((el) => (el as HTMLElement).remove());

  // A ring that paints nothing is no mark either, though the focus alone brings it.
  const clear = await page.addStyleTag({
    content: `
      [id^="node-"], [id^="node-"] * { box-shadow: none !important; outline: none !important; border-color: black !important; }
      [id^="node-"]:focus-within, [id^="node-"]:focus-within * { box-shadow: 0 0 0 0 blue, 0 0 0 3px transparent !important; outline: 2px solid transparent !important; }`,
  });
  await expect(expectPhoneKeyboardReach(page, "path")).rejects.toThrow(
    /Урок 1, шаг 1\..*focused without a visible mark/,
  );
  await clear.evaluate((el) => (el as HTMLElement).remove());

  // A control under a fixed layer.
  await page.evaluate(() => {
    const layer = document.createElement("div");
    layer.id = "test-layer";
    layer.style.cssText =
      "position: fixed; inset: 0; z-index: 9999; background: white";
    document.body.append(layer);
  });
  await expect(expectPhoneKeyboardReach(page, "path")).rejects.toThrow(
    /Урок 1, шаг 1\..*focused under another layer/,
  );
  await page.evaluate(() => document.getElementById("test-layer")!.remove());

  // Two radio groups of one fieldset are two stops of the Tab key.
  await page.evaluate(() => {
    const set = document.createElement("fieldset");
    set.id = "test-radios";
    set.innerHTML =
      '<label><input type="radio" name="one">Первый</label><label><input type="radio" name="two" id="second" tabindex="-1">Второй</label>';
    document.querySelector("main")!.append(set);
  });
  await expect(expectPhoneKeyboardReach(page, "path")).rejects.toThrow(
    /«second»: Tab does not reach it/,
  );
  await page.evaluate(() => document.getElementById("test-radios")!.remove());
  await expectPhoneKeyboardReach(page, "path");

  // And the sideways scroll the phone must not have.
  await page.evaluate(() => {
    const wide = document.createElement("div");
    wide.style.cssText = "width: 600px; height: 1px";
    document.querySelector("main")!.append(wide);
  });
  await expect(expectPhoneKeyboardReach(page, "path")).rejects.toThrow(
    /scrolls sideways at 390 px/,
  );
});
