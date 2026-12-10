import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { readOldPlatformExports } from "./export-reader.js";
import { joinPeople } from "./join.js";
import { keyPeople } from "./person-key.js";
import { OldPlatformImport } from "./old-platform-import.service.js";

/**
 * A dry run reads only the `users` mirror e-mails (the EARS-5 plan); this
 * unit-level importer sees an empty mirror, holds no account path and no
 * field writer — a dry run over an empty mirror calls neither.
 */
const emptyMirrorImporter = () =>
  new OldPlatformImport(
    {
      select: () => ({ from: () => ({ where: async () => [] }) }),
    } as never,
    {} as never,
    [],
  );

/**
 * 043 EARS-2 — the join of Bubble `Users` and Directual `WebUser`. Every value
 * is synthetic (`example.test` addresses, made-up ids and names).
 */
const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "test",
  "old-platform-import",
  "fixtures",
  "minimal",
);

type Row = Readonly<Record<string, string>>;

const bubble = (over: Record<string, string>): Row => ({
  "unique id": "",
  email: "",
  firstName: "",
  lastName: "",
  "Creation Date": "Aug 13, 2023 10:00 am",
  "Modified Date": "Sep 01, 2023 10:00 am",
  ...over,
});

const webUser = (over: Record<string, string>): Row => ({
  id: "",
  bubble_id: "",
  email: "",
  firstName: "",
  lastName: "",
  "@dateCreated": "Mon Aug 28 10:00:00 UTC 2023",
  "@dateChanged": "Fri Sep 01 10:00:00 UTC 2023",
  ...over,
});

