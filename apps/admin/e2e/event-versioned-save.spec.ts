import {
  addEventSpecialty,
  createDraftEvent,
  publishEvent,
  runLifecycleAction,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { expect, test, type Page } from "@playwright/test";
import { evidenceShot } from "./support/evidence-shot";
import {
  linkExpert,
  openExpertsTab,
  seedExpert,
} from "./support/event-experts";
import { selectRelationshipCombobox } from "./support/relationship-combobox";

/**
 * 007 EARS-25 (#1719, #1720) and 012 EARS-7 (#1978), browser half — what one
 * administrator sees when another one changed the event card meanwhile. The API
 * contract is proven in `apps/api/test/admin/optimistic-concurrency.e2e-spec.ts`;
 * here two tabs of one session play the two administrators.
 *
 * `E2E_SHOT_DIR` opts into the evidence captures. Run against a booted admin +
 * api, as every `playwright.flows.config.ts` spec.
 */
const STALE = "Ничего не сохранено, введённое осталось в форме";
const STREAM_REF = "dQw4w9WgXcQ";

/** The event as the server holds it. */
async function stored(page: Page, id: string) {
  return page.evaluate(async (eventId) => {
    const res = await fetch(`/v1/admin/events/${eventId}`, {
      credentials: "include",
    });
    return (await res.json()) as {
      title: string;
      school: string;
      description: string;
      state: string;
      version: number;
      streamConfig: { provider: string; embedRef: string } | null;
    };
  }, id);
}

async function openEvent(page: Page, id: string): Promise<void> {
  await page.goto(`/events/${id}`);
  await expect(page.getByTestId("event-form")).toBeVisible();
}

/** The other administrator: opens the event in a tab of its own, saves, leaves. */
async function savedElsewhere(
  page: Page,
  id: string,
  field: "title" | "school" | "description",
  value: string,
): Promise<void> {
  const other = await page.context().newPage();
  await openEvent(other, id);
  await other.locator(`#${field}`).fill(value);
  await other.getByTestId("submit-event").click();
  await expect(other.getByTestId("edit-ok")).toBeVisible();
  await other.close();
}

async function saveForm(page: Page): Promise<void> {
  await page.getByTestId("submit-event").click();
}

async function saveStream(page: Page, ref: string): Promise<void> {
  await page.getByTestId("provider").selectOption("youtube");
  await page.getByTestId("embed-ref").fill(ref);
  await page.getByTestId("save-stream").click();
}

test.describe("007 EARS-25 — a save never overwrites another administrator's", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("007 EARS-25: a save from an outdated form is refused in RU, keeps the input, and succeeds after the current data is loaded", async ({
    page,
  }) => {
    const id = await createDraftEvent(
      page,
      `Правка двух админов ${Date.now()}`,
    );
    await openEvent(page, id);
    const mine = `Моё название ${Date.now()}`;
    const theirs = `Описание второго администратора ${Date.now()}`;
    await page.locator("#title").fill(mine);
    await savedElsewhere(page, id, "description", theirs);

    await saveForm(page);
    const refusal = page.getByTestId("edit-error");
    await expect(refusal).toContainText(STALE);
    await expect(refusal).not.toContainText(/PRECONDITION|412|If-Match/);
    await expect(page.getByTestId("edit-ok")).toHaveCount(0);
    await expect(page.locator("#title")).toHaveValue(mine);
    await expect(page.locator("#title")).toBeEnabled();
    expect(await stored(page, id)).toMatchObject({ description: theirs });
    expect((await stored(page, id)).title).not.toBe(mine);
    await evidenceShot(page, "stale-save", { desktopWidth: 1280 });

    // Pressing «Сохранить» again does not push it through.
    await saveForm(page);
    await expect(refusal).toContainText(STALE);
    expect((await stored(page, id)).title).not.toBe(mine);

    await page.getByTestId("edit-reload").click();
    await expect(page.locator("#description")).toHaveValue(theirs);
    await expect(page.locator("#title")).not.toHaveValue(mine);
    await expect(refusal).toHaveCount(0);

    await page.locator("#title").fill(mine);
    await saveForm(page);
    await expect(page.getByTestId("edit-ok")).toBeVisible();
    expect(await stored(page, id)).toMatchObject({
      title: mine,
      description: theirs,
    });
  });

  test("007 EARS-25: a re-read of the page does not turn an outdated form into a current one", async ({
    page,
  }) => {
    const id = await createDraftEvent(page, `Перечитанная ${Date.now()}`);
    await openEvent(page, id);
    const mine = "Моя школа";
    await page.locator("#school").fill(mine);
    const theirs = "Школа второго администратора";
    await savedElsewhere(page, id, "school", theirs);

    // The refused command makes the page re-read the event at its new version.
    await runLifecycleAction(page, "action-publish");
    await expect(page.getByTestId("transition-error")).toBeVisible();
    await expect(page.locator("#school")).toHaveValue(mine);

    await saveForm(page);
    await expect(page.getByTestId("edit-error")).toContainText(STALE);
    expect((await stored(page, id)).school).toBe(theirs);
  });

  test("007 EARS-25: an untouched form follows another administrator's save and is saved from there", async ({
    page,
  }) => {
    const id = await createDraftEvent(page, `Нетронутая ${Date.now()}`);
    await openEvent(page, id);
    const theirs = "Школа второго администратора";
    await savedElsewhere(page, id, "school", theirs);
    await runLifecycleAction(page, "action-publish");
    await expect(page.locator("#school")).toHaveValue(theirs);

    await page.locator("#description").fill("Описание поверх чужой правки");
    await saveForm(page);
    await expect(page.getByTestId("edit-ok")).toBeVisible();
    expect(await stored(page, id)).toMatchObject({
      school: theirs,
      description: "Описание поверх чужой правки",
    });
  });

  test("007 EARS-25: this tab's own writes do not make its open edit stale, a foreign one between them does", async ({
    page,
  }) => {
    const id = await createDraftEvent(page, `Свои записи ${Date.now()}`);
    await openEvent(page, id);
    const first = `Название под правкой ${Date.now()}`;
    await page.locator("#title").fill(first);

    // The stream and two lifecycle commands move the version under the edit.
    await saveStream(page, STREAM_REF);
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    await publishEvent(page);
    await expect(page.locator("#title")).toHaveValue(first);
    await saveForm(page);
    await expect(page.getByTestId("edit-ok")).toBeVisible();
    expect((await stored(page, id)).title).toBe(first);

    // The saved form is the new baseline: a second save and the stream follow.
    await page.locator("#title").fill(`${first} — 2`);
    await saveForm(page);
    await expect(page.locator("h1")).toHaveText(`${first} — 2`);
    await saveStream(page, "9bZkp7q19f0");
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    expect((await stored(page, id)).streamConfig?.embedRef).toBe("9bZkp7q19f0");

    // The readiness date of «Записи» is a write of the same event.
    await page.getByTestId("tab-recordings").click();
    await page.getByTestId("recording-expected-by-input").fill("2030-10-01");
    await page.getByTestId("recording-expected-by-save").click();
    await expect(page.getByTestId("recordings-notice")).toBeVisible();
    await page.getByTestId("tab-main").click();
    await page.locator("#title").fill(`${first} — 3`);
    await saveForm(page);
    await expect(page.locator("h1")).toHaveText(`${first} — 3`);

    // Foreign save, then an own command on the re-read version: the edit begun
    // before both is still refused.
    await page.locator("#title").fill(`${first} — 4`);
    await savedElsewhere(page, id, "description", "Чужая правка между своими");
    await runLifecycleAction(page, "action-open");
    await expect(page.getByTestId("transition-error")).toBeVisible();
    await runLifecycleAction(page, "action-open");
    await expect(page.getByTestId("state-live")).toBeVisible();
    await saveForm(page);
    await expect(page.getByTestId("edit-error")).toContainText(STALE);
    expect(await stored(page, id)).toMatchObject({
      title: `${first} — 3`,
      description: "Чужая правка между своими",
    });
  });

  test("007 EARS-25: the stream form refuses an outdated save the same way and loads the current data", async ({
    page,
  }) => {
    const id = await createDraftEvent(page, `Трансляция двух ${Date.now()}`);
    await openEvent(page, id);
    await page.getByTestId("provider").selectOption("youtube");
    await page.getByTestId("embed-ref").fill(STREAM_REF);

    const other = await page.context().newPage();
    await openEvent(other, id);
    await saveStream(other, "9bZkp7q19f0");
    await expect(other.getByTestId("stream-ok")).toBeVisible();
    await other.close();

    await page.getByTestId("save-stream").click();
    await expect(page.getByTestId("stream-error")).toContainText(STALE);
    await expect(page.getByTestId("embed-ref")).toHaveValue(STREAM_REF);
    expect((await stored(page, id)).streamConfig?.embedRef).toBe("9bZkp7q19f0");
    await evidenceShot(page, "stale-stream", { desktopWidth: 1280 });

    await page.getByTestId("stream-reload").click();
    await expect(page.getByTestId("embed-ref")).toHaveValue("9bZkp7q19f0");
    await page.getByTestId("embed-ref").fill(STREAM_REF);
    await page.getByTestId("save-stream").click();
    await expect(page.getByTestId("stream-ok")).toBeVisible();
  });

  test("007 EARS-25: a save the server answers 428 reads as the same refusal, and a failed reload keeps the input", async ({
    page,
  }) => {
    const id = await createDraftEvent(page, `Без версии ${Date.now()}`);
    await openEvent(page, id);
    await page.route(`**/v1/admin/events/${id}`, async (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.abort();
      const headers = await request.allHeaders();
      delete headers["if-match"];
      return route.continue({ headers });
    });
    await page.locator("#title").fill("Название без версии");
    await saveForm(page);
    await expect(page.getByTestId("edit-error")).toContainText(STALE);

    await page.getByTestId("edit-reload").click();
    await expect(page.getByTestId("edit-error")).toContainText(
      "Не удалось загрузить текущие данные",
    );
    await expect(page.locator("#title")).toHaveValue("Название без версии");
    await page.unroute(`**/v1/admin/events/${id}`);
    await page.getByTestId("edit-reload").click();
    await expect(page.locator("#title")).not.toHaveValue("Название без версии");
  });

  /** Two presses in one task, before the button can render as loading. */
  async function pressTwice(page: Page, testId: string): Promise<void> {
    await page.getByTestId(testId).evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  }

  /** The writes the page sends to the event from now on, in order. */
  function writesOf(page: Page, id: string): string[] {
    const writes: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (
        ["PATCH", "PUT"].includes(request.method()) &&
        pathname.startsWith(`/v1/admin/events/${id}`)
      )
        writes.push(`${request.method()} ${pathname.split(id)[1]}`);
    });
    return writes;
  }

  test("007 EARS-25: two presses that arrive together send one write in each form and read as saved", async ({
    page,
  }) => {
    const id = await createDraftEvent(page, `Два нажатия ${Date.now()}`);
    await openEvent(page, id);
    const writes = writesOf(page, id);

    const title = `Нажали дважды ${Date.now()}`;
    await page.locator("#title").fill(title);
    await pressTwice(page, "submit-event");
    await expect(page.locator("h1")).toHaveText(title);
    await expect(page.getByTestId("edit-ok")).toBeVisible();
    await expect(page.getByTestId("edit-error")).toHaveCount(0);
    expect(writes).toEqual(["PATCH "]);

    await page.getByTestId("provider").selectOption("youtube");
    await page.getByTestId("embed-ref").fill(STREAM_REF);
    await pressTwice(page, "save-stream");
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    await expect(page.getByTestId("stream-error")).toHaveCount(0);
    expect(writes).toEqual(["PATCH ", "PUT /stream"]);

    await page.getByTestId("tab-recordings").click();
    await page.getByTestId("recording-expected-by-input").fill("2030-10-01");
    await pressTwice(page, "recording-expected-by-save");
    await expect(page.getByTestId("recordings-notice")).toBeVisible();
    await expect(page.getByTestId("recording-expected-by-error")).toHaveCount(
      0,
    );
    expect(writes).toEqual(["PATCH ", "PUT /stream", "PATCH "]);
  });

  test("007 EARS-25: the press after a refusal and after a network error is sent again", async ({
    page,
  }) => {
    const id = await createDraftEvent(page, `Нажать ещё раз ${Date.now()}`);
    await openEvent(page, id);
    const title = `После отказа ${Date.now()}`;
    await page.locator("#title").fill(title);
    await savedElsewhere(page, id, "description", "Чужая правка");
    const writes = writesOf(page, id);

    await pressTwice(page, "submit-event");
    await expect(page.getByTestId("edit-error")).toContainText(STALE);
    expect(writes).toHaveLength(1);
    await saveForm(page);
    await expect.poll(() => writes.length).toBe(2);
    await expect(page.getByTestId("edit-error")).toContainText(STALE);

    await page.getByTestId("edit-reload").click();
    // The load replaces the input, so the next edit starts once it is done.
    await expect(page.getByTestId("edit-error")).toHaveCount(0);
    await expect(page.locator("#description")).toHaveValue("Чужая правка");
    await page.locator("#title").fill(title);
    const failing = `**/v1/admin/events/${id}`;
    await page.route(failing, (route) =>
      route.request().method() === "PATCH" ? route.abort() : route.continue(),
    );
    await pressTwice(page, "submit-event");
    await expect(page.getByTestId("edit-error")).toContainText(
      "Не удалось сохранить изменения",
    );
    expect(writes).toHaveLength(3);
    await page.unroute(failing);
    await saveForm(page);
    await expect(page.getByTestId("edit-ok")).toBeVisible();
    expect(writes).toHaveLength(4);
    expect((await stored(page, id)).title).toBe(title);
  });

  /** The specialty rows of the form, the primary one marked with `*`. */
  async function specialties(page: Page): Promise<string[]> {
    const rows = page.locator('[data-testid^="event-specialty-row-"]');
    return rows.evaluateAll((items) =>
      items.map((item) => {
        const [name] = item.querySelector("span")!.childNodes;
        const primary = item.textContent!.includes("Основная");
        return `${name!.textContent!.trim()}${primary ? "*" : ""}`;
      }),
    );
  }

  test("007 EARS-25: the specialties of an event for doctors are part of the versioned save", async ({
    page,
  }) => {
    const id = await createDraftEvent(
      page,
      `Специальности двух ${Date.now()}`,
      {
        kindTitle: "Вебинар",
        audience: "doctors",
      },
    );
    await openEvent(page, id);
    await addEventSpecialty(page, "Терапия");
    await saveForm(page);
    await expect(page.getByTestId("edit-ok")).toBeVisible();

    // Another administrator changes nothing but the specialties.
    const other = await page.context().newPage();
    await openEvent(other, id);
    await expect.poll(() => specialties(other)).toEqual(["Терапия*"]);
    await addEventSpecialty(other, "Хирургия");
    await saveForm(other);
    await expect(other.getByTestId("edit-ok")).toBeVisible();

    // An untouched form takes them over and saves from there.
    await runLifecycleAction(page, "action-publish");
    await expect
      .poll(() => specialties(page))
      .toEqual(["Терапия*", "Хирургия"]);
    await page.locator("#school").fill("Школа после чужой правки");
    await saveForm(page);
    await expect(page.getByTestId("edit-ok")).toBeVisible();

    // A list under edit is refused as a whole and kept on the screen.
    await openEvent(other, id);
    await expect(other.locator("#school")).toHaveValue(
      "Школа после чужой правки",
    );
    await addEventSpecialty(other, "Неврология");
    await saveForm(other);
    await expect(other.getByTestId("edit-ok")).toBeVisible();
    await other.close();
    await page.getByRole("button", { name: "Убрать: Терапия" }).click();
    await saveForm(page);
    await expect(page.getByTestId("edit-error")).toContainText(STALE);
    expect(await specialties(page)).toEqual(["Хирургия*"]);
    await page.getByTestId("edit-reload").click();
    await expect
      .poll(() => specialties(page))
      .toEqual(["Терапия*", "Хирургия", "Неврология"]);

    // The hidden event shows them as text.
    for (const step of ["publish", "open", "close", "hide"])
      await runLifecycleAction(page, `action-${step}`);
    await expect(
      page.getByTestId("event-facts-specialties").locator("li"),
    ).toHaveText(["Терапия (основная)", "Хирургия", "Неврология"]);
    await evidenceShot(page, "hidden-event-doctors", { desktopWidth: 1280 });
  });

  test("007 EARS-25: «Убрать дату» is disabled while the readiness date is being saved", async ({
    page,
  }) => {
    const id = await createDraftEvent(page, `Убрать дату ${Date.now()}`);
    await openEvent(page, id);
    await page.getByTestId("tab-recordings").click();
    const date = page.getByTestId("recording-expected-by-input");
    const clear = page.getByTestId("recording-expected-by-clear");
    let send = () => {};
    const held = new Promise<void>((resolve) => (send = resolve));
    await page.route(`**/v1/admin/events/${id}`, async (route) => {
      if (route.request().method() === "PATCH") await held;
      await route.continue();
    });
    await date.fill("2030-10-01");
    await page.getByTestId("recording-expected-by-save").click();
    await expect(clear).toBeDisabled();
    await expect(date).toHaveValue("2030-10-01");
    send();
    await expect(page.getByTestId("recordings-notice")).toBeVisible();
    await expect(clear).toBeEnabled();
    await clear.click();
    await expect(date).toHaveValue("");
    await expect(page.getByTestId("recording-expected-by-error")).toHaveCount(
      0,
    );
  });
});

