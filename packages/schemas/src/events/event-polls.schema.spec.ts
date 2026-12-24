import { describe, expect, it } from "vitest";
import {
  CreateEventPollRequestSchema,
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
});
