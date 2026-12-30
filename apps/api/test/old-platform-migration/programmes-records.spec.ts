import { describe, expect, it } from "vitest";

import {
  bubbleTimeOfDay,
  isoTimeOfDay,
} from "../../src/old-platform-migration/cleansing/source-dates.js";
import { readPlaceOffsets } from "../../src/old-platform-migration/events/event-tables.js";
import { oldRoles } from "../../src/old-platform-migration/programmes/person-roles.js";
import { buildProgrammes } from "../../src/old-platform-migration/programmes/programme-records.js";
import {
  day,
  directualRow,
  rawProgrammes,
  section,
  talk,
} from "./programmes-fixtures.js";

const zone = { offsetMinutes: 7 * 60 };
const build = (over: Parameters<typeof rawProgrammes>[0]) =>
  buildProgrammes(rawProgrammes(over));

describe("#4612 the clock of an old programme", () => {
  it.each([
    ["Jan 1, 0001 12:30 pm", 330],
    ["Jan 1, 0001 12:05 am", 17 * 60 + 5],
    ["Jan 1, 2024 1:00 pm", 360],
    ["Dec 31, 0000 6:59 am", 23 * 60 + 59],
    ["Feb 29, 0004 7:00 am", 0],
    ["Jan 1, 0001 13:30 pm", null],
    ["Jan 1, 0001 12:60 pm", null],
    ["", null],
  ])(
    "#4612: a Bubble text gives its time of day whatever its placeholder day: %s",
    (text, minutes) => {
      expect(bubbleTimeOfDay(text, zone)).toBe(minutes);
    },
  );

  it.each([
    ["0000-12-30T06:00:00.000Z", 360],
    ["1899-12-30T21:15:00Z", 21 * 60 + 15],
    ["2024-01-01T09:00:00+03:00", 360],
    ["2024-01-01T01:00:00+03:00", 22 * 60],
    ["2024-01-01T25:00:00Z", null],
    ["06:00", null],
  ])("#4612: a Directual text does too: %s", (text, minutes) => {
    expect(isoTimeOfDay(text)).toBe(minutes);
  });

  it("#4612: sections, talks and days are read in Moscow time", () => {
    const old = build({
      days: [day("d", "Oct 7, 2025 4:00 am")],
      directualDays: [
        directualRow("e", { date: "2025-10-06T21:00:00.000Z" }),
        directualRow("d", { date: "2020-01-01T00:00:00.000Z" }),
      ],
      sections: [section("s", { date: "Jan 1, 0001 12:30 pm" })],
      talks: [talk("t", { end: "Jan 1, 2024 1:20 pm" })],
      directualTalks: [
        directualRow("u", { start: "0000-12-30T06:00:00.000Z" }),
      ],
    });
    // Midnight in Moscow is 4 am in the zone of the export.
    expect(old.days.map((d) => d.date)).toEqual(["2025-10-07", "2025-10-07"]);
    expect(old.sections[0]!.startsAt).toBe(8 * 60 + 30);
    expect(old.talks[0]).toMatchObject({
      startsAt: 9 * 60,
      endsAt: 9 * 60 + 20,
    });
    expect(old.talks[1]).toMatchObject({ startsAt: 9 * 60, endsAt: null });
  });

  it("#4612: the committed starts give the offset of their place", () => {
    const offsets = readPlaceOffsets();
    expect(offsets.size).toBe(52);
    expect(offsets.get("1706625272558x849204419569909800")).toBe(300);
    expect(offsets.get("1706706960745x896631113133850600")).toBe(420);
  });
});

describe("#4612 the roles of a person", () => {
  const plain = {
    programRole: "speaker",
    caption: null,
    captionTooLong: false,
    leadsProject: false,
    curates: false,
    unknown: false,
  };
  it.each([
    ["", {}],
    ["Спикер", {}],
    ["Модератор", { programRole: "moderator" }],
    ["Спикер , Модератор", { programRole: "moderator" }],
    ["Председатель", { programRole: "moderator", caption: "Председатель" }],
    ["Преподаватель", { caption: "Преподаватель" }],
    ["Спикер, Резидент", { caption: "Резидент" }],
    [
      "Научный руководитель проекта",
      {
        caption: "Научный руководитель проекта",
        leadsProject: true,
        curates: true,
      },
    ],
    ["Куратор школы", { caption: "Куратор школы", curates: true }],
    ["Гость", { caption: "Гость", unknown: true }],
    [
      `Преподаватель ${"я".repeat(80)}`,
      { caption: null, captionTooLong: true },
    ],
  ])("#4612: «%s»", (label, over) => {
    expect(oldRoles(label)).toEqual({ ...plain, ...over });
  });
});
