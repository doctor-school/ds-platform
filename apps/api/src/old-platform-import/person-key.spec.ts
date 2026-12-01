import { describe, expect, it } from "vitest";

import { JOINED_FIELDS, type JoinedField, type JoinedPerson } from "./join.js";
import { keyPeople, personKey } from "./person-key.js";

/**
 * 043 EARS-3 — the person key and the fold of the people of the union that
 * share it. Every value is synthetic (`example.test` addresses, made-up ids).
 */
const emptyFields = (): Record<JoinedField, string> =>
  Object.fromEntries(Object.keys(JOINED_FIELDS).map((f) => [f, ""])) as Record<
    JoinedField,
    string
  >;

const joined = (
  id: string,
  fields: Partial<Record<JoinedField, string>>,
  dates: { createdAt?: string; modifiedAt?: string } = {},
): JoinedPerson => ({
  bubbleUserId: id.startsWith("b-") ? id : null,
  webUserIds: id.startsWith("w-") ? [id] : [],
  fields: { ...emptyFields(), ...fields },
  createdAt: dates.createdAt ? new Date(dates.createdAt) : null,
  modifiedAt: dates.modifiedAt ? new Date(dates.modifiedAt) : null,
  bubbleRow: id.startsWith("b-") ? { "unique id": id } : null,
  webUserRows: id.startsWith("w-") ? [{ id }] : [],
});

describe("043 EARS-3 — person key and fold by key", () => {
  it("EARS-3: the system shall key each person on the primary e-mail trimmed and lower-cased", () => {
    expect(personKey("  Person.One@Example.TEST ")).toBe(
      "person.one@example.test",
    );
    expect(personKey("person.one@example.test")).toBe(
      "person.one@example.test",
    );
    expect(personKey("   ")).toBeNull();
  });

  it("EARS-3: when people of the union share one key in case and whitespace variants, the system shall produce one person for that key", () => {
    const r = keyPeople([
      joined("b-1", { email: "Person.One@Example.test" }),
      joined("w-1", { email: "  person.one@EXAMPLE.test " }),
      joined("b-2", { email: "person.two@example.test" }),
    ]);

    expect(r.persons.map((p) => p.key)).toEqual([
      "person.one@example.test",
      "person.two@example.test",
    ]);
    expect(r.persons[0]!.bubbleUserIds).toEqual(["b-1"]);
    expect(r.persons[0]!.webUserIds).toEqual(["w-1"]);
  });

  it("EARS-3: the person with the latest Modified Date shall be taken first and the others shall fill only fields still empty", () => {
    const r = keyPeople([
      joined(
        "b-old",
        {
          email: "person.one@example.test",
          lastName: "Старая",
          firstName: "Тест",
          city: "Город",
        },
        {
          createdAt: "2023-01-01T00:00:00Z",
          modifiedAt: "2023-06-01T00:00:00Z",
        },
      ),
      joined(
        "b-new",
        { email: "Person.One@example.test", lastName: "Новая" },
        {
          createdAt: "2024-01-01T00:00:00Z",
          modifiedAt: "2024-06-01T00:00:00Z",
        },
      ),
    ]);

    expect(r.persons).toHaveLength(1);
    const p = r.persons[0]!;
    expect(p.fields.lastName).toBe("Новая");
    expect(p.fields.email).toBe("Person.One@example.test");
    expect(p.fields.firstName).toBe("Тест");
    expect(p.fields.city).toBe("Город");
    expect(p.bubbleUserIds).toEqual(["b-new", "b-old"]);
    expect(p.members.map((m) => m.bubbleUserId)).toEqual(["b-new", "b-old"]);
    expect(p.createdAt).toEqual(new Date("2023-01-01T00:00:00Z"));
    expect(p.modifiedAt).toEqual(new Date("2024-06-01T00:00:00Z"));
  });

  it("EARS-3: on equal Modified Dates the input order shall decide which person is taken first", () => {
    const at = { modifiedAt: "2024-06-01T00:00:00Z" };
    const r = keyPeople([
      joined(
        "b-1",
        { email: "person.one@example.test", lastName: "Первая" },
        at,
      ),
      joined(
        "w-1",
        { email: "person.one@example.test", lastName: "Вторая" },
        at,
      ),
    ]);

    expect(r.persons[0]!.fields.lastName).toBe("Первая");
  });

  it("EARS-3: the system shall count each folded person as a merge", () => {
    const r = keyPeople([
      joined("b-1", { email: "person.one@example.test" }),
      joined("w-1", { email: "PERSON.ONE@example.test" }),
      joined("w-2", { email: " person.one@example.test" }),
      joined("b-2", { email: "person.two@example.test" }),
      joined("w-3", { email: "person.two@example.test" }),
      joined("b-3", { email: "person.three@example.test" }),
    ]);

    expect(r.persons).toHaveLength(3);
    expect(r.mergedByKey).toBe(3);
    expect(r.persons[0]!.webUserIds).toEqual(["w-1", "w-2"]);
  });
});