describe("043 EARS-2 — join of Bubble Users and WebUser", () => {
  it("EARS-2: when a WebUser row's bubble_id equals a Bubble unique id, the system shall join them into one person", () => {
    const r = joinPeople(
      [bubble({ "unique id": "b-1", email: "one@example.test" })],
      [
        webUser({
          id: "w-1",
          bubble_id: "b-1",
          email: "other@example.test",
        }),
      ],
    );

    expect(r.people).toHaveLength(1);
    expect(r.people[0]!.bubbleUserId).toBe("b-1");
    expect(r.people[0]!.webUserIds).toEqual(["w-1"]);
    expect(r.joined).toEqual({ byBubbleId: 1, byEmail: 0, webUserOnly: 0 });
    expect(r.mergedWebUserRows).toBe(0);
  });

  it("EARS-2: when a WebUser row is still unjoined, the system shall join it by the trimmed lower-cased e-mail", () => {
    const r = joinPeople(
      [bubble({ "unique id": "b-1", email: "Person.One@Example.test" })],
      [
        webUser({
          id: "w-1",
          bubble_id: "b-missing",
          email: "  person.one@EXAMPLE.test ",
        }),
      ],
    );

    expect(r.people).toHaveLength(1);
    expect(r.people[0]!.bubbleUserId).toBe("b-1");
    expect(r.people[0]!.webUserIds).toEqual(["w-1"]);
    expect(r.joined).toEqual({ byBubbleId: 0, byEmail: 1, webUserOnly: 0 });
  });

  it("EARS-2: when a WebUser row joins by neither bubble_id nor e-mail, the system shall make it a person of its own", () => {
    const r = joinPeople(
      [bubble({ "unique id": "b-1", email: "one@example.test" })],
      [
        webUser({ id: "w-1", email: "two@example.test" }),
        webUser({ id: "w-2", email: "" }),
      ],
    );

    expect(r.people).toHaveLength(3);
    expect(r.people.map((p) => [p.bubbleUserId, p.webUserIds])).toEqual([
      ["b-1", []],
      [null, ["w-1"]],
      [null, ["w-2"]],
    ]);
    expect(r.joined).toEqual({ byBubbleId: 0, byEmail: 0, webUserOnly: 2 });
  });

  it("EARS-2: for a joined person, the system shall take each field from WebUser where non-empty and from Bubble otherwise", () => {
    const r = joinPeople(
      [
        bubble({
          "unique id": "b-1",
          email: "bubble@example.test",
          firstName: "Бабл",
          lastName: "Бабловый",
          birthday: "Jan 02, 1980 12:00 am",
          city_text: "Город Бабл",
        }),
      ],
      [
        webUser({
          id: "w-1",
          bubble_id: "b-1",
          email: "web@example.test",
          firstName: "",
          lastName: "Вебовый",
          birth_date: "",
          city: "Город Веб",
        }),
      ],
    );

    const f = r.people[0]!.fields;
    expect(f.email).toBe("web@example.test");
    expect(f.lastName).toBe("Вебовый");
    expect(f.firstName).toBe("Бабл");
    expect(f.birthDate).toBe("Jan 02, 1980 12:00 am");
    expect(f.city).toBe("Город Веб");
    expect(f.middleName).toBe("");
  });

  it("EARS-2: when two WebUser rows join one Bubble user, the later Modified Date shall be taken first, the other shall fill only empty fields, and the fold shall be counted as a merge", () => {
    const r = joinPeople(
      [
        bubble({
          "unique id": "b-1",
          email: "one@example.test",
          firstName: "Бабл",
          lastName: "Бабловый",
          middleName: "Бабкович",
        }),
      ],
      [
        webUser({
          id: "w-old",
          bubble_id: "b-1",
          email: "old@example.test",
          firstName: "Старый",
          lastName: "Старов",
          "@dateCreated": "Mon Aug 28 10:00:00 UTC 2023",
          "@dateChanged": "Fri Sep 01 10:00:00 UTC 2023",
        }),
        webUser({
          id: "w-new",
          bubble_id: "",
          email: " ONE@example.test",
          firstName: "",
          lastName: "Новов",
          "@dateCreated": "Tue Jan 02 10:00:00 UTC 2024",
          "@dateChanged": "Wed Oct 02 10:00:00 UTC 2024",
        }),
      ],
    );

    expect(r.people).toHaveLength(1);
    const p = r.people[0]!;
    expect(p.webUserIds).toEqual(["w-new", "w-old"]);
    expect(p.fields.email).toBe(" ONE@example.test");
    expect(p.fields.lastName).toBe("Новов");
    expect(p.fields.firstName).toBe("Старый");
    expect(p.fields.middleName).toBe("Бабкович");
    expect(p.createdAt).toEqual(new Date(Date.UTC(2023, 7, 13, 10, 0)));
    expect(p.modifiedAt).toEqual(new Date(Date.UTC(2024, 9, 2, 10, 0)));
    expect(r.joined).toEqual({ byBubbleId: 1, byEmail: 1, webUserOnly: 0 });
    expect(r.mergedWebUserRows).toBe(1);
  });

  it("EARS-2: the dry run over the synthetic exports reports the join and the WebUser-row merges", async () => {
    const report = await emptyMirrorImporter().run(
      await readOldPlatformExports(FIXTURE),
      { dryRun: true },
    );

    expect(report.joined).toEqual({
      byBubbleId: 2,
      byEmail: 1,
      webUserOnly: 1,
    });
    expect(report.union).toBe(report.read.bubbleUsers + 1);
    expect(report.merged).toEqual({ webUserRows: 1, byKey: 0 });
  });
});

describe("043 EARS-4 — skip of a person without a usable e-mail", () => {
  it("EARS-4: when a person of the union has no primary e-mail, the system shall skip them as no-email even when they have a phone", () => {
    const { people } = joinPeople(
      [bubble({ "unique id": "b-1", email: "person.one@example.test" })],
      [
        webUser({ id: "w-1", email: "   ", phone: "+70000000001" }),
        webUser({ id: "w-2", email: "" }),
      ],
    );

    const r = keyPeople(people);

    expect(r.skipped).toEqual({ "no-email": 2, "invalid-email": 0 });
    expect(r.persons.map((p) => p.key)).toEqual(["person.one@example.test"]);
    expect(r.persons.flatMap((p) => p.webUserIds)).toEqual([]);
  });

  it("EARS-4: when a person's primary e-mail is not a valid address, the system shall skip them as invalid-email and not fold them", () => {
    const { people } = joinPeople(
      [
        bubble({ "unique id": "b-1", email: "not-an-address" }),
        bubble({ "unique id": "b-2", email: "Not-An-Address" }),
        bubble({ "unique id": "b-3", email: "person.three@example.test" }),
      ],
      [webUser({ id: "w-1", email: "two@@example.test" })],
    );

    const r = keyPeople(people);

    expect(r.skipped).toEqual({ "no-email": 0, "invalid-email": 3 });
    expect(r.mergedByKey).toBe(0);
    expect(r.persons.map((p) => p.bubbleUserIds)).toEqual([["b-3"]]);
  });
});
