import { describe, expect, it } from "vitest";
import {
  CastEventPollVoteRequestSchema,
  CreateEventPollRequestSchema,
  EventPollResultsSchema,
  EventPollViewSchema,
  OpenEventPollRequestSchema,
} from "./event-polls.schema.js";

const labels = (n: number) => Array.from({ length: n }, (_, i) => `Ответ ${i}`);
const paths = (body: unknown) =>
  CreateEventPollRequestSchema.safeParse(body).error?.issues.map((i) =>
    i.path.join("."),
  );

describe("052 poll contracts", () => {
  it("052 EARS-1: one answer is the default and texts are trimmed", () => {
    expect(
      CreateEventPollRequestSchema.parse({
        question: "  Кого лечите? ",
        options: [" Взрослых", "Детей "],
      }),
    ).toEqual({
      question: "Кого лечите?",
      options: ["Взрослых", "Детей"],
      kind: "single",
    });
  });

  it.each([
    ["no question", { question: " ", options: labels(2) }, ["question"]],
    [
      "a long question",
      { question: "я".repeat(301), options: labels(2) },
      ["question"],
    ],
    ["one option", { question: "?", options: labels(1) }, ["options"]],
    ["eleven options", { question: "?", options: labels(11) }, ["options"]],
    ["an empty option", { question: "?", options: ["Да", " "] }, ["options.1"]],
    [
      "a long option",
      { question: "?", options: ["Да", "я".repeat(151)] },
      ["options.1"],
    ],
    [
      "a repeated option",
      { question: "?", options: ["Да", "Нет", "да "] },
      ["options.2"],
    ],
  ])("052 EARS-1: %s is refused at its field", (_name, body, expected) => {
    expect(paths(body)).toEqual(expected);
  });

  it("052 EARS-1: the longest texts and ten options are accepted", () => {
    expect(
      paths({
        question: "я".repeat(300),
        options: [...labels(9), "я".repeat(150)],
      }),
    ).toBeUndefined();
  });

  it("052 EARS-2: three minutes by default, null for no limit, whole minutes from 1 to 180", () => {
    expect(OpenEventPollRequestSchema.parse({}).durationMinutes).toBe(3);
    expect(
      OpenEventPollRequestSchema.parse({ durationMinutes: null })
        .durationMinutes,
    ).toBeNull();
    for (const durationMinutes of [0, 181, 1.5, "3"])
      expect(
        OpenEventPollRequestSchema.safeParse({ durationMinutes }).success,
      ).toBe(false);
  });

  const id = (n: number) =>
    `0b0e6f5a-6d0e-4a55-9a0a-${String(n).padStart(12, "0")}`;
  const ids = (n: number) => Array.from({ length: n }, (_, i) => id(i));

  it("052 EARS-6: a vote is a list of option ids and nothing else; an empty one is left to the service, which knows the poll", () => {
    const valid = (body: unknown) =>
      CastEventPollVoteRequestSchema.safeParse(body).success;
    expect(valid({ optionIds: [] })).toBe(true);
    expect(valid({ optionIds: ids(10) })).toBe(true);
    for (const body of [
      {},
      { optionIds: ["Да"] },
      { optionIds: ids(11) },
      { optionIds: ids(1), userId: id(1) },
    ])
      expect(valid(body)).toBe(false);
  });

  it("052 EARS-5: the room is never sent a draft", () => {
    const view = {
      id: id(1),
      question: "?",
      kind: "single",
      options: [{ id: id(2), label: "Да" }],
      openedAt: "2026-12-24T10:00:00.000Z",
      closesAt: null,
      closedAt: null,
      closedBy: null,
    };
    const valid = (state: string) =>
      EventPollViewSchema.safeParse({ ...view, state }).success;
    expect(["open", "closed", "draft"].map(valid)).toEqual([true, true, false]);
  });

  it("052 EARS-8: the results of a viewer hold no votes per option, and the number of voters may be hidden", () => {
    const results = {
      asOf: "2026-12-24T10:00:00.000Z",
      percents: [{ optionId: id(1), percent: 100 }],
      voters: null,
    };
    expect(
      EventPollResultsSchema.parse({
        ...results,
        percents: [{ ...results.percents[0], votes: 7 }],
      }),
    ).toEqual(results);
  });
});
