import { createDraftEvent, runLifecycleAction } from "@ds/e2e/admin-events";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { test, type AdminWorld } from "../support/fixtures";

/**
 * 007 EARS-15 / EARS-16 (#1749, #1750) — the `@lifecycle-confirm-journey`
 * original of `007-scenarios.feature` on the real Admin: an operator moves a
 * fresh platform event draft → published → live → ended → hidden through the
 * confirmation dialog, cancels once on the way (Esc and «Отмена» both), and
 * every confirm sends exactly ONE command. At every state the lifecycle graph
 * marks the earlier states done, the current one current and the later ones
 * muted, and the hint under it is that state's sentence.
 *
 * The 007 Background steps come from `event-list/steps.ts` (the same runner
 * config binds both files); this file owns only the journey's own steps.
 *
 * `E2E_SHOT_DIR` opts into the render evidence the PR body cites — the graph at
 * desktop + 390px in both palettes, and the open dialog. Unset, it still asserts.
 */
const { Given, When, Then } = createBdd(test);

const SHOT_DIR = process.env.E2E_SHOT_DIR;
const NARROW = { width: 390, height: 844 };
const WIDE = { width: 1440, height: 900 };
const RUTUBE_ID = "0f1e2d3c4b5a69788796a5b4c3d2e1f0";

const ORDER = ["draft", "published", "live", "ended", "hidden"] as const;
type PlatformState = (typeof ORDER)[number];

/** The approved hints (`events.lifecycle.hint.platform.*`, `messages/ru.json`). */
const HINT: Record<PlatformState, string> = {
  draft:
    "Мероприятие видно только в админке — на платформе его никто не видит.",
  published:
    "Мероприятие на платформе: врачи видят анонс и могут записаться. Эфир ещё не начался.",
  live: "Идёт эфир: записавшиеся врачи смотрят трансляцию в комнате, остальные ещё могут записаться и войти.",
  ended:
    "Эфир завершён: комната закрыта, записаться нельзя, на платформе мероприятие видно как прошедшее.",
  hidden:
    "Мероприятие скрыто: на платформе его нет ни в одном списке, по прямой ссылке открывается только уведомление.",
};

