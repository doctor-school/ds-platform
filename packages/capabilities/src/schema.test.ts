import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { capabilityFiles, topicSections } from "./content";
import { checkCapabilities } from "./schema";

const good = {
  id: "event-hide",
  topic: "events",
  place: ["admin"],
  question: "Можно ли скрыть прошедший эфир?",
  state: "works",
  answer: "Да.",
  words: ["убрать", "спрятать", "снять", "архив"],
  related: [] as string[],
  source: {
    rules: ["007 EARS-6"],
    code: ["apps/admin/app/events/[id]/page.tsx"],
    live_check: "Открыть мероприятие.",
  } as Record<string, unknown>,
};
const sections = [
  { id: "s", title: "Раздел", topics: [{ id: "events", title: "Эфиры" }] },
];
const check = (...records: unknown[]) =>
  checkCapabilities({ events: records }, sections);
const source = (patch: Record<string, unknown>) => ({
  ...good,
  source: { ...good.source, ...patch },
});

describe("the records of the map", () => {
  it("051 EARS-10: the kept content passes every check", () => {
    expect(checkCapabilities(capabilityFiles, topicSections)).toEqual([]);
  });

  it("051 EARS-10: every content file is read", () => {
    const files = readdirSync(new URL("../content/", import.meta.url))
      .filter((name) => name !== "topics.json")
      .map((name) => name.replace(/\.json$/, ""));
    expect(files.sort()).toEqual(Object.keys(capabilityFiles).sort());
  });

  it("051 EARS-10: a good record is accepted in each stored state", () => {
    expect(check(good)).toEqual([]);
    expect(check({ ...good, state: "limit" })).toEqual([]);
    expect(
      check({ ...good, state: "missing", source: { rules: [], code: [] } }),
    ).toEqual([]);
    expect(
      check({
        ...good,
        state: "missing",
        source: { rules: [], code: [], issue: 5 },
      }),
    ).toEqual([]);
  });

  it.each([
    ["a missing answer", { ...good, answer: "" }, "answer"],
    ["an unknown field", { ...good, confidence: "high" }, "confidence"],
    ["three synonyms", { ...good, words: good.words.slice(1) }, "words"],
    [
      "eleven synonyms",
      { ...good, words: Array.from({ length: 11 }, (_, at) => `слово ${at}`) },
      "words",
    ],
    ["an unknown state", { ...good, state: "in_work" }, "state"],
    ["an unknown place", { ...good, place: ["mars"] }, "place"],
    ["an unknown topic", { ...good, topic: "nope" }, "topic"],
    ["an unknown related record", { ...good, related: ["ghost"] }, "ghost"],
    ["itself as related", { ...good, related: ["event-hide"] }, "event-hide"],
    ["«Работает» without a source file", source({ code: [] }), "source file"],
    [
      "«Нельзя» without a source file",
      { ...source({ code: [] }), state: "limit" },
      "source file",
    ],
    ["a line number in a path", source({ code: ["a/b.ts:12"] }), "code"],
    ["a path out of the repository", source({ code: ["../b.ts"] }), "code"],
    ["«Работает» with an Issue", source({ issue: 5 }), "Issue"],
    ["no live check", source({ live_check: undefined }), "live_check"],
    [
      "«Нельзя» with no live check",
      { ...source({ live_check: undefined }), state: "limit" },
      "live_check",
    ],
    ["an unknown token", { ...good, answer: "На {site}." }, "{site}"],
    ["an instruction link not over https", { ...good, help: "x" }, "help"],
  ])("051 EARS-10: refuses %s", (_name, record, named) => {
    const problems = check(record);
    expect(problems.join("\n")).toContain(named);
    expect(problems.join("\n")).toContain("event-hide");
  });

  it("051 EARS-10: refuses a repeated id", () => {
    expect(check(good, good).join("\n")).toContain("repeats");
  });

  it.each([
    { ...good, answer: "Открыть new.doctor.school." },
    { ...good, steps: ["Открыть https://doctor.school/events"] },
    { ...good, words: [...good.words, "doctor.school"] },
    { ...good, question: "Что есть на новом сайте врача?" },
    source({ live_check: "Открыть doctor.school." }),
  ])("051 EARS-9: refuses a doctor site spelled in the record", (record) => {
    expect(check(record).join("\n")).toContain("{doctorSite}");
  });

  it("051 EARS-9: the Academy and the mail address may be spelled", () => {
    expect(
      check({ ...good, answer: "academy.doctor.school, info@doctor.school" }),
    ).toEqual([]);
  });
});
