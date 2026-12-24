import type { EventPollAdmin, EventPollAdminList } from "@ds/schemas";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import ru from "../messages/ru.json";
import {
  POLLS_REFRESH_MS,
  moveOption,
  pollDraftErrors,
  pollDurationMinutes,
  pollRefusal,
  pollsRefetchInterval,
  secondsLeft,
  timeLeftText,
} from "./event-polls";

const NOW = "2026-12-24T10:00:00.000Z";

function poll(over: Partial<EventPollAdmin> = {}): EventPollAdmin {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    question: "Вопрос",
    kind: "single",
    state: "draft",
    options: [],
    voters: null,
    openedAt: null,
    closesAt: null,
    closedAt: null,
    closedBy: null,
    ...over,
  };
}

const list = (...polls: EventPollAdmin[]): EventPollAdminList => ({
  enabled: true,
  serverNow: NOW,
  polls,
});

describe("052 EARS-12 — when the card reads the polls again", () => {
  it("052 EARS-12: every 3 seconds while a poll is open, never with drafts only", () => {
    expect(pollsRefetchInterval(list(poll({ state: "open" })))).toBe(3000);
    expect(pollsRefetchInterval(list(poll()))).toBe(false);
    expect(pollsRefetchInterval(undefined)).toBe(false);
  });

  it("052 EARS-12: once more after a poll closed, by the server's clock, then no more", () => {
    const closed = (closedAt: string) =>
      list(poll({ state: "closed", closedAt, closedBy: "deadline" }));
    expect(pollsRefetchInterval(closed("2026-12-24T09:59:58.500Z"))).toBe(
      POLLS_REFRESH_MS,
    );
    expect(pollsRefetchInterval(closed("2026-12-24T09:59:57.000Z"))).toBe(
      false,
    );
  });
});

describe("052 EARS-2 — the time left and the duration", () => {
  it("052 EARS-2: counts from the server's time plus the time passed since the answer", () => {
    const closesAt = "2026-12-24T10:03:00.000Z";
    const now = Date.parse(NOW);
    expect(secondsLeft(closesAt, now)).toBe(180);
    expect(secondsLeft(closesAt, now + 54_100)).toBe(126);
    expect(secondsLeft(closesAt, now + 500_000)).toBe(0);
  });

  it("052 EARS-2: writes minutes and seconds, and hours when there are any", () => {
    expect(timeLeftText(180)).toBe("3:00");
    expect(timeLeftText(9)).toBe("0:09");
    expect(timeLeftText(3909)).toBe("1:05:09");
  });

  it("052 EARS-2: 3 minutes, another whole number from 1 to 180, or no limit", () => {
    expect(pollDurationMinutes("default", "")).toBe(3);
    expect(pollDurationMinutes("none", "7")).toBeNull();
    expect(pollDurationMinutes("custom", " 180 ")).toBe(180);
    for (const wrong of ["", "0", "181", "1.5", "-3", "две"])
      expect(pollDurationMinutes("custom", wrong)).toBeUndefined();
  });
});

describe("052 EARS-1 — a draft before it is sent", () => {
  const valid = { question: "Вопрос", options: ["Да", "Нет"], kind: "single" };

  it("052 EARS-1: a valid draft has no reasons", () => {
    expect(pollDraftErrors(valid)).toBeNull();
  });

  it("052 EARS-1: every wrong field has its own reason", () => {
    expect(
      pollDraftErrors({
        question: "  ",
        options: ["Да", " ", " да ", "x".repeat(151)],
        kind: "single",
      }),
    ).toEqual({
      question: "required",
      options: { 1: "required", 2: "duplicate", 3: "tooLong" },
    });
    expect(
      pollDraftErrors({ ...valid, question: "x".repeat(301) })?.question,
    ).toBe("tooLong");
  });

  it("052 EARS-1: an option moves one place and never past the ends", () => {
    expect(moveOption(["a", "b", "c"], 1, "up")).toEqual(["b", "a", "c"]);
    expect(moveOption(["a", "b", "c"], 1, "down")).toEqual(["a", "c", "b"]);
    expect(moveOption(["a", "b"], 0, "up")).toEqual(["a", "b"]);
    expect(moveOption(["a", "b"], 1, "down")).toEqual(["a", "b"]);
  });
});

describe("052 EARS-3 — a refused command", () => {
  it("052 EARS-3: another open poll is named", () => {
    expect(
      pollRefusal({
        statusCode: 409,
        errorCode: "another-poll-open",
        openPoll: { id: "x", question: "Первый" },
      }),
    ).toEqual({ reason: "another-poll-open", question: "Первый" });
  });

  it("052 EARS-1: a known code, a poll that is gone and everything else", () => {
    expect(
      pollRefusal({ statusCode: 409, errorCode: "poll-not-draft" }),
    ).toEqual({ reason: "poll-not-draft" });
    expect(pollRefusal({ statusCode: 404 })).toEqual({ reason: "gone" });
    expect(pollRefusal({ statusCode: 400 })).toEqual({ reason: "invalid" });
    expect(pollRefusal(new TypeError("Failed to fetch"))).toEqual({
      reason: "failed",
    });
    // An open poll without its name still reads as a sentence.
    expect(
      pollRefusal({ statusCode: 409, errorCode: "another-poll-open" }),
    ).toEqual({ reason: "failed" });
  });
});

describe("052 EARS-12 — Russian numbers", () => {
  const t = createTranslator({ locale: "ru", messages: ru });

  it.each([
    [1, "1 голос", "Проголосовал 1 человек", "минута"],
    [2, "2 голоса", "Проголосовали 2 человека", "минуты"],
    [5, "5 голосов", "Проголосовали 5 человек", "минут"],
    [11, "11 голосов", "Проголосовали 11 человек", "минут"],
    [21, "21 голос", "Проголосовал 21 человек", "минута"],
    [22, "22 голоса", "Проголосовали 22 человека", "минуты"],
  ])("052 EARS-12: %i", (count, votes, voters, minutes) => {
    expect(
      t.markup("eventPolls.results.votes", { count, number: (n) => n }),
    ).toBe(votes);
    expect(t("eventPolls.results.voters", { count })).toBe(voters);
    expect(t("eventPolls.duration.minutes", { count })).toBe(minutes);
  });
});
