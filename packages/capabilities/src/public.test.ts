import { describe, expect, it } from "vitest";

import { DOCTOR_SITE, type DoctorSite } from "./places";
import { capabilityFiles } from "./content";
import { projectCapabilities, publicCapabilities } from "./public";
import type { CapabilityRecord } from "./schema";

const sections = [
  { id: "s", title: "Раздел", topics: [{ id: "t", title: "Тема" }] },
];
const record = (
  id: string,
  patch: Partial<CapabilityRecord> = {},
): CapabilityRecord => ({
  id,
  topic: "t",
  place: ["doctor", "admin"],
  question: "Есть ли это на {doctorSite.prep}?",
  state: "missing",
  answer:
    "Пока нет. {doctorSite} — {doctorSite.host}. {doctorSite.oldPlatform}",
  words: [],
  related: [],
  source: { rules: ["051 EARS-1"], code: ["a.ts"], live_check: "Открыть." },
  ...patch,
});
const issue = (id: string, number: number) =>
  record(id, { source: { rules: [], code: [], issue: number } });
const project = (
  records: CapabilityRecord[],
  snapshot: unknown = {},
  doctorSite: DoctorSite = DOCTOR_SITE,
) => projectCapabilities({ records, sections, snapshot, doctorSite });

describe("the public projection", () => {
  it("051 EARS-4: the shown state follows from the stored state and the Issue", () => {
    const { records, statesUnknown } = project(
      [
        record("w", { state: "works" }),
        record("l", { state: "limit" }),
        record("none"),
        issue("now", 1),
        issue("open", 2),
        issue("closed", 3),
      ],
      { "1": "in_work", "2": "open", "3": "closed" },
    );
    expect(records.map((r) => [r.id, r.state, r.outOfDate])).toEqual([
      ["w", "works", false],
      ["l", "limit", false],
      ["none", "absent", false],
      ["now", "in_work", false],
      ["open", "planned", false],
      ["closed", "planned", true],
    ]);
    expect(statesUnknown).toBe(false);
  });

  it.each([
    ["empty", {}],
    ["not an object", "oops"],
    ["with an unknown state", { "1": "in_work", "2": "merged" }],
    ["with a key that is no Issue", { "1": "in_work", x: "open" }],
    ["without an Issue a record names", { "1": "in_work" }],
  ])(
    "051 EARS-12: a snapshot %s shows «В планах» and says so",
    (_name, snapshot) => {
      const result = project([issue("a", 1), issue("b", 2)], snapshot);
      expect(result.records.map((r) => r.state)).toEqual([
        "planned",
        "planned",
      ]);
      expect(result.statesUnknown).toBe(true);
    },
  );

  it("051 EARS-3: no source field leaves the package", () => {
    const result = publicCapabilities();
    expect(result.records).toHaveLength(
      Object.values(capabilityFiles).flat().length,
    );
    const allowed = new Set([
      "id",
      "topic",
      "topicTitle",
      "places",
      "question",
      "state",
      "outOfDate",
      "answer",
      "steps",
      "warning",
      "words",
      "related",
      "help",
    ]);
    const keys = new Set(result.records.flatMap((r) => Object.keys(r)));
    expect([...keys].filter((key) => !allowed.has(key))).toEqual([]);
    expect(JSON.stringify(result)).not.toMatch(/EARS-|live_check|\.tsx?\b/);
  });

  it("051 EARS-2: records follow the declared order of topics", () => {
    const { records, sections: shown } = publicCapabilities();
    const order = shown.flatMap((s) => s.topics.map((t) => t.id));
    expect(order).toHaveLength(15);
    expect([...new Set(records.map((r) => r.topic))]).toEqual(order);
  });

  it("051 EARS-9: no token is left in the shown texts", () => {
    expect(JSON.stringify(publicCapabilities().records)).not.toMatch(
      /doctorSite/,
    );
  });

  it("051 EARS-3: the Academy shows its address, the admin has none", () => {
    const [shown] = project([
      record("a", { place: ["academy", "admin"] }),
    ]).records;
    expect(shown?.places.map((place) => place.host)).toEqual([
      "academy.doctor.school",
      null,
    ]);
  });

  it("051 EARS-9: one change of the site setting changes every text", () => {
    const [before] = project([record("a")]).records;
    expect(before?.question).toBe("Есть ли это на новом сайте врача?");
    expect(before?.answer).toContain(
      "Пока нет. Новый сайт врача — new.doctor.school. На doctor.school пока",
    );
    expect(before?.places).toEqual([
      { id: "doctor", label: "Новый сайт врача", host: "new.doctor.school" },
      { id: "admin", label: "Админка", host: null },
    ]);

    const after = project(
      [record("a")],
      {},
      {
        label: "сайт врача",
        gen: "сайта врача",
        prep: "сайте врача",
        host: "doctor.school",
        oldPlatform: null,
      },
    );
    expect(after.records[0]?.question).toBe("Есть ли это на сайте врача?");
    expect(after.records[0]?.answer).toBe(
      "Пока нет. Сайт врача — doctor.school.",
    );
    expect(after.records[0]?.places[0]).toEqual({
      id: "doctor",
      label: "Сайт врача",
      host: "doctor.school",
    });
    expect(after.doctorSiteNote).toBeNull();
  });
});
