import { describe, expect, it } from "vitest";

import {
  buildSpeakers,
  SpeakersRefusal,
  type RawSpeakers,
} from "../../src/old-platform-migration/speakers/speaker-records.js";
import { bubbleId } from "./people-fixtures.js";

/** #4611 — raw rows → cleansed speakers. Every value is made up. */
const build = (raw: Partial<RawSpeakers>) =>
  buildSpeakers({ speakers: [], bubbleUsers: [], webUsers: [], ...raw });
const row = (id: string, over: Record<string, string> = {}) => ({
  "unique id": id,
  title: "Пробников Иван Тестович",
  ...over,
});

describe("#4611 speaker records", () => {
  it("#4611: the title is surname, given name and the rest; too few words or a part over the limit is a problem", () => {
    const names = build({
      speakers: [
        row("s1", { title: " ПРОБНИКОВ\u00a0 Иван  Тест оглы " }),
        row("s2", { title: "Образцова Анна" }),
        row("s3", { title: "Образцова" }),
        row("s4", { title: "" }),
        row("s5", { title: `${"я".repeat(81)} Анна` }),
      ],
    }).map((s) => s.name ?? s.problem);
    expect(names).toEqual([
      { surname: "Пробников", given: "Иван", patronymic: "Тест оглы" },
      { surname: "Образцова", given: "Анна", patronymic: "" },
      "name-incomplete",
      "name-incomplete",
      "name-too-long",
    ]);
  });

  it("#4611: `user` is a Bubble id or an e-mail in any case; an empty or unknown one falls back on the user that names the speaker", () => {
    const user = (id: string, speaker = "") => ({
      "unique id": id,
      email: `${id}@x.example`,
      speaker,
    });
    expect(
      build({
        speakers: [
          row("s1", { user: "u1" }),
          row("s2", { user: " U2@X.example " }),
          row("s3", { user: "gone@x.example" }),
          row("s4"),
          row("s5"),
          row("s6"),
        ],
        bubbleUsers: [
          user("u1"),
          user("u2", "s1"),
          user("u4", "s4"),
          user("u5", "s5"),
          user("u6", "s5"),
        ],
      }).map((s) => [s.hasUser, s.bubbleUser]),
    ).toEqual([
      [true, "u1"],
      [true, "u2"],
      [true, null],
      [true, "u4"],
      [true, null],
      [false, null],
    ]);
  });

  it("#4611: the regalia are the speaker's, else the old user's, else the newest of WebUser's; the text stays as written", () => {
    const web = (id: string, user: string, regalia: string, year: string) => ({
      id,
      bubble_id: user,
      regalia,
      "@dateChanged_2": `Thu Mar 28 10:00:00 UTC ${year}`,
    });
    expect(
      build({
        speakers: [
          row("s1", { user: "u1", description: " д.м.н.,\n«Клиника» — зав. " }),
          row("s2", { user: "u1", description: "-" }),
          row("s3", { user: "u3" }),
          row("s4", { user: "u4" }),
        ],
        bubbleUsers: [
          { "unique id": "u1", regalia: "из учётки" },
          { "unique id": "u3", regalia: "null" },
          { "unique id": "u4" },
        ],
        webUsers: [
          web("w1", "u1", "чужое", "2024"),
          web("w2", "u3", "старое", "2022"),
          web("w3", "u3", "новое", "2024"),
        ],
      }).map((s) => s.credentials),
    ).toEqual(["д.м.н.,\n«Клиника» — зав.", "из учётки", "новое", ""]);
  });

  it("#4859: the dates are read in the zone the ids prove; rows of two zones refuse the run", () => {
    const dated = (name: string, created: string) =>
      row(bubbleId(name), {
        "Creation Date": created,
        "Modified Date": "Mar 28, 2024 3:47 pm",
      });
    const s1 = dated("s1", "Mar 28, 2023 3:47 pm");
    expect(build({ speakers: [s1] })[0]).toMatchObject({
      createdAt: new Date("2023-03-28T08:47:00Z"),
      modifiedAt: new Date("2024-03-28T08:47:00Z"),
    });
    expect(() =>
      build({ speakers: [s1, dated("s2", "Mar 28, 2023 11:47 am")] }),
    ).toThrow(SpeakersRefusal);
  });

  it("#4611: an empty or repeated id refuses the run", () => {
    for (const ids of [[""], ["s1", "s1"]])
      expect(() => build({ speakers: ids.map((id) => row(id)) })).toThrow(
        /empty or repeated id/,
      );
  });
});
