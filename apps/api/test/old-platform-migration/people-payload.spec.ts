import { describe, expect, it } from "vitest";

import {
  planPeople,
  type PlanInput,
} from "../../src/old-platform-migration/people/people-plan.js";
import {
  birthDateCell,
  socialCells,
  Tally,
} from "../../src/old-platform-migration/people/source-fields.js";
import {
  buildSourceRecords,
  type RawPeople,
  type RawRow,
  type ReferenceLinks,
  type SourceRecord,
} from "../../src/old-platform-migration/people/source-records.js";
import { listDictionary } from "../../src/old-platform-migration/cleansing/reference-level.js";
import { links, rawPeople, record } from "./people-fixtures.js";

const INTAKE = "Thu Jan 25 10:00:00 UTC 2024";
const FIAS = "0c5b2444-70a0-4932-980c-b4dc0d3f02b5";
const city = (name: string, code: string) =>
  JSON.stringify({ id: "1", name, name_short: name, dadata_code: code });
const emails = (...values: string[]) =>
  JSON.stringify(values.map((value) => ({ value, is_main: true })));
const payload = (id: string, over: Record<string, string>): RawRow => ({
  id,
  "@dateCreated": INTAKE,
  "@dateChanged": INTAKE,
  ...over,
});
const book: Partial<ReferenceLinks> = {
  settlementsByFias: new Map([[FIAS, "set-1"]]),
};
const build = (raw: Partial<RawPeople>, over = book) =>
  buildSourceRecords(rawPeople(raw), links({}, {}, [], over));
const of = (records: readonly SourceRecord[], id: string) =>
  records.find((r) => r.id === `intake-2024:${id}`)!;
const plan = (
  records: readonly SourceRecord[],
  over: Partial<PlanInput> = {},
) => planPeople({ records, accounts: [], crosswalk: new Map(), ...over });

