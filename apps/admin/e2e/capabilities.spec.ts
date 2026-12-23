import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  expect,
  test,
  type BrowserContext,
  type Page,
  type Request,
} from "@playwright/test";
import {
  ADMIN_ORIGIN,
  bootstrapRegistrarAccount,
  bootstrapRulesEditorOnlyAccount,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import {
  PAGE_SIZE,
  answer,
  chips,
  map,
  openIds,
  openSection,
  question,
  search,
  searchField,
  shownIds,
  total,
} from "./support/capabilities";
import { evidenceShot } from "./support/evidence-shot";
import { visible } from "./support/visible";

/**
 * 051 V-5 (#4979) — the variants and refusals of «Что умеет платформа» in the
 * browser; the journeys are `capabilities/steps.ts`. The limited roles that have
 * a screen of their own are driven where that screen is: `congress-registrar-nav`,
 * `congress-submissions` and `director-events`. `E2E_SHOT_DIR` opts into the
 * evidence shots of the section's states.
 */
const REFUSAL = "У этой учётной записи нет доступа к этому разделу.";
const NO_SUCH_QUESTION = "шахматный турнир на Марсе";
const SHOT = { desktopWidth: 1280 } as const;

const contentDir = fileURLToPath(
  new URL("../../../packages/capabilities/content", import.meta.url),
);

interface StoredSource {
  rules?: string[];
  code?: string[];
  issue?: number;
  live_check?: string;
}

function storedSources(): StoredSource[] {
  return readdirSync(contentDir)
    .filter((file) => file !== "topics.json")
    .flatMap((file) =>
      (
        JSON.parse(readFileSync(path.join(contentDir, file), "utf8")) as {
          source: StoredSource;
        }[]
      ).map(({ source }) => source),
    );
}

test.describe("051 EARS-1 — who gets the section", () => {
  for (const [name, bootstrap] of [
    ["a registrar with no event bound", bootstrapRegistrarAccount],
    ["a learning rules editor", bootstrapRulesEditorOnlyAccount],
  ] as const)
    test(`051 EARS-1: ${name} keeps the refusal after sign-in and has this one entry`, async ({
      page,
    }) => {
      await signInAsAdmin(page, await bootstrap(ADMIN_ORIGIN));
      await expect(page.getByTestId("access-refused")).toHaveText(REFUSAL);
      expect(new URL(page.url()).pathname).toBe("/events");
      await expect(page.locator("header nav a")).toHaveText([
        "Что умеет платформа",
      ]);

      await page.getByTestId("nav-capabilities").click();
      await page.waitForURL(/\/capabilities$/);
      await expect(total(page)).toHaveText(`Найдено: ${map.records.length}`);
      await expect(page.getByTestId("access-refused")).toHaveCount(0);
      await evidenceShot(page, "1-nav-limited-role", {
        ...SHOT,
        fullPage: false,
      });

      for (const refused of ["/projects", "/learning"]) {
        await page.goto(refused);
        await expect(page.getByTestId("access-refused")).toHaveText(REFUSAL);
      }
    });

  test("051 EARS-1: a visitor without an admin session is sent to sign in", async ({
    page,
  }) => {
    await page.goto("/capabilities");
    await page.waitForURL(({ pathname }) => pathname === "/login");
    await expect(page.locator("#email")).toBeVisible();
  });
});

test.describe("051 EARS-2…EARS-8 — finding an answer", () => {
  test.describe.configure({ mode: "serial" });
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({
      baseURL: ADMIN_ORIGIN,
      viewport: { width: 1280, height: 900 },
    });
    page = await context.newPage();
    await signInAsAdmin(page);
  });
  test.afterAll(() => context.close());

  test("051 EARS-2 / EARS-7: the second page of the list is kept over a reload", async () => {
    await openSection(page);
    await evidenceShot(page, "2-list", SHOT);
    await page.getByRole("button", { name: "Вперёд" }).click();
    const second = map.records
      .slice(PAGE_SIZE, 2 * PAGE_SIZE)
      .map(({ id }) => id);
    await expect.poll(() => shownIds(page)).toEqual(second);
    expect(new URL(page.url()).search).toBe("?page=2");
    await page.reload();
    await expect.poll(() => shownIds(page)).toEqual(second);
  });

  test("051 EARS-3 / EARS-7: a record opens and closes, and the address follows it", async () => {
    const record = map.records.find(
      (candidate) =>
        candidate.steps && candidate.warning && candidate.related.length,
    )!;
    await openSection(page, `?topic=${record.topic}`);
    await question(page, record.id).click();
    const shown = answer(page, record.id);
    await expect(shown).toContainText(record.answer);
    await expect(shown.locator("ol > li")).toHaveText(record.steps!);
    await expect(shown.getByRole("note")).toContainText(record.warning!);
    await expect(shown.locator("ul a")).toHaveCount(record.related.length);
    await expect
      .poll(() => new URL(page.url()).searchParams.get("record"))
      .toBe(record.id);
    // The whole page: an answer with its steps is taller than a phone screen.
    await evidenceShot(page, "3-record-open", SHOT);

    await question(page, record.id).click();
    await expect(shown).toHaveCount(0);
    await expect
      .poll(() => new URL(page.url()).search)
      .toBe(`?topic=${record.topic}`);
  });

  test("051 EARS-7: a record opened by hand does not come back with its page", async () => {
    const [first] = map.records;
    await openSection(page);
    await question(page, first!.id).click();
    await expect.poll(() => openIds(page)).toEqual([first!.id]);
    await page.getByRole("button", { name: "Вперёд" }).click();
    await expect(question(page, first!.id)).toHaveCount(0);
    await page.getByRole("button", { name: "Назад" }).click();
    await expect(question(page, first!.id)).toBeVisible();
    expect(new URL(page.url()).search).toBe("");
    expect(await openIds(page)).toEqual([]);
  });

  test("051 EARS-7: a space typed after the search keeps the page and the open record", async () => {
    const asked = "мероприятие";
    const onSecondPage = search(asked)![PAGE_SIZE]!;
    await openSection(page, `?q=${encodeURIComponent(asked)}&page=2`);
    await question(page, onSecondPage.id).click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("record"))
      .toBe(onSecondPage.id);
    const address = page.url();
    await searchField(page).press("End");
    await searchField(page).pressSequentially(" ");
    // Longer than the pause the search waits for.
    await page.waitForTimeout(500);
    expect(page.url()).toBe(address);
    expect(await openIds(page)).toEqual([onSecondPage.id]);
    await expect(searchField(page)).toHaveValue(`${asked} `);
  });

  test("051 EARS-5: what is typed stays whole while the list searches between the words", async () => {
    await openSection(page);
    const asked = "как отменить мероприятие";
    for (const word of asked.split(/(?<= )/)) {
      await searchField(page).pressSequentially(word, { delay: 30 });
      // Longer than the pause the search waits for.
      await page.waitForTimeout(500);
    }
    await expect(searchField(page)).toHaveValue(asked);
    const found = search(asked)!;
    await expect
      .poll(() => shownIds(page))
      .toEqual(found.slice(0, PAGE_SIZE).map(({ id }) => id));
    expect(await openIds(page)).toEqual([found[0]!.id]);
    await evidenceShot(page, "4-search-results", SHOT);
  });

  test("051 EARS-3 / EARS-7: a related question the filters hide opens in the full list", async () => {
    const [record, hidden] = map.records
      .flatMap((from) =>
        from.related.map(
          (id) => [from, map.records.find((to) => to.id === id)!] as const,
        ),
      )
      .find(([from, to]) => from.topic !== to.topic)!;
    await openSection(page, `?topic=${record.topic}&record=${record.id}`);
    await answer(page, record.id)
      .getByTestId(`capability-related-${hidden.id}`)
      .click();
    await expect(question(page, hidden.id)).toBeInViewport();
    await expect(question(page, hidden.id)).toBeFocused();
    expect(await openIds(page)).toEqual([hidden.id]);
    await expect(total(page)).toHaveText(`Найдено: ${map.records.length}`);
    await expect(chips(page)).toHaveCount(0);
  });

  test("051 EARS-7: an unknown value in the link is dropped alone", async () => {
    const { topic } = map.records[0]!;
    await openSection(page, `?topic=${topic}&status=retired`);
    const known = map.records.filter((record) => record.topic === topic);
    await expect(total(page)).toHaveText(`Найдено: ${known.length}`);
    await expect(chips(page)).toHaveCount(1);
    await expect(page.getByLabel("Статус")).toHaveValue("");
  });

  test("051 EARS-6: the filters stand as chips, removable alone and together with the search", async () => {
    await openSection(page, "?q=эфир&status=works&place=admin");
    await expect(chips(page)).toHaveCount(3);
    await evidenceShot(page, "5-filters-applied", SHOT);
    await chips(page).filter({ hasText: "Где" }).click();
    await expect(chips(page)).toHaveCount(2);
    await expect(searchField(page)).toHaveValue("эфир");
    await page.getByRole("button", { name: "Сбросить всё" }).first().click();
    await expect(chips(page)).toHaveCount(0);
    await expect(searchField(page)).toHaveValue("");
    await expect(total(page)).toHaveText(`Найдено: ${map.records.length}`);
    expect(new URL(page.url()).search).toBe("");
  });

  test("051 EARS-8: filters that hide the answers are named as the reason", async () => {
    const asked = "скрыть прошедший эфир";
    const answers = search(asked)!;
    // A topic none of the answers belongs to, whatever their states are.
    const other = map.records.find(({ topic }) =>
      answers.every((found) => found.topic !== topic),
    )!;
    await openSection(page, `?q=${encodeURIComponent(asked)}`);
    await page.getByLabel("Тема").selectOption({ label: other.topicTitle });
    await expect(
      visible(page.getByText("Ответы есть, но их скрывают фильтры")),
    ).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: "Скопировать вопрос" }),
    ).toHaveCount(0);
    await evidenceShot(page, "7-hidden-by-filters", SHOT);
    await page.getByRole("button", { name: "Убрать фильтры" }).click();
    await expect(total(page)).toHaveText(`Найдено: ${answers.length}`);
    await expect(searchField(page)).toHaveValue(asked);
  });

  test("051 EARS-8: a question that could not be copied is said so and stays selectable", async () => {
    await openSection(page);
    await searchField(page).fill(NO_SUCH_QUESTION);
    const copy = page.getByRole("button", { name: "Скопировать вопрос" });
    await expect(copy).toBeVisible();
    await evidenceShot(page, "6-no-answer", SHOT);

    // The browser refuses the clipboard, as it does for a denied permission.
    await page.evaluate(() => {
      navigator.clipboard.writeText = () =>
        Promise.reject(new DOMException("denied", "NotAllowedError"));
    });
    await copy.click();
    await expect(
      visible(page.getByText(/^Не получилось скопировать\./)),
    ).toHaveCount(1);
    // The table and the phone cards each hold the button and its message.
    await evidenceShot(page, "6-copy-failed", {
      ...SHOT,
      prepare: () => copy.click(),
    });
    const asked = visible(page.getByTestId("capabilities-asked"));
    await expect(asked).toHaveText(NO_SUCH_QUESTION);
    await asked.click();
    expect(await page.evaluate(() => String(getSelection()))).toBe(
      NO_SUCH_QUESTION,
    );
  });

  test("051 EARS-3: neither the page nor its files carry the sources of the records", async () => {
    const files = new Set<string>();
    const collect = (request: Request) => {
      if (["document", "script", "fetch"].includes(request.resourceType()))
        files.add(request.url());
    };
    page.on("request", collect);
    const record = map.records[0]!;
    await openSection(page, `?record=${record.id}`);
    await expect(answer(page, record.id)).toBeVisible();
    await page.waitForLoadState("networkidle");
    page.off("request", collect);
    // Read again by address: a body of the page before this one is gone.
    const received = [await page.content()];
    for (const file of files)
      received.push(await (await page.request.get(file)).text());
    // The records themselves came, so an empty catch cannot pass.
    expect(received.some((text) => text.includes(record.question))).toBe(true);

    const leaked = storedSources().flatMap((source) =>
      [
        ...(source.code ?? []),
        ...(source.rules ?? []),
        ...(source.live_check ? [source.live_check] : []),
        ...(source.issue ? [`#${source.issue}`] : []),
      ].filter((text) => received.some((body) => body.includes(text))),
    );
    expect(leaked).toEqual([]);
  });
});