const COMMAND =
  /\/v1\/admin\/events\/[0-9a-f-]{36}\/(publish|open|close|hide)$/;

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOT_DIR) return;
  await mkdir(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`) });
}

async function setPalette(page: Page, palette: "light" | "dark") {
  await page.evaluate((mode) => {
    document.documentElement.classList.toggle("dark", mode === "dark");
  }, palette);
}

function commands(world: AdminWorld): string[] {
  expect(
    world.lifecycleConfirm,
    "the journey's draft event is authored by its Given step",
  ).toBeDefined();
  return world.lifecycleConfirm!.commands;
}

async function expectGraphAt(page: Page, state: PlatformState): Promise<void> {
  await expect(page.getByTestId(`state-${state}`)).toBeVisible({
    timeout: 20_000,
  });
  const graph = page.getByTestId("lifecycle-graph");
  const current = ORDER.indexOf(state);
  for (const [index, key] of ORDER.entries()) {
    await expect(graph.locator(`[data-step-key="${key}"]`)).toHaveAttribute(
      "data-step-status",
      index < current ? "past" : index === current ? "current" : "future",
    );
  }
  await expect(graph.getByTestId("lifecycle-stepper-hint")).toHaveText(
    HINT[state],
  );
}

const dialog = (page: Page) => page.getByTestId("transition-confirm");

Given(
  "a platform_admin operator on the page of a new draft event with its stream configured",
  async ({ page, world }) => {
    await page.setViewportSize(WIDE);
    await createDraftEvent(page, `Подтверждение перехода ${Date.now()}`);
    await page.getByTestId("provider").selectOption("rutube");
    await page.getByTestId("embed-ref").fill(RUTUBE_ID);
    await page.getByTestId("save-stream").click();
    await expect(page.getByTestId("stream-ok")).toBeVisible();
    const sent: string[] = [];
    page.on("request", (request) => {
      const match = request.url().match(COMMAND);
      if (request.method() === "POST" && match) sent.push(match[1]!);
    });
    world.lifecycleConfirm = { commands: sent };
  },
);

Then(
  "the lifecycle graph shows draft as current with published, live, ended and hidden ahead, and the hint says who sees the event now",
  async ({ page }) => {
    await expectGraphAt(page, "draft");
    await shot(page, "ui-render-desktop-light");
    await setPalette(page, "dark");
    await shot(page, "ui-render-desktop-dark");
    await page.setViewportSize(NARROW);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(
      overflow,
      "no horizontal page overflow at 390px",
    ).toBeLessThanOrEqual(0);
    await page.getByTestId("lifecycle-graph").scrollIntoViewIfNeeded();
    await shot(page, "ui-render-mobile-dark");
    await setPalette(page, "light");
    await shot(page, "ui-render-mobile-light");
    await page.setViewportSize(WIDE);
  },
);

When("the operator presses the publish action", async ({ page }) => {
  await page.getByTestId("action-publish").click();
});

Then(
  "a confirmation names the move from draft to published, what follows it and that it cannot be undone, with the focus on «Отмена»",
  async ({ page }) => {
    const open = dialog(page);
    await expect(open).toBeVisible();
    await expect(open.getByRole("heading")).toHaveText("Опубликовать?");
    await expect(open.getByTestId("transition-confirm-change")).toHaveText(
      "Статус сменится: Черновик → Опубликовано.",
    );
    await expect(open.getByTestId("transition-confirm-after")).toHaveText(
      HINT.published,
    );
    await expect(open.getByTestId("transition-confirm-one-way")).toHaveText(
      "Вернуть предыдущий статус будет нельзя.",
    );
    await expect(open.getByTestId("transition-confirm-cancel")).toBeFocused();
    await expect(open.getByTestId("transition-confirm-submit")).toHaveText(
      "Опубликовать",
    );
    await shot(page, "ui-render-dialog-desktop-light");
    await page.setViewportSize(NARROW);
    await shot(page, "ui-render-dialog-mobile-light");
    await page.setViewportSize(WIDE);
  },
);

When("the operator cancels the confirmation", async ({ page }) => {
  // Esc is a cancel…
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  // …and so is «Отмена».
  await page.getByTestId("action-publish").click();
  await dialog(page).getByTestId("transition-confirm-cancel").click();
  await expect(dialog(page)).toHaveCount(0);
});

Then(
  "no command is sent and the event stays a draft",
  async ({ page, world }) => {
    await expectGraphAt(page, "draft");
    expect(commands(world), "a cancelled transition sends nothing").toEqual([]);
  },
);

When(
  "the operator confirms each transition in turn to published, live, ended and hidden",
  async ({ page, world }) => {
    const steps = [
      ["action-publish", "publish", "published"],
      ["action-open", "open", "live"],
      ["action-close", "close", "ended"],
      ["action-hide", "hide", "hidden"],
    ] as const;
    for (const [testId, command, state] of steps) {
      const before = commands(world).length;
      if (command === "publish") {
        // A fast double press on the confirm still sends ONE command: the
        // in-flight guard is synchronous, not the last render's `isPending`.
        await page.getByTestId(testId).click();
        const open = dialog(page);
        await open.getByTestId("transition-confirm-submit").dblclick();
        await expect(open).toHaveCount(0, { timeout: 20_000 });
      } else {
        await runLifecycleAction(page, testId);
      }
      await expectGraphAt(page, state);
      expect(commands(world).slice(before)).toEqual([command]);
      if (state === "live") await shot(page, "interaction-live-desktop-light");
    }
  },
);

Then(
  "each confirm sends exactly one command and the graph marks the passed states done",
  async ({ page, world }) => {
    expect(commands(world)).toEqual(["publish", "open", "close", "hide"]);
    await expectGraphAt(page, "hidden");
    await expect(page.getByTestId("transition-error")).toHaveCount(0);
    await shot(page, "interaction-hidden-desktop-light");
  },
);
