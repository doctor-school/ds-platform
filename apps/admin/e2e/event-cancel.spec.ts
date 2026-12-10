import {
  createDraftEvent,
  createPublishedEvent,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { expect, test, type Page, type Request } from "@playwright/test";
import { evidenceShot } from "./support/evidence-shot";

/**
 * 007 EARS-18 (#4428), browser half — «Отменить мероприятие» on the admin
 * event page.
 *
 * The API e2e (`apps/api/test/admin/cancel-event.e2e-spec.ts`) proves the
 * command itself (EARS-17). This proves what the operator does and sees: the
 * bar offers the cancel action beside the forward one on a draft / published
 * event; pressing it enters the EARS-16 inline confirm with the no-return line,
 * a required category select and an optional public text with its character
 * limit; the confirm stays disabled — and nothing is sent — until a category is
 * picked; «Отмена» and Esc return the bar; a confirmed cancel sends exactly one
 * `CancelEvent` carrying the category and the text, every field and button of
 * the confirm is disabled while it is in flight, and the cancelled page then
 * shows the graph ending on «Отменено», no edit or stream form, and the
 * cancellation read-only.
 *
 * `E2E_SHOT_DIR` opts into the render evidence the PR body cites (desktop +
 * 390 px, both palettes). Unset, the spec still asserts.
 *
 * Dev-stand-gated like every other `apps/admin/e2e` flow spec. Run against a
 * booted admin + api:
 *
 *   E2E_ADMIN_URL=http://localhost:3200 IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… pnpm --filter @ds/admin exec playwright test \
 *     --config=playwright.flows.config.ts e2e/event-cancel.spec.ts
 */
const CANCEL = /\/v1\/admin\/events\/[0-9a-f-]{36}\/cancel$/;

function recordCancels(page: Page): Request[] {
  const sent: Request[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && CANCEL.test(request.url()))
      sent.push(request);
  });
  return sent;
}

async function expectGraph(
  page: Page,
  steps: readonly [string, "past" | "current" | "future"][],
): Promise<void> {
  const graph = page.getByTestId("lifecycle-graph");
  await expect(graph.locator("[data-step-key]")).toHaveCount(steps.length);
  for (const [index, [key, status]] of steps.entries()) {
    const step = graph.locator("[data-step-key]").nth(index);
    await expect(step).toHaveAttribute("data-step-key", key);
    await expect(step).toHaveAttribute("data-step-status", status);
  }
}

