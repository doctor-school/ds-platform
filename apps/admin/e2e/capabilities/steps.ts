import {
  ADMIN_ORIGIN,
  bootstrapRegistrarAccount,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { expect, type Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import {
  PAGE_SIZE,
  answer,
  chips,
  map,
  openIds,
  openSection,
  question,
  recordOf,
  search,
  searchField,
  shownIds,
  stateLabel,
  total,
} from "../support/capabilities";
import { bindRegistrarToEvent } from "../support/event-grants";
import { test, type AdminWorld } from "../support/fixtures";
import { visible } from "../support/visible";

/** 051 V-5 (#4979) — the `@journey` scenarios of «Что умеет платформа». */
const { Given, When, Then } = createBdd(test);

/** The 2027 congress of the stand's seed (`pnpm --filter @ds/api seed:events`). */
const CONGRESS_SLUG = "seed-044-congress";
const NO_SUCH_QUESTION = "шахматный турнир на Марсе";

const state = (world: AdminWorld) => (world.capabilities ??= {});

/** What a second person must see to see «the same view». */
async function viewOf(page: Page) {
  await expect(total(page)).toBeVisible();
  return {
    query: new URL(page.url()).search,
    asked: await searchField(page).inputValue(),
    total: await total(page).textContent(),
    shown: await shownIds(page),
    open: await openIds(page),
  };
}

Given(
  "a registrar bound to the 2027 congress event is signed in to the admin",
  async ({ page }) => {
    const registrar = await bootstrapRegistrarAccount(ADMIN_ORIGIN);
    await bindRegistrarToEvent(registrar.email, CONGRESS_SLUG);
    await signInAsAdmin(page, registrar);
  },
);

Given(
  "a platform administrator is signed in to the admin",
  async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: new URL(ADMIN_ORIGIN).origin,
    });
    await signInAsAdmin(page);
  },
);

