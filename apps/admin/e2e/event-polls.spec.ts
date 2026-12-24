import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN_ORIGIN,
  bootstrapDirectorAccount,
  createDraftEvent,
  createPublishedEvent,
  openEventLive,
  runLifecycleAction,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import {
  PollVotes,
  addPoll,
  checkState,
  expectAlignedResults,
  openPollsTab,
  pollCard,
  writeOptions,
} from "./support/event-polls";

/**
 * 052 EARS-1 to EARS-4, EARS-12, EARS-13 — «Опросы» of the event card, driven by
 * a broadcast director against the real admin → api → Postgres → Zitadel chain.
 *
 * Runs in the flows tier (`playwright.flows.config.ts`). ENV SET: `E2E_ADMIN_URL`,
 * `IDP_ISSUER`, `IDP_SERVICE_TOKEN`, `IDP_PROJECT_ID`, and `DATABASE_URL` of the
 * database the api runs on (the votes). The api needs `ROOM_POLLS_ENABLED=true`:
 * without it the card has no «Опросы» tab.
 */
const TEN_LONG = Array.from(
  { length: 10 },
  (_, i) =>
    `${i + 1}. Назначить комбинированную терапию, повторить исследование через месяц и направить на консультацию к кардиологу, если улучшения не будет`,
);

test.describe.configure({ mode: "serial" });