test.describe("007 EARS-18 — «Отменить мероприятие» in the live admin", () => {
  test("007 EARS-18: the cancel confirm refuses to send without a category; «Отмена» and Esc return the bar and send nothing", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await signInAsAdmin(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const sent = recordCancels(page);
    await createDraftEvent(page, `Отменяемый черновик ${Date.now()}`);

    // Beside the forward action, in the bar.
    const bar = page.getByTestId("lifecycle-actions");
    await expect(bar.getByRole("button")).toHaveText([
      "Опубликовать",
      "Отменить мероприятие",
    ]);
    await evidenceShot(page, "event-cancel-action");

    await page.getByTestId("action-cancel").click();
    const confirm = page.getByTestId("transition-confirm");
    await expect(confirm.getByTestId("transition-confirm-change")).toHaveText(
      "Статус сменится: Черновик → Отменено.",
    );
    await expect(confirm.getByTestId("transition-confirm-one-way")).toHaveText(
      "Вернуть предыдущий статус будет нельзя.",
    );
    await expect(page.getByTestId("action-publish")).toHaveCount(0);
    const reason = confirm.getByTestId("cancel-reason");
    await expect(reason).toBeFocused();
    await expect(reason).toHaveValue("");
    await expect(reason.locator("option")).toHaveText([
      "Выберите причину",
      "Перенос",
      "Решение партнёра",
      "Спикер",
      "Иное",
    ]);
    const submit = confirm.getByTestId("transition-confirm-submit");
    await expect(submit).toHaveText("Отменить мероприятие");

    // Reject: no category → the confirm is disabled, even with a text typed.
    await confirm.getByTestId("cancel-public-text").fill("Эфир переносится.");
    await expect(confirm.getByTestId("cancel-public-text-count")).toHaveText(
      "17 из 1000 символов",
    );
    await expect(submit).toBeDisabled();
    await submit.click({ force: true });
    await evidenceShot(page, "event-cancel-confirm");
    expect(sent).toHaveLength(0);

    // A picked category enables it; returning to the placeholder disables it again.
    await reason.selectOption("partner");
    await expect(submit).toBeEnabled();
    await reason.selectOption("");
    await expect(submit).toBeDisabled();

    // «Отмена» returns the bar, the focus back on the pressed action.
    await confirm.getByTestId("transition-confirm-cancel").click();
    await expect(confirm).toHaveCount(0);
    await expect(page.getByTestId("action-cancel")).toBeFocused();

    // Esc does the same, and the fields start empty again.
    await page.getByTestId("action-cancel").click();
    await expect(page.getByTestId("cancel-reason")).toHaveValue("");
    await expect(page.getByTestId("cancel-public-text")).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("transition-confirm")).toHaveCount(0);
    await expect(page.getByTestId("action-cancel")).toBeFocused();

    expect(sent).toHaveLength(0);
    await expect(page.getByTestId("state-draft")).toBeVisible();
  });

  test("007 EARS-18: a confirmed cancel of a published event sends one CancelEvent and the page shows the cancelled event read-only", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await signInAsAdmin(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const sent = recordCancels(page);
    await createPublishedEvent(page, `Отменяемое мероприятие ${Date.now()}`);

    await expect(
      page.getByTestId("lifecycle-actions").getByRole("button"),
    ).toHaveText(["Открыть эфир", "Отменить мероприятие"]);
    await page.getByTestId("action-cancel").click();
    const confirm = page.getByTestId("transition-confirm");
    await expect(confirm.getByTestId("transition-confirm-change")).toHaveText(
      "Статус сменится: Опубликовано → Отменено.",
    );
    await confirm.getByTestId("cancel-reason").selectOption("speaker");
    await confirm
      .getByTestId("cancel-public-text")
      .fill("  Спикер заболел, эфир не состоится.  ");
    const answered = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" && CANCEL.test(response.url()),
    );
    // Hold the command in flight: while it is pending the select, the text, the
    // confirm and «Отмена» are all disabled, so nothing can change or resend it.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(CANCEL, async (route) => {
      await held;
      await route.continue();
    });
    await confirm.getByTestId("transition-confirm-submit").click();
    await expect.poll(() => sent.length).toBe(1);
    for (const testId of [
      "cancel-reason",
      "cancel-public-text",
      "transition-confirm-submit",
      "transition-confirm-cancel",
    ]) {
      await expect(confirm.getByTestId(testId), testId).toBeDisabled();
    }
    release();
    expect((await answered).status()).toBe(200);
    await expect(page.getByTestId("state-cancelled")).toBeVisible({
      timeout: 20_000,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.postDataJSON()).toEqual({
      reason: "speaker",
      publicText: "Спикер заболел, эфир не состоится.",
    });

    // The graph runs to the state the event left, then «Отменено», nothing after.
    await expectGraph(page, [
      ["draft", "past"],
      ["published", "past"],
      ["cancelled", "current"],
    ]);
    await expect(
      page
        .getByTestId("lifecycle-graph")
        .locator('[data-step-key="cancelled"]')
        .getByTestId("lifecycle-step-description"),
    ).toHaveText(
      "Мероприятие отменено, записаться нельзя. Опубликованное до своего начала остаётся в «Будущих» и в «Моих событиях» у записавшихся с пометкой «Отменено», его страница открыта и сообщает об отмене, записавшимся приходит письмо. Отменённый черновик нигде не появляется.",
    );
    await expect(page.getByTestId("no-transitions")).toBeVisible();
    await expect(page.getByTestId("lifecycle-actions")).toHaveCount(0);

    // Terminal: no edit and no stream form; the cancellation read-only.
    await expect(page.getByTestId("stream-form")).toHaveCount(0);
    await expect(page.getByTestId("event-form")).toHaveCount(0);
    await expect(page.getByTestId("event-cancellation-reason")).toHaveText(
      "Спикер",
    );
    await expect(page.getByTestId("event-cancellation-text")).toHaveText(
      "Спикер заболел, эфир не состоится.",
    );
    await expect(page.getByTestId("event-cancellation-replacement")).toHaveText(
      "Не назначена",
    );
    await evidenceShot(page, "event-cancelled-page");
  });

  test("007 EARS-18: a draft cancelled before it was published shows draft → «Отменено» only", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await signInAsAdmin(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await createDraftEvent(page, `Отменённый черновик ${Date.now()}`);

    await page.getByTestId("action-cancel").click();
    const confirm = page.getByTestId("transition-confirm");
    await confirm.getByTestId("cancel-reason").selectOption("moved");
    await confirm.getByTestId("transition-confirm-submit").click();
    await expect(page.getByTestId("state-cancelled")).toBeVisible({
      timeout: 20_000,
    });
    await expectGraph(page, [
      ["draft", "past"],
      ["cancelled", "current"],
    ]);
    await expect(page.getByTestId("event-cancellation-reason")).toHaveText(
      "Перенос",
    );
    await expect(page.getByTestId("event-cancellation-text")).toHaveText(
      "Не указан",
    );
  });
});