test.describe("007 EARS-25 — a state that allows no edit", () => {
  test("007 EARS-25: a hidden event shows its data read-only with the reason; a form opened before names the state it met", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const title = `Скрытое мероприятие ${Date.now()}`;
    const id = await createDraftEvent(page, title);
    await saveStream(page, STREAM_REF);
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    const early = await page.context().newPage();
    await openEvent(early, id);
    await early.locator("#title").fill("Правка до скрытия");

    await publishEvent(page);
    await runLifecycleAction(page, "action-open");
    // The broadcast is on air: its data and its stream are still edited (EARS-32).
    await expect(page.getByTestId("stream-form")).toBeVisible();
    await expect(page.getByTestId("event-form")).toBeVisible();
    await runLifecycleAction(page, "action-close");
    await expect(page.getByTestId("stream-form")).toHaveCount(0);
    await expect(page.getByTestId("stream-read-only")).toContainText(
      STREAM_REF,
    );
    await expect(page.getByTestId("event-form")).toBeVisible();
    await runLifecycleAction(page, "action-hide");
    await expect(page.getByTestId("state-hidden")).toBeVisible();

    const facts = page.getByTestId("event-read-only");
    await expect(facts).toContainText("Мероприятие скрыто");
    await expect(facts).toContainText(title);
    await expect(facts).toContainText("Москва, тестовая площадка");
    await expect(page.getByTestId("event-form")).toHaveCount(0);
    await expect(page.getByTestId("submit-event")).toHaveCount(0);
    await expect(page.getByTestId("stream-form")).toHaveCount(0);
    await evidenceShot(page, "hidden-event", { desktopWidth: 1280 });

    await saveForm(early);
    await expect(early.getByTestId("edit-error")).toContainText("«Скрыто»");
    // The page re-reads the event by itself; the input and the reason stay.
    await expect(early.getByTestId("state-hidden")).toBeVisible();
    await expect(early.locator("#title")).toHaveValue("Правка до скрытия");
    await expect(early.getByTestId("edit-error")).toBeVisible();
    await evidenceShot(early, "hidden-meanwhile", { desktopWidth: 1280 });
    await early.getByTestId("edit-reload").click();
    await expect(early.getByTestId("event-read-only")).toContainText(title);
    await expect(early.getByTestId("event-form")).toHaveCount(0);
    expect((await stored(page, id)).title).toBe(title);
  });

  /** The other administrator takes a draft event through to `to`. */
  async function movedElsewhere(
    page: Page,
    id: string,
    to: "ended" | "hidden",
  ): Promise<void> {
    const other = await page.context().newPage();
    await openEvent(other, id);
    await publishEvent(other);
    await runLifecycleAction(other, "action-open");
    await runLifecycleAction(other, "action-close");
    if (to === "hidden") await runLifecycleAction(other, "action-hide");
    await expect(other.getByTestId(`state-${to}`)).toBeVisible();
    await other.close();
  }

  test("007 EARS-25: a readiness date refused because the event was hidden stays on the screen with the reason, also after a second failed press", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const id = await createDraftEvent(page, `Дата готовности ${Date.now()}`);
    await openEvent(page, id);
    await page.getByTestId("tab-recordings").click();
    const date = page.getByTestId("recording-expected-by-input");
    await date.fill("2030-10-01");
    await movedElsewhere(page, id, "hidden");

    await page.getByTestId("recording-expected-by-save").click();
    const refusal = page.getByTestId("recording-expected-by-error");
    await expect(refusal).toContainText("Ничего не сохранено");
    await expect(refusal).toContainText("«Скрыто»");
    // The page has re-read the event by now; the date and the reason stay.
    await expect(page.getByTestId("state-hidden")).toBeVisible();
    await expect(date).toHaveValue("2030-10-01");
    await expect(refusal).toContainText("«Скрыто»");
    // The whole tab names one state, not the one the list was first read at.
    const panel = page.getByRole("tabpanel");
    await expect(panel).toContainText("Сейчас статус мероприятия — «Скрыто»");
    await expect(panel).not.toContainText("«Черновик»");
    await evidenceShot(page, "readiness-date-refused", { desktopWidth: 1280 });

    await page.route(`**/v1/admin/events/${id}`, (route) =>
      route.request().method() === "PATCH" ? route.abort() : route.continue(),
    );
    await page.getByTestId("recording-expected-by-save").click();
    await expect(refusal).toContainText("Не удалось сохранить дату готовности");
    await expect(date).toHaveValue("2030-10-01");
    await page.unroute(`**/v1/admin/events/${id}`);
    await page.getByTestId("recording-expected-by-save").click();
    await expect(refusal).toContainText("«Скрыто»");
    await page.getByTestId("recording-expected-by-reload").click();
    await expect(
      page.getByTestId("recording-expected-by-read-only"),
    ).toBeVisible();
    await expect(date).toHaveCount(0);
  });

  test("007 EARS-25: a stream config under edit survives the re-read that finds the event ended, and says why it cannot be saved", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const id = await createDraftEvent(
      page,
      `Трансляция под правкой ${Date.now()}`,
    );
    await openEvent(page, id);
    await page.getByTestId("provider").selectOption("youtube");
    await page.getByTestId("embed-ref").fill(STREAM_REF);
    await movedElsewhere(page, id, "ended");

    // The refused command makes the page re-read the event.
    await runLifecycleAction(page, "action-publish");
    await expect(page.getByTestId("state-ended")).toBeVisible();
    await expect(page.getByTestId("embed-ref")).toHaveValue(STREAM_REF);
    await expect(page.getByTestId("stream-closed")).toContainText(
      "«Завершено»",
    );
    await evidenceShot(page, "closed-before-press", { desktopWidth: 1280 });

    await page.getByTestId("save-stream").click();
    await expect(page.getByTestId("stream-error")).toContainText("«Завершено»");
    await expect(page.getByTestId("embed-ref")).toHaveValue(STREAM_REF);
    expect((await stored(page, id)).streamConfig).toBeNull();
    await page.getByTestId("stream-reload").click();
    await expect(page.getByTestId("stream-read-only")).toBeVisible();
    await expect(page.getByTestId("stream-form")).toHaveCount(0);
  });

  test("007 EARS-25: after a refusal by state a second press that fails otherwise keeps the event form and its input", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const id = await createDraftEvent(page, `Второе нажатие ${Date.now()}`);
    await openEvent(page, id);
    await page.locator("#title").fill("Правка до скрытия");
    await movedElsewhere(page, id, "hidden");
    await saveForm(page);
    await expect(page.getByTestId("edit-error")).toContainText("«Скрыто»");
    await expect(page.getByTestId("state-hidden")).toBeVisible();

    await page.route(`**/v1/admin/events/${id}`, (route) =>
      route.request().method() === "PATCH" ? route.abort() : route.continue(),
    );
    await saveForm(page);
    await expect(page.getByTestId("edit-error")).toContainText(
      "Не удалось сохранить изменения",
    );
    await expect(page.locator("#title")).toHaveValue("Правка до скрытия");
  });
});

