import { describe, expect, it } from "vitest";
import {
  countriesOfTimeZone,
  timeZoneSearchWords,
} from "./time-zone-search-words.js";

const items = Intl.supportedValuesOf("timeZone").map((timeZone) => ({
  timeZone,
  searchWords: timeZoneSearchWords(timeZone),
}));
/** The zones that have a word with the query in it. */
function found(query: string): string[] {
  const needle = query.toLocaleLowerCase();
  return items
    .filter((item) =>
      item.searchWords.some((word) =>
        word.toLocaleLowerCase().includes(needle),
      ),
    )
    .map((item) => item.timeZone);
}

describe("007 EARS-26 — the words a time zone is searched by", () => {
  it.each([
    ["Санкт-Петербург", "Europe/Moscow"],
    ["Казань", "Europe/Moscow"],
    ["Хабаровск", "Asia/Vladivostok"],
    ["Сочи", "Europe/Moscow"],
    ["Набережные Челны", "Europe/Moscow"],
    ["Светлогорск", "Europe/Kaliningrad"],
    ["Тольятти", "Europe/Samara"],
    ["Сургут", "Asia/Yekaterinburg"],
    ["Магнитогорск", "Asia/Yekaterinburg"],
    ["Норильск", "Asia/Krasnoyarsk"],
    ["Новокузнецк", "Asia/Novokuznetsk"],
    ["Минск", "Europe/Minsk"],
    ["Стамбул", "Europe/Istanbul"],
    ["Берлин", "Europe/Berlin"],
    ["Лондон", "Europe/London"],
    ["Дубай", "Asia/Dubai"],
  ])("007 EARS-26: «%s» finds only %s", (query, timeZone) => {
    expect(found(query)).toEqual([timeZone]);
  });

  it("007 EARS-26: a country finds all its zones, Russia and the USA included", () => {
    expect(found("Россия")).toEqual(
      expect.arrayContaining([
        "Europe/Kaliningrad",
        "Europe/Moscow",
        "Asia/Yekaterinburg",
        "Asia/Vladivostok",
        "Asia/Kamchatka",
      ]),
    );
    expect(found("США")).toEqual(
      expect.arrayContaining([
        "America/New_York",
        "America/Chicago",
        "America/Denver",
        "America/Los_Angeles",
      ]),
    );
  });

  it("007 EARS-26: every zone answers to its country", () => {
    expect(
      items
        .filter((item) => countriesOfTimeZone(item.timeZone).length === 0)
        .map((item) => item.timeZone),
    ).toEqual([]);
    expect(found("Германия")).toContain("Europe/Berlin");
    expect(found("Казахстан")).toContain("Asia/Almaty");
  });

  it("007 EARS-26: a region finds its zones, its centre only the main one, and «ё» may be typed as «е»", () => {
    expect(found("Якутия")).toEqual([
      "Asia/Srednekolymsk",
      "Asia/Vladivostok",
      "Asia/Yakutsk",
    ]);
    expect(found("Якутск")).toEqual(["Asia/Yakutsk"]);
    expect(found("Орел")).toEqual(found("Орёл"));
  });
});