describe("#4853 the intake payload as a source of its record", () => {
  it("#4853: every field of a payload goes to one record — by all_user_link, else ids of all_users, else ids of loose_users", () => {
    const { records, payloadRows } = build({
      allUsers: [
        { id: "a1", email: "a1@x.example" },
        { id: "a2", email: "a2@x.example" },
      ],
      looseUsers: [
        { id: "l1", ids: "a2", phone: "89160000101" },
        { id: "l2", ids: "100", phone: "89160000102" },
      ],
      exchange: [
        payload("x1", {
          all_user_link: "a1",
          ids: "100",
          emails: emails("one@x.example"),
          city: city("г Тестоград", FIAS),
        }),
        payload("x2", {
          ids: "a2",
          emails: emails("two@x.example"),
          city: city("г Пробоград", "г Пробоград"),
        }),
        payload("x3", { ids: "100", emails: emails("three@x.example") }),
      ],
    });
    const held = (id: string) => of(records, id).payloads.map((p) => p.id);
    expect(held("all_users:a1")).toEqual([
      "intake-2024:exchange_datawebhookdata:x1",
    ]);
    expect(held("all_users:a2")).toEqual([
      "intake-2024:exchange_datawebhookdata:x2",
    ]);
    expect(held("loose_users:l1")).toEqual([]);
    expect(of(records, "loose_users:l1").email).toBe("");
    expect(held("loose_users:l2")).toEqual([
      "intake-2024:exchange_datawebhookdata:x3",
    ]);
    expect(of(records, "loose_users:l2").email).toBe("three@x.example");
    expect(payloadRows).toEqual({
      "linked-to-all-users": 2,
      "loose-users-payload": 1,
      "known-email": 0,
      "no-email": 0,
    });
  });

  it("#4853: ids is one id space — the loose_users row of an all_users id is the same person", () => {
    const { records } = build({
      allUsers: [{ id: "a1", email: "a1@x.example" }],
      looseUsers: [{ id: "l1", ids: "a1", phone: "89160000101" }],
    });
    expect(plan(records).persons.map((p) => p.records.length)).toEqual([2]);
  });

  it("#4853: a payload whose ids is an all_users row is no person of its own, whatever its address", () => {
    const { records } = build({
      allUsers: [{ id: "a1", email: "a1@x.example" }],
      exchange: [payload("x1", { ids: "a1", emails: emails("new@x.example") })],
    });
    const [person, ...rest] = plan(records).persons;
    expect(rest).toEqual([]);
    expect(person).toMatchObject({
      email: "a1@x.example",
      contacts: [{ kind: "email", value: "new@x.example" }],
    });
  });

  it("#4853: the payload fills what its person lacks — settlement by the FIAS code, birth date, gender, links, contacts", () => {
    const { records } = build({
      allUsers: [{ id: "a1", email: "a1@x.example", "@dateChanged": INTAKE }],
      exchange: [
        payload("x1", {
          ids: "a1",
          city: city("г Тестоград", FIAS.toUpperCase()),
          sex: "FEMALE",
          phones: '[{"value":"79160000101","is_main":true}]',
          emails: emails("a1@x.example", "extra@x.example"),
          "body.birth_date": "1980-05-05T00:00:00.000+04:00",
          "body.sites": JSON.stringify([
            { title: "Facebook", value: "https://facebook.com/proba" },
            { title: "Instagram", value: "@proba" },
            { title: "Youtube", value: "нет" },
            { title: "Личный сайт", value: "https://proba.example" },
          ]),
        }),
      ],
    });
    expect(plan(records).persons).toMatchObject([
      {
        settlement: { text: "г Тестоград", id: "set-1" },
        birthDate: "1980-05-05",
        gender: "female",
        social: {
          instagram: "https://www.instagram.com/proba",
          website: "https://proba.example",
        },
        contacts: [
          { kind: "email", value: "extra@x.example", isPrimary: false },
          { kind: "phone", value: "+79160000101", isPrimary: true },
        ],
      },
    ]);
  });

  it("#4853: a code outside the book gives the text alone, and withdraws a link the import made from it", () => {
    const { records } = build(
      {
        allUsers: [{ id: "a1" }, { id: "a2" }],
        exchange: [
          payload("x1", { ids: "a1", city: city("Пробная обл", FIAS) }),
          payload("x2", { ids: "a2", city: "{}" }),
        ],
      },
      { settlementsByFias: new Map() },
    );
    expect(of(records, "all_users:a1").payloads[0]!.settlement).toMatchObject({
      text: "Пробная обл",
      id: null,
      unapplied: true,
    });
    expect(of(records, "all_users:a2").payloads[0]!.settlement).toBeNull();
  });

  it("#4853: the payload competes by the usual rule with its own time; of several payloads the newest wins", () => {
    const given = (day: string, text: string, id: string | null = null) => ({
      settlement: { text, id },
      modifiedAt: new Date(`${day}T00:00:00Z`),
    });
    const x = (id: string, day: string, text: string) =>
      record("intake-2024:exchange_datawebhookdata", id, given(day, text, id));
    const won = (day: string | null, ...payloads: SourceRecord[]) =>
      plan([
        record("bubble:users", "b1", {
          email: "b1@x.example",
          ...(day === null ? {} : given(day, "Bubble")),
          payloads,
        }),
      ]).persons[0]!.settlement?.text;
    const old = x("x1", "2024-01-25", "old");
    const newer = x("x2", "2024-01-26", "newer");
    expect(won("2024-03-01", old)).toBe("Bubble");
    expect(won("2023-03-01", old)).toBe("old");
    expect(won(null, old, newer)).toBe("newer");
  });

  it("#4853: a newer text with no link is linked by the payload's code where both name one place — the text stays", () => {
    const settlement = (
      text: string,
      name: string,
      short: string,
      over: Partial<ReferenceLinks> = {},
    ) => {
      const { records } = build(
        {
          allUsers: [
            {
              id: "a1",
              email: "a1@x.example",
              city: text,
              "@dateChanged": "Fri Mar 01 10:00:00 UTC 2024",
            },
          ],
          exchange: [
            payload("x1", {
              ids: "a1",
              city: JSON.stringify({
                name,
                name_short: short,
                dadata_code: FIAS,
              }),
            }),
          ],
        },
        { ...book, ...over },
      );
      return plan(records).persons[0]!.settlement;
    };
    const queued = (text: string) => ({
      settlements: new Map([[text, null]]),
    });
    const linked = (text: string) => ({ text, id: "set-1" });
    const at = (name: string, short: string) => (text: string) =>
      settlement(text, name, short, queued(text));

    const testograd = at("г Тестоград", "Тестоград");
    expect(testograd("Тестоград")).toEqual(linked("Тестоград"));
    expect(testograd("г. тестоград")).toEqual(linked("г. тестоград"));
    // By `name_short`, where `name` opens with the country and the region.
    expect(
      at("Россия, Пробная обл, г Тестоград", "Тестоград")("Тестоград"),
    ).toEqual(linked("Тестоград"));
    // By `name`, where `name_short` is a code of the region.
    expect(at("г Тестоград", "RU-TST")("Тестоград")).toEqual(
      linked("Тестоград"),
    );

    const alone = (text: string) => ({ text, id: null, unapplied: true });
    // Another place, another type, a region the code says nothing of.
    expect(testograd("Пробоград")).toEqual(alone("Пробоград"));
    expect(testograd("с. Тестоград")).toEqual(alone("с. Тестоград"));
    expect(testograd("Тестоград, Опытная обл.")).toEqual(
      alone("Тестоград, Опытная обл."),
    );
    // A code outside the book, and a text the crosswalk has linked.
    expect(
      settlement("Тестоград", "г Тестоград", "Тестоград", {
        ...queued("Тестоград"),
        settlementsByFias: new Map(),
      }),
    ).toEqual(alone("Тестоград"));
    expect(
      settlement("Тестоград", "г Тестоград", "Тестоград", {
        settlements: new Map([["Тестоград", "set-2"]]),
      }),
    ).toEqual({ text: "Тестоград", id: "set-2" });
  });

  it("#4853: a payload is no evidence of the matching — its phone and birth date tie and separate nobody", () => {
    const name = { surname: "Пробникова", given: "Анна", patronymic: "" };
    const person = (id: string, birthDate: string) =>
      record("intake-2024:all_users", id, {
        email: `${id}@x.example`,
        name,
        payloads: [
          record("intake-2024:exchange_datawebhookdata", `x-${id}`, {
            phone: "+79160000101",
            birthDate,
          }),
        ],
      });
    expect(
      plan([person("a1", "1980-05-05"), person("a2", "1980-05-05")]).persons,
    ).toHaveLength(2);
  });

  it("#4853: an under-age birth date of a payload gives no value", () => {
    const { records, tally } = build({
      allUsers: [{ id: "a1" }],
      exchange: [
        payload("x1", {
          ids: "a1",
          "body.birth_date": "2015-05-05T00:00:00.000+03:00",
          "body.created_at": "2022-03-01T12:00:00.000+03:00",
        }),
      ],
    });
    expect(of(records, "all_users:a1").payloads[0]!.birthDate).toBeNull();
    expect(tally.unparsed.get("birth-date-under-age")).toBe(1);
  });

  it("#4853: a birth instant with an offset is the day of that midnight", () => {
    const read = (v: string) => birthDateCell(v, "directual", new Tally());
    expect(read("1980-05-05T00:00:00.000+03:00")).toBe("1980-05-05");
    expect(read("1940-06-18T23:59:43.000+02:30")).toBe("1940-06-19");
  });

  it("#4853: an Instagram handle has a letter; a number is junk and counted", () => {
    const tally = new Tally();
    const read = (instagram: string) =>
      socialCells({ telegram: "", instagram, youtube: "", website: "" }, tally);
    expect(read("111")).toEqual({});
    expect(read("proba.1")).toEqual({
      instagram: "https://www.instagram.com/proba.1",
    });
    expect(tally.unparsed.get("social-instagram")).toBe(1);
  });
});

