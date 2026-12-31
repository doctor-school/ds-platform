import { describe, expect, it } from "vitest";
import type { EventSettlement } from "../addresses/settlements.repository.js";
import { editedStart, resolveEventCity } from "./event-city.js";
import { EventClassificationError } from "./event-classification.js";

const VLADIVOSTOK: EventSettlement = {
  id: "00000000-0000-4000-8000-000000000001",
  title: "Владивосток",
  retired: false,
  region: "Приморский край",
  zones: ["Asia/Vladivostok"],
};
const YAKUTSK: EventSettlement = {
  id: "00000000-0000-4000-8000-000000000002",
  title: "Якутск",
  retired: false,
  region: "Республика Саха (Якутия)",
  zones: ["Asia/Yakutsk", "Asia/Vladivostok", "Asia/Srednekolymsk"],
};
const RETIRED = {
  ...VLADIVOSTOK,
  id: "00000000-0000-4000-8000-000000000003",
  retired: true,
};
const NO_ZONE = {
  ...VLADIVOSTOK,
  id: "00000000-0000-4000-8000-000000000004",
  zones: [],
};
const BOOK = [VLADIVOSTOK, YAKUTSK, RETIRED, NO_ZONE];

const NONE = { settlementId: null, venueCity: null, venueTimeZone: null };
const inPerson = (city: Partial<typeof NONE> | object) => ({
  participationFormat: "offline" as const,
  ...NONE,
  ...city,
});
type Input = Parameters<typeof resolveEventCity>[0];
const resolve = (
  city: Input["city"],
  format: Input["format"] = "offline",
  stored: Input["stored"] = null,
) =>
  resolveEventCity({
    city,
    format,
    stored,
    findSettlement: (id) =>
      Promise.resolve(BOOK.find((item) => item.id === id) ?? null),
  });
const refused = async (attempt: Promise<unknown>) => {
  const err = await attempt.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(err).toBeInstanceOf(EventClassificationError);
  const { field, reason } = err as EventClassificationError;
  return `${field}: ${reason}`;
};

describe("resolveEventCity (007 EARS-26)", () => {
  it("007 EARS-26: a settlement gives its name and zone, whatever the client names", async () => {
    expect(
      await resolve({ settlementId: VLADIVOSTOK.id, venueCity: "Другой" }),
    ).toEqual({
      settlementId: VLADIVOSTOK.id,
      venueCity: "Владивосток",
      venueTimeZone: "Asia/Vladivostok",
    });
  });

  it("007 EARS-26: a region with several zones takes the main one, or one of its own", async () => {
    expect(await resolve({ settlementId: YAKUTSK.id })).toMatchObject({
      venueTimeZone: "Asia/Yakutsk",
    });
    expect(
      await resolve({
        settlementId: YAKUTSK.id,
        venueTimeZone: "Asia/Srednekolymsk",
      }),
    ).toMatchObject({ venueTimeZone: "Asia/Srednekolymsk" });
    expect(
      await refused(
        resolve({
          settlementId: YAKUTSK.id,
          venueTimeZone: "Europe/Moscow",
        }),
      ),
    ).toBe("venueTimeZone: region");
  });

  it("007 EARS-26: a region the table does not hold takes a chosen zone", async () => {
    expect(await refused(resolve({ settlementId: NO_ZONE.id }))).toBe(
      "venueTimeZone: required",
    );
    expect(
      await resolve({
        settlementId: NO_ZONE.id,
        venueTimeZone: "Asia/Vladivostok",
      }),
    ).toMatchObject({ venueTimeZone: "Asia/Vladivostok" });
  });

  it("007 EARS-26: a typed city takes the chosen zone and no settlement", async () => {
    expect(
      await resolve({ venueCity: "Берлин", venueTimeZone: "Europe/Berlin" }),
    ).toEqual({
      settlementId: null,
      venueCity: "Берлин",
      venueTimeZone: "Europe/Berlin",
    });
  });

  const withCity = inPerson({
    venueCity: "Берлин",
    venueTimeZone: "Europe/Berlin",
  });
  const online = { ...inPerson({}), participationFormat: "online" as const };
  it.each<[string, () => Promise<unknown>, string]>([
    [
      "a new in-person event without a city",
      () => resolve({}),
      "venueCity: required",
    ],
    [
      "a switch to in person without a city",
      () => resolve({}, "offline", online),
      "venueCity: required",
    ],
    [
      "the removal of the city",
      () =>
        resolve({ settlementId: null, venueCity: null }, "offline", withCity),
      "venueCity: required",
    ],
    [
      "a typed city without a zone",
      () => resolve({ venueCity: "Берлин" }),
      "venueTimeZone: required",
    ],
    [
      "another typed city that names no zone",
      () => resolve({ venueCity: "Париж" }, "offline", withCity),
      "venueTimeZone: required",
    ],
    [
      "a zone without a city",
      () => resolve({ venueTimeZone: "Europe/Berlin" }),
      "venueCity: required",
    ],
    [
      "an unknown settlement",
      () => resolve({ settlementId: "00000000-0000-4000-8000-0000000000ff" }),
      "settlementId: unknown",
    ],
    [
      "a newly chosen retired settlement",
      () => resolve({ settlementId: RETIRED.id }),
      "settlementId: retired",
    ],
    [
      "a city on an online event",
      () =>
        resolve(
          { venueCity: "Берлин", venueTimeZone: "Europe/Berlin" },
          "online",
        ),
      "venueCity: format",
    ],
  ])("007 EARS-26: %s is refused at its field", async (_name, attempt, at) => {
    expect(await refused(attempt())).toBe(at);
  });

  it("007 EARS-26: an in-person event that never had a city stays valid without one", async () => {
    expect(await resolve({}, "offline", inPerson({}))).toEqual(NONE);
    expect(
      await resolve(
        { settlementId: null, venueCity: null },
        "offline",
        inPerson({}),
      ),
    ).toEqual(NONE);
  });

  it("007 EARS-26: the same settlement named again changes nothing the event stores", async () => {
    // The book renamed and retired it, and the table gives another zone now.
    const stored = inPerson({
      settlementId: RETIRED.id,
      venueCity: "Старое название",
      venueTimeZone: "Asia/Yakutsk",
    });
    const { participationFormat: _format, ...city } = stored;
    expect(
      await resolve({ settlementId: RETIRED.id }, "offline", stored),
    ).toEqual(city);
    expect(
      await resolve(
        { settlementId: RETIRED.id, venueTimeZone: "Asia/Yakutsk" },
        "offline",
        stored,
      ),
    ).toEqual(city);
    expect(await resolve({}, "offline", stored)).toEqual(city);
  });

  it("007 EARS-26: an event that becomes online loses its city; a hybrid one may have none", async () => {
    expect(await resolve({}, "online", withCity)).toEqual(NONE);
    expect(await resolve({}, "hybrid")).toEqual(NONE);
    expect(
      await resolve({ settlementId: null, venueCity: null }, "hybrid", {
        ...withCity,
        participationFormat: "hybrid",
      }),
    ).toEqual(NONE);
  });
});

