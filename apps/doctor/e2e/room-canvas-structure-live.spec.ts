import { test, expect, type Page } from "@playwright/test";
import { expectSlotSectionMatchesCanvas } from "@ds/e2e/canvas-slots";
import type { CurrentEventPoll } from "@ds/schemas";

import { requireLiveStandEnv } from "./support/live-stand-env";
import { DOCTOR_BASE, loginAsDoctor } from "./support/doctor-session";

/**
 * #3892 — the doctor-storefront live room `/events/[slug]/room` is compared, as a
 * structure, with the vendored canvas: every visible control of the room
 * (`main`), by kind + visible label, in order, rendered by the real Claude
 * Design runtime (`@ds/e2e/canvas-runtime`, #3798). The golden doctor room has
 * an open poll (#5125), so its canvas is `design-source/unit-room-frame.dc.html`
 * with the poll set; `room.dc.html` draws the same frames without a poll and is
 * the canvas of the Academy twin
 * (`apps/portal/e2e/room-canvas-structure-live.spec.ts`, over the same
 * `@ds/room-page` mount), whose golden room has none.
 *
 * A vote is final and changes the controls (052 EARS-6), and the slot keeps the
 * votes of earlier drives. So the canvas state follows the server's answer to
 * this account; the test itself never votes.
 *
 * The states a seeded stand reaches for a signed-in registered doctor in an
 * open room, each against its frame, named as in `room.dc.html` (light theme):
 * - 1440, chat expanded ↔ «Десктоп светлая, чат развёрнут»;
 * - 1440, chat folded (the column's own fold control) ↔ «Десктоп светлая, чат
 *   свёрнут»;
 * - 390, tab «Чат» ↔ «Мобильный светлая, чат»;
 * - 390, tab «О эфире» ↔ «Мобильный светлая, о эфире».
 *
 * Deviations, in `packages/e2e/lib/canvas-structure-allowlist.json` (both room
 * canvases): decided — the theme toggle (006 EARS-12) and the desktop
 * initials chip (006 EARS-15, matched by shape: its label is the doctor's
 * initials); open, owned by #3907 — the «Doctor.School» wordmark link, the
 * text «Отправить» send button where the canvas draws an icon, and the
 * missing «Материалы эфира» button of the mobile «О эфире» tab.
 *
 * Chat messages are a data slot: the canvas's sample messages draw no control,
 * so each rendered message must draw none either — a message control would
 * appear as chrome the canvas lacks. Their count and text are never compared
 * (#3728). The canvas's message loop lives inside the imported chat column,
 * which the slot reader's `repeats` (root-template `sc-for` only) cannot mark.
 *
 * Not compared (every other frame the canvas labels):
 * - the dark-theme frames («Десктоп тёмная, …», «Мобильный тёмная, …») — the
 *   same template under another `theme` prop; a theme changes colour, not
 *   controls, and the light frames already pin the structure.
 * - «Чат: обычная лента» — the chat column alone; it is part of the desktop
 *   frame compared above.
 * - «Чат: пусто», «Чат: загрузка», «Чат: реконнект», «Чат: соединение
 *   потеряно», «Чат: ошибка отправки», «Чат: недоступен», «Чат: свёрнут» —
 *   transient or failure chat states (an empty history, the loading skeleton, a
 *   dropped Centrifugo connection, a failed send, a runtime without chat) no
 *   seeded room holds steadily; the folded column is the desktop folded frame.
 * - «Плеер недоступен» — the golden dataset seeds only reachable rutube
 *   streams, so no slot room shows the player-unavailable state.
 *
 * Live tier `live/doctor/room` (`playwright.room.config.ts`), signed in as the
 * run's golden doctor, registered for the golden doctor live room a slot hands
 * this tier as `E2E_ROOM_CANVAS_SLUG` (`tools/staging/live-tiers.mjs` →
 * `seededEnv`); a bare env skips it.
 */

requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "E2E_DOCTOR_EMAIL",
  "E2E_DOCTOR_PASSWORD",
  "E2E_ROOM_CANVAS_SLUG",
]);

/**
 * The chat pane is live once its subscription and history read settled — the
 * client effect that drops the `room-chat-loading` skeleton (`@ds/room`).
 */
async function waitForRoomChatLive(page: Page): Promise<void> {
  await expect(page.getByTestId("room-chat-messages").first()).toBeVisible();
  await expect(page.getByTestId("room-chat-loading")).toHaveCount(0, {
    timeout: 20_000,
  });
}

/** The golden room's open poll as the server gives it to this account. */
async function openRoom(page: Page): Promise<"открыт" | "голос принят"> {
  const slug = process.env.E2E_ROOM_CANVAS_SLUG;
  const answer = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === `/v1/events/${slug}/poll` && res.ok(),
  );
  // A navigation that fails is reported itself, not as this wait.
  answer.catch(() => {});
  await page.goto(`${DOCTOR_BASE}/events/${slug}/room`, {
    waitUntil: "domcontentloaded",
  });
  const { poll, ownVote } = (await (await answer).json()) as CurrentEventPoll;
  expect(poll?.state, `${slug} has an open poll`).toBe("open");
  return ownVote ? "голос принят" : "открыт";
}

interface RoomCase {
  name: string;
  width: number;
  frame: string;
  /** The frame's props in `unit-room-frame.dc.html`, the poll aside. */
  props: { mobile?: true; collapsed?: true; tab: "chat" | "info" };
  /** Bring the room into the frame's state after it opened. */
  enter?: (page: Page) => Promise<void>;
}

const CASES: RoomCase[] = [
  {
    name: "chat expanded",
    width: 1440,
    frame: "Десктоп светлая, чат развёрнут",
    props: { tab: "chat" },
  },
  {
    name: "chat folded",
    width: 1440,
    frame: "Десктоп светлая, чат свёрнут",
    props: { collapsed: true, tab: "chat" },
    enter: async (page) => {
      await page.getByRole("button", { name: "Свернуть чат" }).click();
      await expect(
        page.getByRole("button", { name: "Развернуть чат" }),
      ).toBeVisible();
    },
  },
  {
    name: "tab «Чат»",
    width: 390,
    frame: "Мобильный светлая, чат",
    props: { mobile: true, tab: "chat" },
  },
  {
    name: "tab «О эфире»",
    width: 390,
    frame: "Мобильный светлая, о эфире",
    props: { mobile: true, tab: "info" },
    enter: async (page) => {
      await page.getByRole("button", { name: "О эфире" }).click();
      await page.getByTestId("room-context").waitFor();
    },
  },
];

for (const c of CASES) {
  test.describe(`#3892 doctor room ≡ room canvas · ${c.name} · ${c.width}`, () => {
    test.use({ viewport: { width: c.width, height: 900 } });
    test("the room has the canvas structure (controls by kind + label)", async ({
      page,
    }) => {
      await loginAsDoctor(page);
      const poll = await openRoom(page);
      await waitForRoomChatLive(page);
      await expect(page.getByRole("button", { name: /^Опрос/ })).toBeVisible();
      await c.enter?.(page);

      await expectSlotSectionMatchesCanvas(page, {
        canvas: "unit-room-frame.dc.html",
        props: { ...c.props, опрос: poll },
        section: {
          section: {
            selector: '[data-sc-name="unit-room-frame"]',
            label: c.frame,
          },
        },
        rendered: { root: "main" },
      });
    });
  });
}
