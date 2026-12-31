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
  scheduled: { desktop: "было назначено", mobile: "было", on: "на" },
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

function card(format: EventPageView["format"]) {
  const moment = {
    startsAt: "2026-08-28T19:00:00.000Z",
    format,
    venueTimeZone: null,
  };
  return (
    <EventCancelledCard
      notice={NOTICE}
      timeLabel={<ViewerZoneTime moment={moment} part="time" />}
      dateLabel={<ViewerZoneTime moment={moment} part="date" />}
      startLabel={<ViewerZoneTime moment={moment} part="dateAtTime" />}
      replacementStartLabel={
        <ViewerZoneTime moment={NOTICE.replacement.moment} part="fullStart" />
      }
    />
  );
}

afterEach(() => vi.restoreAllMocks());

describe("020 EARS-30 EventCancelledCard — server render and hydration", () => {
  it.each([
    ["online", "Оно не состоится 29 августа 2026 в 02:00 МСК+4."],
    ["hybrid", "Оно не состоится 29 августа 2026 в 02:00 МСК+4."],
    ["offline", "Оно не состоится 28 августа 2026 в 22:00 МСК."],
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
        "Оно не состоится 28 августа 2026 в 22:00 МСК.",
      );
      expect(host.textContent).toContain("2 октября 2026, пятница, 22:00 МСК");
      expect(host.textContent).not.toMatch(/МСК[+−]/u);

      const root = await act(async () =>
        hydrateRoot(host, card(format), { onRecoverableError: recoverable }),
      );
      expect(host.textContent).toContain(sentence);
      expect(host.textContent).toContain(
        "3 октября 2026, суббота, 02:00 МСК+4",
      );
      expect(recoverable).not.toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();
      await act(async () => root.unmount());
    },
  );
});
