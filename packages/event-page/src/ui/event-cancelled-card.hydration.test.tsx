import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EventPageView } from "@ds/schemas";

import { EventCancelledCard } from "./event-cancelled-card";
import { ViewerZoneTime } from "./viewer-zone-time";

// 004 EARS-12 «Server render» (#4560) — the cancelled card with the REAL
// `useViewerZone`: the server HTML and the hydration pass both state МСК, the
// swap to the viewer's zone comes after mount.
const NOTICE = {
  stateLabel: "Отменено",
  scheduled: { desktop: "было назначено на", mobile: "было на" },
  title: "Событие отменено",
  body: { before: "Оно не состоится", after: ". Мы отправили письмо." },
  publicText: null,
  replacement: {
    eyebrow: "Перенесено",
    href: "/events/next",
    title: "Новая дата",
    moment: {
      startsAt: "2026-10-02T19:00:00.000Z",
      format: "online",
      venueTimeZone: null,
    },
  },
} as const;

/** The moment the SERVER rendered at; the island never reads a clock (#5214). */
const NOW = new Date("2026-08-23T09:00:00.000Z");

function card(
  format: EventPageView["format"],
  now: Date = NOW,
  startsAt = "2026-08-28T19:00:00.000Z",
) {
  const moment = {
    startsAt,
    format,
    venueTimeZone: null,
  };
  return (
    <EventCancelledCard
      notice={NOTICE}
      timeLabel={<ViewerZoneTime moment={moment} part="time" now={now} />}
      dateLabel={<ViewerZoneTime moment={moment} part="date" now={now} />}
      startLabel={
        <ViewerZoneTime moment={moment} part="dateAtTime" now={now} />
      }
      replacementStartLabel={
        <ViewerZoneTime
          moment={NOTICE.replacement.moment}
          part="fullStart"
          now={now}
        />
      }
    />
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("020 EARS-30 EventCancelledCard — server render and hydration", () => {
  it.each([
    ["online", "Оно не состоится 29 августа в 02:00 МСК+4."],
    ["hybrid", "Оно не состоится 29 августа в 02:00 МСК+4."],
    ["offline", "Оно не состоится 28 августа в 22:00 МСК."],
  ] as const)(
    "EARS-30: a cancelled %s event hydrates from МСК with no mismatch, then states «%s» to a МСК+4 viewer",
    async (format, sentence) => {
      const resolved = Intl.DateTimeFormat().resolvedOptions();
      vi.spyOn(
        Intl.DateTimeFormat.prototype,
        "resolvedOptions",
      ).mockReturnValue({ ...resolved, timeZone: "Asia/Krasnoyarsk" });
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const recoverable = vi.fn();

      const host = document.createElement("div");
      host.innerHTML = renderToString(card(format));
      expect(host.textContent).toContain(
        "Оно не состоится 28 августа в 22:00 МСК.",
      );
      expect(host.textContent).toContain("2 октября, пятница, 22:00 МСК");
      expect(host.textContent).not.toMatch(/МСК[+−]/u);

      const root = await act(async () =>
        hydrateRoot(host, card(format), { onRecoverableError: recoverable }),
      );
      expect(host.textContent).toContain(sentence);
      expect(host.textContent).toContain("3 октября, суббота, 02:00 МСК+4");
      expect(recoverable).not.toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();
      await act(async () => root.unmount());
    },
  );

  it("020 EARS-2: a page rendered before New Year and hydrated after it keeps the server's text, with no mismatch (#5214)", async () => {
    const resolved = Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      ...resolved,
      timeZone: "Europe/Moscow",
    });
    const recoverable = vi.fn();
    const server = new Date("2026-12-31T20:59:59.000Z");
    const host = document.createElement("div");
    host.innerHTML = renderToString(card("online", server));
    expect(host.textContent).toContain("Оно не состоится 28 августа в 22:00");

    // The browser's clock already reads 2027.
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-12-31T21:00:05.000Z"),
    });
    const root = await act(async () =>
      hydrateRoot(host, card("online", server), {
        onRecoverableError: recoverable,
      }),
    );
    expect(host.textContent).toContain("Оно не состоится 28 августа в 22:00");
    expect(recoverable).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });
});