test.describe("012 EARS-7 — a refused expert link", () => {
  test("012 EARS-7: a taken position keeps the dialog, the role and the position, names the field, and a corrected one is linked", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now().toString(36);
    const id = await createDraftEvent(page, `Место занято ${stamp}`);
    const [holder, guest, third] = [
      await seedExpert(page, `Первый${stamp}`),
      await seedExpert(page, `Второй${stamp}`),
      await seedExpert(page, `Третий${stamp}`),
    ];
    await linkExpert(page, id, holder.id, 1);
    await openEvent(page, id);
    await openExpertsTab(page);

    await page.getByTestId("event-expert-add").click();
    await selectRelationshipCombobox(
      page,
      "event-expert-combobox",
      guest.name.split(" ")[0]!,
      guest.name,
    );
    const field = (name: string) =>
      page.getByTestId(`event-expert-add-${name}`);
    await field("program-role").selectOption("moderator");
    await field("role").fill("Председатель секции");
    await field("position").fill("1");
    await field("submit").click();

    const dialog = field("dialog");
    await expect(dialog).toContainText("уже занято другим экспертом");
    await expect(field("position")).toHaveAttribute("aria-invalid", "true");
    await expect(field("position")).toBeFocused();
    await expect(field("position")).toHaveValue("1");
    await expect(field("program-role")).toHaveValue("moderator");
    await expect(field("role")).toHaveValue("Председатель секции");
    await expect(page.getByTestId("event-experts-command-error")).toHaveCount(
      0,
    );
    await evidenceShot(page, "position-taken", {
      desktopWidth: 1280,
      fullPage: false,
    });

    // The list behind the dialog re-reads with a link added elsewhere.
    await linkExpert(page, id, third.id, 5);
    await page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );
    await expect(
      page.getByTestId("event-experts-active").locator("section"),
    ).toHaveCount(2);
    await expect(field("role")).toHaveValue("Председатель секции");

    await field("position").fill("2");
    await expect(dialog).not.toContainText("уже занято другим экспертом");
    await field("submit").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("event-experts-notice")).toBeVisible();
    const row = page.locator("section", { hasText: guest.name });
    await expect(row).toContainText("Председатель секции");

    // The same on an edit, and a cancelled edit starts from the stored values.
    await row.getByRole("button", { name: "Изменить" }).click();
    const edit = page.locator(
      '[data-testid^="event-expert-edit-"][role="dialog"]',
    );
    const position = edit.locator('[data-testid$="-position"]');
    await position.fill("1");
    await edit.locator('[data-testid$="-submit"]').click();
    await expect(edit).toContainText("уже занято другим экспертом");
    await expect(position).toHaveValue("1");
    await edit.getByRole("button", { name: "Отмена" }).click();
    await row.getByRole("button", { name: "Изменить" }).click();
    await expect(position).toHaveValue("2");
    await position.fill("3");
    await edit.locator('[data-testid$="-submit"]').click();
    await expect(edit).toHaveCount(0);
    await expect(row).toContainText("3");

    // A refusal about no single field is said in the dialog as well.
    await page.getByTestId("event-expert-add").click();
    await selectRelationshipCombobox(
      page,
      "event-expert-combobox",
      guest.name.split(" ")[0]!,
      guest.name,
    );
    await field("program-role").selectOption("speaker");
    await field("position").fill("9");
    await field("submit").click();
    await expect(field("error")).toContainText("уже привязан к мероприятию");
    await expect(field("position")).toHaveValue("9");

    // A refusal that arrives after the dialog was closed is said by the panel.
    let answer = () => {};
    const closed = new Promise<void>((resolve) => (answer = resolve));
    await page.route("**/v1/admin/event-experts", async (route) => {
      await closed;
      await route.continue();
    });
    await field("submit").click();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    answer();
    await expect(page.getByTestId("event-experts-command-error")).toContainText(
      "уже привязан к мероприятию",
    );
  });
});