test.describe("052 — polls in the event card", () => {
  let page: Page;
  let votes: PollVotes;
  const stamp = Date.now();

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    votes = new PollVotes();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    page = await context.newPage();
    await signInAsAdmin(page, await bootstrapDirectorAccount(ADMIN_ORIGIN));
    await page.waitForURL(/\/events$/);
  });

  test.afterAll(async () => {
    await page?.context().close();
    await votes.dispose();
  });

  /** A live event with its «Опросы» tab open. */
  async function liveEvent(name: string): Promise<string> {
    const id = await createPublishedEvent(page, `Опросы: ${name} ${stamp}`, {
      startsInMs: 5 * 60_000,
    });
    await openEventLive(page);
    await openPollsTab(page, id);
    return id;
  }

  test("052 EARS-1: a director prepares, orders, changes and deletes drafts, with the reasons at the fields", async () => {
    test.setTimeout(300_000);
    const eventId = await createDraftEvent(page, `Опросы: черновики ${stamp}`);
    await openPollsTab(page, eventId);
    await expect(page.getByTestId("event-polls-empty")).toBeVisible();
    await checkState(page, "event-polls-empty");

    // Refused with a reason at each field, nothing sent.
    await page.getByTestId("event-poll-add").click();
    await expect(page.getByTestId("event-poll-question-field")).toBeFocused();
    await writeOptions(page, ["Да", " да", ""]);
    await page.getByTestId("event-poll-save").click();
    await expect(page.getByTestId("event-poll-question-error")).toBeVisible();
    await expect(page.getByTestId("event-poll-option-error-2")).toBeVisible();
    await expect(page.getByTestId("event-poll-option-error-3")).toBeVisible();
    await expect(page.getByTestId("event-poll-option-error-1")).toHaveCount(0);
    await expect(page.getByTestId("event-poll-question-field")).toBeFocused();
    await checkState(page, "event-poll-form");

    await page
      .getByTestId("event-poll-question-field")
      .fill("Как часто вы назначаете холтер?");
    await writeOptions(page, ["Каждый месяц", "Раз в год", "Никогда"]);
    await expect(
      page.getByTestId("event-poll-form").getByRole("alert"),
    ).toHaveCount(0);

    // The order, from the keyboard; the focus stays with the moved option.
    await page.getByTestId("event-poll-option-up-3").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("event-poll-option-2")).toHaveValue(
      "Никогда",
    );
    await expect(page.getByTestId("event-poll-option-up-2")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("event-poll-option-1")).toHaveValue(
      "Никогда",
    );
    // The first option cannot go higher, so the focus goes to its other button.
    await expect(page.getByTestId("event-poll-option-down-1")).toBeFocused();
    await page.getByTestId("event-poll-save").click();

    const card = pollCard(page, "Как часто вы назначаете холтер?");
    const labels = card.getByTestId("event-poll-result");
    await expect(labels).toHaveText(["Никогда", "Каждый месяц", "Раз в год"]);
    await addPoll(page, "Второй опрос", ["Да", "Нет"], "multiple");
    // Before the broadcast there is a reason instead of «Открыть».
    await expect(card.getByTestId("event-poll-not-live")).toBeVisible();
    await expect(page.getByTestId("event-poll-open")).toHaveCount(0);

    await card.getByTestId("event-poll-edit").click();
    await page.getByTestId("event-poll-option-remove-1").click();
    await expect(page.getByTestId("event-poll-option-1")).toBeFocused();
    await page.getByText("Несколько ответов", { exact: true }).first().click();
    await page.getByTestId("event-poll-save").click();
    await expect(labels).toHaveText(["Каждый месяц", "Раз в год"]);
    await expect(card).toContainText("Несколько ответов");

    // Deletion asks first; «Отмена» keeps the draft.
    const second = pollCard(page, "Второй опрос");
    await second.getByTestId("event-poll-delete").click();
    const confirm = page.getByTestId("event-poll-delete-confirm");
    await confirm.getByRole("button", { name: "Отмена" }).click();
    await expect(second).toBeVisible();
    await second.getByTestId("event-poll-delete").click();
    await page.getByTestId("event-poll-delete-submit").click();
    await expect(second).toHaveCount(0);

    // What the server holds, after a reload.
    await openPollsTab(page, eventId);
    await expect(page.getByTestId("event-poll")).toHaveCount(1);
    await expect(labels).toHaveText(["Каждый месяц", "Раз в год"]);
  });

  test("052 EARS-2, EARS-3, EARS-4, EARS-12: opens a poll, sees the votes come in without a reload, is refused a second one by name, closes and opens again", async () => {
    test.setTimeout(300_000);
    // The device's clock is an hour ahead from here on: the time left must
    // come from the server's.
    await page.addInitScript(() => {
      const Real = Date;
      const ahead = () => Real.now() + 3_600_000;
      window.Date = new Proxy(Real, {
        construct: (target, args) =>
          Reflect.construct(target, args.length ? args : [ahead()]),
        get: (target, key) =>
          key === "now" ? ahead : Reflect.get(target, key),
      });
    });
    const eventId = await liveEvent("ход эфира");
    const first = await addPoll(
      page,
      "Первый опрос",
      ["Да", "Нет"],
      "multiple",
    );
    const second = await addPoll(page, "Второй опрос", ["Да", "Нет"]);
    await checkState(page, "event-polls-draft");

    // A wrong duration is refused at its field.
    await second.getByText("Другое время", { exact: true }).click();
    await second.getByTestId("event-poll-duration-minutes").fill("0");
    await second.getByTestId("event-poll-open").click();
    await expect(second.getByTestId("event-poll-duration-error")).toBeVisible();
    await expect(second).toHaveAttribute("data-state", "draft");
    await checkState(page, "event-poll-duration-refused");
    await second.getByText("3 минуты", { exact: true }).click();

    await first.getByTestId("event-poll-open").click();
    await expect(first).toHaveAttribute("data-state", "open");
    await expect(first.getByTestId("event-poll-time")).toHaveText(
      /^Осталось (3:00|2:5\d)$/,
    );
    await expect(first.getByTestId("event-poll-voters")).toHaveText(
      "Пока никто не проголосовал",
    );

    await votes.cast(first, 0);
    await expect(first.getByTestId("event-poll-voters")).toHaveText(
      "Проголосовал 1 человек",
      { timeout: 6_000 },
    );
    await votes.cast(first, 0, 1);
    await votes.cast(first, 0);
    await expect(first.getByTestId("event-poll-result")).toHaveText(
      [/Да\s*100%\s*3 голоса/, /Нет\s*33%\s*1 голос$/],
      { timeout: 6_000 },
    );
    await checkState(page, "event-poll-open");

    await second.getByText("Другое время", { exact: true }).click();
    await second.getByTestId("event-poll-duration-minutes").fill("22");
    await expect(second).toContainText("минуты");
    await second.getByTestId("event-poll-open").click();
    await expect(second.getByTestId("event-poll-refusal")).toContainText(
      "«Первый опрос»",
    );
    await expect(second).toHaveAttribute("data-state", "draft");
    await expect(first).toHaveAttribute("data-state", "open");
    await checkState(page, "event-poll-refused");

    await first.getByTestId("event-poll-close").click();
    await expect(first).toHaveAttribute("data-state", "closed");
    await expect(first.getByTestId("event-poll-closed-by")).toContainText(
      "Закрыт вручную",
    );
    await expect(first.getByTestId("event-poll-edit")).toHaveCount(0);
    await expect(first.getByTestId("event-poll-delete")).toHaveCount(0);
    // The advice to close it is gone with it.
    await expect(second.getByTestId("event-poll-refusal")).toHaveCount(0);
    await second.getByText("3 минуты", { exact: true }).click();
    await checkState(page, "event-poll-reopen");

    await first.getByText("Без ограничения", { exact: true }).click();
    await first.getByTestId("event-poll-open").click();
    await expect(first.getByTestId("event-poll-time")).toHaveText(
      "Без ограничения",
    );
    await expect(first.getByTestId("event-poll-voters")).toHaveText(
      "Проголосовали 3 человека",
    );

    // The reads fail under an open poll: the last numbers stay, with a notice;
    // the first read that succeeds takes the notice away.
    const polls = `**/v1/admin/events/${eventId}/polls`;
    await page.route(polls, (route) => route.abort());
    await votes.cast(first, 1);
    await expect(page.getByTestId("event-polls-stale")).toBeVisible({
      timeout: 20_000,
    });
    await expect(first).toHaveAttribute("data-state", "open");
    await expect(first.getByTestId("event-poll-voters")).toHaveText(
      "Проголосовали 3 человека",
    );
    await checkState(page, "event-polls-stale");
    await page.unroute(polls);
    await expect(first.getByTestId("event-poll-voters")).toHaveText(
      "Проголосовали 4 человека",
      { timeout: 20_000 },
    );
    await expect(page.getByTestId("event-polls-stale")).toHaveCount(0);

    await first.getByTestId("event-poll-close").click();
    await expect(first).toHaveAttribute("data-state", "closed");
  });

  test("052 EARS-12: a read every 3 seconds keeps the focus, the text being typed and an open confirmation; none is made with nothing open", async () => {
    test.setTimeout(300_000);
    const eventId = await liveEvent("обновление");
    const open = await addPoll(page, "Открытый", ["Да", "Нет"]);
    const draft = await addPoll(page, "Черновик", ["Да", "Нет"]);
    let reads = 0;
    let inFlight = 0;
    let overlapped = false;
    const isRead = (url: string, method: string) =>
      method === "GET" && url.endsWith(`/events/${eventId}/polls`);
    page.on("request", (r) => {
      if (!isRead(r.url(), r.method())) return;
      reads += 1;
      overlapped ||= inFlight > 0;
      inFlight += 1;
    });
    const settled = (r: { url(): string; method(): string }) => {
      if (isRead(r.url(), r.method())) inFlight -= 1;
    };
    page.on("requestfinished", settled);
    page.on("requestfailed", settled);

    await page.waitForTimeout(7_000);
    expect(reads, "reads with drafts only").toBe(0);

    await open.getByTestId("event-poll-open").click();
    await expect(open).toHaveAttribute("data-state", "open");
    await draft.getByTestId("event-poll-edit").click();
    const option = page.getByTestId("event-poll-option-2");
    await option.fill("Начал писать");
    await votes.cast(open, 0);
    await expect(open.getByTestId("event-poll-voters")).toHaveText(
      "Проголосовал 1 человек",
    );
    await expect(option).toBeFocused();
    await page.keyboard.type(" и дописал");
    await expect(option).toHaveValue("Начал писать и дописал");
    await page.getByTestId("event-poll-save").click();
    await expect(draft).toBeVisible();

    await draft.getByTestId("event-poll-delete").click();
    const confirm = page.getByTestId("event-poll-delete-confirm");
    const cancel = confirm.getByRole("button", { name: "Отмена" });
    await expect(cancel).toBeFocused();
    await votes.cast(open, 0);
    // The dialog hides the page behind it from assistive technology only.
    await expect(open.getByTestId("event-poll-voters")).toHaveText(
      "Проголосовали 2 человека",
    );
    await expect(cancel).toBeFocused();
    await cancel.click();

    await open.getByTestId("event-poll-close").click();
    await expect(open).toHaveAttribute("data-state", "closed");
    const atClose = reads;
    await page.waitForTimeout(4_000);
    expect(reads, "one more read after the closing").toBe(atClose + 1);
    await page.waitForTimeout(4_000);
    expect(reads, "and no other").toBe(atClose + 1);
    expect(overlapped, "overlapping reads").toBe(false);

    // Another member of staff opens the draft while it is being changed here.
    await draft.getByTestId("event-poll-edit").click();
    const other = await page.context().newPage();
    await openPollsTab(other, eventId);
    await pollCard(other, "Черновик").getByTestId("event-poll-open").click();
    await expect(pollCard(other, "Черновик")).toHaveAttribute(
      "data-state",
      "open",
    );
    await page.getByTestId("event-poll-save").click();
    await expect(draft.getByTestId("event-poll-refusal")).toHaveAttribute(
      "data-reason",
      "poll-not-draft",
    );
    await expect(draft).toHaveAttribute("data-state", "open");

    // And ends the broadcast: this card learns it from the polls alone.
    await other.goto(`/events/${eventId}`);
    await runLifecycleAction(other, "action-close");
    await expect(draft.getByTestId("event-poll-closed-by")).toContainText(
      "Закрыт вместе с эфиром",
    );
    await expect(page.getByTestId("state-ended")).toBeVisible();
    await expect(page.getByTestId("event-poll-open")).toHaveCount(0);
    await other.close();
  });

  test("052 EARS-2, EARS-4, EARS-12: closes by the deadline and with the broadcast, refuses to open outside it, and keeps the results on the ended event", async () => {
    test.setTimeout(300_000);
    const eventId = await liveEvent("завершение");
    const long = await addPoll(
      page,
      "Ваша тактика в этом случае?",
      TEN_LONG,
      "multiple",
    );
    const silent = await addPoll(page, "Опрос без ответов", ["Да", "Нет"]);
    const left = await addPoll(page, "Не успели открыть", ["Да", "Нет"]);

    await long.getByTestId("event-poll-open").click();
    await expect(long).toHaveAttribute("data-state", "open");
    // One, two and three digits, and the three forms of «голос».
    await votes.castMany(long, 109, 0);
    await votes.castMany(long, 1, 0, 1);
    await votes.castMany(long, 3, 0, 5);
    await votes.castMany(long, 12, 0, 9);
    await votes.deadlineIn(long, 5);
    await expect(long.getByTestId("event-poll-closed-by")).toContainText(
      "Закрыт по времени",
      { timeout: 15_000 },
    );
    await expect(long.getByTestId("event-poll-voters")).toHaveText(
      "Проголосовали 125 человек",
    );

    await silent.getByTestId("event-poll-open").click();
    await expect(silent).toHaveAttribute("data-state", "open");
    await page.getByTestId("tab-main").click();
    await runLifecycleAction(page, "action-close");
    await expect(page.getByTestId("state-ended")).toBeVisible();
    await page.getByTestId("tab-polls").click();
    await expect(silent.getByTestId("event-poll-closed-by")).toContainText(
      "Закрыт вместе с эфиром",
    );
    await expect(silent.getByTestId("event-poll-voters")).toHaveText(
      "Ответов нет",
    );
    await expect(left.getByTestId("event-poll-not-live")).toBeVisible();

    await openPollsTab(page, eventId);
    await expect(long.getByTestId("event-poll-result").first()).toHaveText(
      /100%\s*125 голосов$/,
    );
    await expectAlignedResults(page, long);
    await expect(page.getByTestId("event-polls-description")).toHaveText(
      "Опросы этого мероприятия и их результаты.",
    );
    await expect(page.getByTestId("event-poll-open")).toHaveCount(0);
    await expect(page.getByTestId("event-poll-add")).toHaveCount(0);
    await checkState(page, "event-polls-closed");

    // A page that still shows the event as live is refused by the server.
    const stale = await liveEvent("устаревшая страница");
    const card = await addPoll(page, "Опоздавший", ["Да", "Нет"]);
    const other = await page.context().newPage();
    await other.goto(`/events/${stale}`);
    await runLifecycleAction(other, "action-close");
    await other.close();
    await card.getByTestId("event-poll-open").click();
    await expect(card.getByTestId("event-poll-refusal")).toContainText(
      "только во время эфира",
    );
    await expect(card).toHaveAttribute("data-state", "draft");
    await expect(page.getByTestId("state-ended")).toBeVisible();

    // An event that ended without polls promises none.
    await liveEvent("без опросов");
    await page.getByTestId("tab-main").click();
    await runLifecycleAction(page, "action-close");
    await expect(page.getByTestId("state-ended")).toBeVisible();
    await page.getByTestId("tab-polls").click();
    await expect(page.getByTestId("event-polls-empty")).toBeVisible();
    await expect(page.getByTestId("event-polls-description")).toHaveCount(0);
    await expect(page.getByTestId("event-poll-add")).toHaveCount(0);
  });

  test("052 EARS-14: no tab with the switch off or a refused read; a read that fails later keeps the last data", async () => {
    test.setTimeout(300_000);
    const eventId = await createDraftEvent(page, `Опросы: выключены ${stamp}`);
    await openPollsTab(page, eventId);
    const card = await addPoll(page, "Остаётся на экране", ["Да", "Нет"]);
    const polls = `**/v1/admin/events/${eventId}/polls`;

    // A failed read after a command.
    await page.route(polls, (route) =>
      route.fulfill({ status: 500, body: "{}" }),
    );
    await page.getByTestId("tab-main").click();
    await page.getByTestId("tab-polls").click();
    await expect(page.getByTestId("event-polls-stale")).toBeVisible();
    await expect(card).toBeVisible();

    // The first read refused: the rest of the card works, without an error.
    await page.reload();
    await expect(page.getByTestId("tab-partners")).toBeVisible();
    await page.waitForTimeout(9_000);
    await expect(page.getByTestId("tab-polls")).toHaveCount(0);
    await expect(page.getByTestId("event-form")).toBeVisible();

    // The switch goes off under an open tab, and stays off for a new page.
    await page.unroute(polls);
    await openPollsTab(page, eventId);
    await page.route(polls, (route) =>
      route.fulfill({
        json: {
          enabled: false,
          serverNow: new Date().toISOString(),
          polls: [],
        },
      }),
    );
    await page.getByTestId("tab-main").click();
    await page.getByTestId("tab-polls").click();
    await expect(page.getByTestId("tab-polls")).toHaveCount(0);
    await expect(page.getByTestId("event-form")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("event-form")).toBeVisible();
    await expect(page.getByTestId("tab-polls")).toHaveCount(0);
    await page.unroute(polls);
  });
});
