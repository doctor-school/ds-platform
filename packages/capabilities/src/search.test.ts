import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { publicCapabilities } from "./public";
import { createCapabilitySearch } from "./search";

const { records } = publicCapabilities();
const search = createCapabilitySearch(records);
const ids = (query: string) => (search(query) ?? []).map((r) => r.id);
const firstThree = (query: string) => ids(query).slice(0, 3);

/** Real questions of the team (#4906) with the record that answers each. */
const TEAM_QUERIES: [query: string, expected: string][] = [
  ["скрыть эфир", "event-hide"],
  ["скрыть прошедший эфир из списка", "event-hide"],
  ["сколько не выкидывает с сайта", "login-duration"],
  ["через сколько разлогинивает", "login-duration"],
  ["запись одной кнопкой", "signup-one"],
  ["зарегистрироваться на мероприятие одной кнопкой", "signup-one"],
  ["напоминание о мероприятии", "mail-reminder"],
  ["напоминания перед эфиром", "mail-reminder"],
  ["где в админке перенести мероприятие в архив", "event-hide"],
  ["где найти архив прошедших событий", "list-past"],
  ["удалить тестовое мероприятие", "event-delete"],
  ["вернуть случайно скрытое", "event-status-back"],
  ["задать вопрос лектору", "live-questions"],
  ["логотип партнера", "page-partner-logo"],
  ["вход через яндекс", "login-social"],
  ["вк", "login-social"],
  ["код не приходит", "code-not-arrived"],
  ["баннер партнера", "page-banner"],
  ["закрытый доступ к архиву", "page-closed"],
  ["диапазон дат", "event-date-range"],
  ["нмо", "page-nmo"],
  ["сертификат", "certificates"],
  ["мероприятее отменить", "event-cancel"],
  ["выгрузить участников в эксель", "roster-export"],
  ["промокод", "promo-code"],
  ["скачать запись", "recording-download"],
  ["второй сайт просит войти", "login-second-site-idle"],
];

describe("the search on the first content", () => {
  it.each(TEAM_QUERIES)(
    "051 EARS-5: «%s» finds %s among the first three",
    (query, expected) => {
      expect(firstThree(query)).toContain(expected);
    },
  );

  it.each([
    ["replaced", "сертефикат"],
    ["missing", "сертификт"],
    ["extra", "сертиффикат"],
    ["swapped", "сретификат"],
  ])("051 EARS-5: a word with one letter %s is understood", (_name, query) => {
    expect(ids(query)[0]).toBe("certificates");
  });

  it("051 EARS-5: a slip in a word of five letters, one of them missing too", () => {
    for (const query of ["почка сменить", "поча сменить"])
      expect(firstThree(query)).toContain("account-change-email");
  });

  it("051 EARS-5: the first two letters already find a record", () => {
    expect(ids("пр")).toContain("promo-code");
    expect(ids("скрыть эф")[0]).toBe("event-hide");
    expect(search("п")).toBeNull();
    expect(search(" ? ")).toBeNull();
  });

  it("051 EARS-5: a short stem does not reach into another word", () => {
    expect(ids("стоит")).toEqual([]);
    expect(firstThree("дата")).toContain("event-reschedule");
    expect(ids("скрыть запись")[0]).toBe("recording-unpublish");
  });

  it("051 EARS-5: word forms, «ё» and letter case do not matter", () => {
    expect(firstThree("сертификатами")).toContain("certificates");
    expect(ids("отменённый партнёр")).toEqual(ids("отмененный партнер"));
    expect(ids("СКРЫТЬ ЭФИР")).toEqual(ids("скрыть эфир"));
  });

  it.each([
    "биография эксперта обязательна",
    "рецепт борща",
    "погода в москве",
    "расписание автобусов",
    "курс доллара",
    "купить билет на поезд",
    "сколько стоит",
  ])("051 EARS-8: «%s» has no answer", (query) => {
    expect(search(query)).toEqual([]);
  });
});

describe("the order of the answers", () => {
  const record = (id: string, question: string, answer = "", word = "") => ({
    id,
    question,
    answer,
    words: word ? [word] : [],
    topicTitle: "Тема",
  });

  it("051 EARS-6: the question and the synonyms weigh more than the answer", () => {
    const find = createCapabilitySearch([
      record("in-answer", "Первый вопрос", "Тут есть логотип."),
      record("in-words", "Второй вопрос", "", "логотип"),
      record("in-question", "Где логотип?"),
      record("elsewhere", "Другое"),
    ]);
    expect(find("логотип")?.map((r) => r.id)).toEqual([
      "in-question",
      "in-words",
    ]);
  });

  it("051 EARS-8: a word that only answer texts hold is under the floor, one of the synonyms is not", () => {
    const find = createCapabilitySearch([
      record("in-answer", "Первый вопрос", "Тут есть логотип."),
      record("in-words", "Второй вопрос", "", "баннер"),
      record("elsewhere", "Другое"),
    ]);
    expect(find("логотип")).toEqual([]);
    expect(find("баннер")?.map((r) => r.id)).toEqual(["in-words"]);
  });
});

it("051 EARS-3: the search module brings neither the content nor the sources", () => {
  const code = readFileSync(new URL("./search.ts", import.meta.url), "utf8");
  expect(code).not.toMatch(/^\s*(?:import|export)\b[^;]*\bfrom\b|import\(/m);
});