describe("#4862 specialties a WebUser row holds as text", () => {
  const ID = "1691256655352x508893400863845060";
  const read = (specialties: string) => {
    const { records, tally } = buildSourceRecords(
      rawPeople({
        webUsers: [{ id: "w1", specialties }],
        specialities: [
          { id: "t1", title: "Тестология" },
          { id: "t2", title: "Пробология, опытология и проба" },
        ],
      }),
      links(
        {},
        {
          Тестология: "sp-1",
          "Пробология, опытология и проба": "sp-2",
          "Опытная хирургия": "sp-3",
        },
        [],
        { specialtyTitles: listDictionary(["Пробология, опытология и проба"]) },
      ),
    );
    return {
      ids: records[0]!.specialtyIds,
      unmatched: records[0]!.unmatchedSpecialties,
      lost: tally.unparsed.get("specialty-id") ?? 0,
    };
  };
  it("#4862: ids, a title of several words, several titles, a mix, a lost id and an unknown title", () => {
    const got = (ids: string[], unmatched: string[] = [], lost = 0) => ({
      ids,
      unmatched,
      lost,
    });
    expect(read("t1,t2")).toEqual(got(["sp-1", "sp-2"]));
    expect(read('["t1","t2"]')).toEqual(got(["sp-1", "sp-2"]));
    expect(read("t1 t2")).toEqual(got(["sp-1", "sp-2"]));
    expect(read("Опытная хирургия")).toEqual(got(["sp-3"]));
    expect(read("Опытная хирургия, Пробология, опытология и проба")).toEqual(
      got(["sp-3", "sp-2"]),
    );
    expect(read("t1, Опытная хирургия")).toEqual(got(["sp-1", "sp-3"]));
    expect(read("t1 Опытная хирургия")).toEqual(got(["sp-1", "sp-3"]));
    expect(read(`${ID},t1`)).toEqual(got(["sp-1"], [], 1));
    expect(read("Небывалая наука")).toEqual(got([], ["Небывалая наука"]));
  });
});