describe("editedStart (007 EARS-28)", () => {
  // 10:00 on 23 April 2027 in Moscow.
  const stored = {
    startsAt: new Date("2027-04-23T07:00:00.000Z"),
    participationFormat: "offline" as const,
    venueTimeZone: "Europe/Moscow" as string | null,
  };
  const inCity = (venueTimeZone: string | null) => ({
    participationFormat: "offline" as const,
    venueTimeZone,
  });

  it.each([
    ["omitted", {}],
    ["sent as they are", { startsAtLocal: "2027-04-23T10:00" }],
  ])(
    "007 EARS-28: a city in another zone keeps the hours %s and moves the instant",
    (_name, input) => {
      expect(
        editedStart(input, stored, inCity("Asia/Vladivostok"))?.toISOString(),
      ).toBe("2027-04-23T00:00:00.000Z");
    },
  );

  it("007 EARS-28: another city of the same zone, and the same hours, change nothing", () => {
    expect(editedStart({}, stored, inCity("Europe/Moscow"))).toBeUndefined();
    expect(
      editedStart(
        {},
        { ...stored, venueTimeZone: null },
        inCity("Europe/Moscow"),
      ),
    ).toBeUndefined();
  });

  it("007 EARS-28: hours corrected to the same moment give the same instant", () => {
    expect(
      editedStart(
        { startsAtLocal: "2027-04-23T11:00" },
        stored,
        inCity("Europe/Samara"),
      ),
    ).toEqual(stored.startsAt);
  });

  it("007 EARS-28: a switch to online reads the same hours in МСК", () => {
    expect(
      editedStart(
        {},
        {
          startsAt: new Date("2027-04-23T00:00:00.000Z"),
          ...inCity("Asia/Vladivostok"),
        },
        { participationFormat: "online", venueTimeZone: null },
      )?.toISOString(),
    ).toBe("2027-04-23T07:00:00.000Z");
  });

  it("007 EARS-28: a stored start keeps its seconds and its place in a repeated hour", () => {
    // The second 02:30 of 31 October 2027 in Berlin.
    const second = {
      startsAt: new Date("2027-10-31T01:30:15.000Z"),
      ...inCity("Europe/Berlin"),
    };
    expect(
      editedStart(
        { startsAtLocal: "2027-10-31T02:30" },
        second,
        inCity("Europe/Berlin"),
      ),
    ).toBeUndefined();
  });

  it("007 EARS-28: the start field of the other format and a skipped time are refused", async () => {
    const attempt = async (input: Parameters<typeof editedStart>[0]) =>
      editedStart(input, stored, inCity("Europe/Berlin"));
    expect(await refused(attempt({ startsAtMsk: "2027-04-23T10:00" }))).toBe(
      "startsAtMsk: format",
    );
    expect(await refused(attempt({ startsAtLocal: "2027-03-28T02:30" }))).toBe(
      "startsAtLocal: skipped",
    );
  });
});