Then(
  "the shell lands on the congress event's roster showing {string}",
  async ({ page }, heading: string) => {
    await page.waitForURL(/\/events\/[^/]+\/roster$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
  },
);

Then(
  "the last entry of the admin navigation is «Что умеет платформа»",
  async ({ page }) => {
    await expect(page.locator("header nav a").last()).toHaveText(
      "Что умеет платформа",
    );
  },
);

When("the registrar chooses «Что умеет платформа»", async ({ page }) => {
  await page.getByTestId("nav-capabilities").click();
});

Then(
  "the shell lands on {string} showing {string}",
  async ({ page }, path: string, heading: string) => {
    await page.waitForURL(({ pathname }) => pathname === path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(page.getByTestId("access-refused")).toHaveCount(0);
  },
);

When("the registrar types {string}", async ({ page, world }, asked: string) => {
  state(world).asked = asked;
  // The page's own reads of its first load are over before the typing begins.
  await page.waitForLoadState("networkidle");
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  state(world).requests = requests;
  await searchField(page).pressSequentially(asked, { delay: 40 });
});

Then(
  "the best answer stands first and is open, with its state, places and numbered steps",
  async ({ page, world }) => {
    const best = search(state(world).asked!)![0]!;
    // Not a letter is lost to a search that runs between two of them.
    await expect(searchField(page)).toHaveValue(state(world).asked!);
    await expect.poll(async () => (await shownIds(page))[0]).toBe(best.id);
    expect(await openIds(page)).toEqual([best.id]);

    const row = visible(page.locator("tbody tr")).first();
    await expect(row).toContainText(stateLabel(best.state));
    for (const place of best.places)
      await expect(row).toContainText(place.label);
    const shown = answer(page, best.id);
    await expect(shown).toContainText(best.answer);
    expect(best.steps?.length, "the record has steps").toBeGreaterThan(1);
    await expect(shown.locator("ol > li")).toHaveText(best.steps!);
  },
);

Then(
  "no request to a server was sent while typing",
  async ({ page, world }) => {
    // Longer than the pause after which the text is searched for.
    await page.waitForTimeout(1_000);
    expect(state(world).requests).toEqual([]);
  },
);

When(
  "the registrar chooses a related question under the answer",
  async ({ page, world }) => {
    const best = search(state(world).asked!)![0]!;
    state(world).related = best.related[0]!;
    await answer(page, best.id)
      .getByTestId(`capability-related-${best.related[0]}`)
      .click();
  },
);

Then("the record of that question is open", async ({ page, world }) => {
  const related = recordOf(state(world).related!);
  await expect(answer(page, related.id)).toContainText(related.answer);
  await expect(question(page, related.id)).toBeInViewport();
  expect(new URL(page.url()).searchParams.get("record")).toBe(related.id);
});

When("the registrar reloads the page", async ({ page, world }) => {
  const before = await viewOf(page);
  await page.reload();
  await expect(question(page, state(world).related!)).toBeVisible();
  expect(await viewOf(page)).toEqual(before);
});

Then("the same view is shown", async ({ page, world }) => {
  await expect(answer(page, state(world).related!)).toBeVisible();
});

Then(
  "the same link opened by a signed-in platform administrator shows the same view",
  async ({ page, browser, world }) => {
    const context = await browser.newContext({ baseURL: ADMIN_ORIGIN });
    try {
      const colleague = await context.newPage();
      await signInAsAdmin(colleague);
      await colleague.goto(page.url());
      await expect(answer(colleague, state(world).related!)).toBeVisible();
      expect(await viewOf(colleague)).toEqual(await viewOf(page));
    } finally {
      await context.close();
    }
  },
);

When(/^the administrator opens "\/capabilities"$/, async ({ page }) => {
  await openSection(page);
});

Then(
  "the first 25 records are shown in the order of topics, with the number of all records",
  async ({ page }) => {
    await expect
      .poll(() => shownIds(page))
      .toEqual(map.records.slice(0, PAGE_SIZE).map(({ id }) => id));
    await expect(total(page)).toHaveText(`Найдено: ${map.records.length}`);
    expect(await openIds(page)).toEqual([]);
  },
);

Then("the page explains «Нельзя» and «Пока нет»", async ({ page }) => {
  const notice = page.getByTestId("capabilities-notice");
  await expect(notice).toContainText("«Нельзя» значит");
  await expect(notice).toContainText("«Пока нет» значит");
});

When(
  "the administrator picks «В планах» in «Статус» and a topic in «Тема»",
  async ({ page, world }) => {
    const planned = map.records.find(({ state }) => state === "planned");
    if (!planned) throw new Error("the content has no planned record");
    state(world).topic = planned.topic;
    await page
      .getByLabel("Статус")
      .selectOption({ label: stateLabel("planned") });
    await page.getByLabel("Тема").selectOption({ label: planned.topicTitle });
  },
);

/** The state words of the shown rows of the table, as written, not as styled. */
const shownStates = (page: Page) =>
  visible(page.locator("tbody tr td:nth-child(2)")).allTextContents();

Then(
  "only planned records of that topic are shown, and both filters stand as removable chips",
  async ({ page, world }) => {
    const { topic } = state(world);
    const ids = map.records
      .filter((record) => record.state === "planned" && record.topic === topic)
      .map(({ id }) => id);
    await expect.poll(() => shownIds(page)).toEqual(ids.slice(0, PAGE_SIZE));
    for (const shown of await shownStates(page))
      expect(shown).toContain(stateLabel("planned"));
    await expect(chips(page)).toHaveCount(2);
  },
);

When("the administrator removes the topic chip", async ({ page }) => {
  await chips(page).filter({ hasText: "Тема" }).click();
});

Then("planned records of every topic are shown", async ({ page }) => {
  const planned = map.records.filter(({ state }) => state === "planned");
  await expect(total(page)).toHaveText(`Найдено: ${planned.length}`);
  expect(await shownIds(page)).toEqual(
    planned.slice(0, PAGE_SIZE).map(({ id }) => id),
  );
  await expect(chips(page)).toHaveCount(1);
});

When(
  /^the administrator opens "\/capabilities" and types a question no record answers$/,
  async ({ page }) => {
    await openSection(page);
    await searchField(page).fill(NO_SUCH_QUESTION);
  },
);

Then(
  "the page says «Такого ответа пока нет» and that this does not mean the function does not exist",
  async ({ page }) => {
    await expect(visible(page.getByText("Такого ответа пока нет"))).toHaveCount(
      1,
    );
    await expect(
      visible(page.getByText("Это не значит, что такой функции нет.")),
    ).toHaveCount(1);
    await expect(total(page)).toHaveText("Найдено: 0");
  },
);

When("the administrator presses «Скопировать вопрос»", async ({ page }) => {
  await page.getByRole("button", { name: "Скопировать вопрос" }).click();
});

Then(
  "the typed question is in the clipboard and the page confirms it",
  async ({ page }) => {
    await expect(
      visible(page.getByText("Вопрос скопирован. Вставьте его в чат команды.")),
    ).toHaveCount(1);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      NO_SUCH_QUESTION,
    );
  },
);
