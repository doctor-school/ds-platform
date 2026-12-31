import { describe, expect, it } from "vitest";
import type { EventSettlement } from "../addresses/settlements.repository.js";
import { createdTime, editedTime, resolveEventCity } from "./event-city.js";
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

const inCity = (venueTimeZone: string | null) => ({
  participationFormat: "offline" as const,
  venueTimeZone,
});

describe("editedTime — the start (007 EARS-28)", () => {
  // 10:00 on 23 April 2027 in Moscow.
  const stored = {
    startsAt: new Date("2027-04-23T07:00:00.000Z"),
    durationMin: 90,
    origin: "platform" as const,
    ...inCity("Europe/Moscow"),
  };

  it.each([
    ["omitted", {}],
    ["sent as they are", { startsAtLocal: "2027-04-23T10:00" }],
  ])(
    "007 EARS-28: a city in another zone keeps the hours %s and moves the instant",
    (_name, input) => {
      expect(editedTime(input, stored, inCity("Asia/Vladivostok"))).toEqual({
        startsAt: new Date("2027-04-23T00:00:00.000Z"),
      });
    },
  );

  it("007 EARS-28: another city of the same zone, and the same hours, change nothing", () => {
    expect(editedTime({}, stored, inCity("Europe/Moscow"))).toEqual({});
    expect(
      editedTime(
        {},
        { ...stored, venueTimeZone: null },
        inCity("Europe/Moscow"),
      ),
    ).toEqual({});
  });

  it("007 EARS-28: hours corrected to the same moment give the same instant", () => {
    expect(
      editedTime(
        { startsAtLocal: "2027-04-23T11:00" },
        stored,
        inCity("Europe/Samara"),
      ),
    ).toEqual({ startsAt: stored.startsAt });
  });

  it("007 EARS-28: a switch to online reads the same hours in МСК", () => {
    expect(
      editedTime(
        {},
        {
          ...stored,
          startsAt: new Date("2027-04-23T00:00:00.000Z"),
          ...inCity("Asia/Vladivostok"),
        },
        { participationFormat: "online", venueTimeZone: null },
      ),
    ).toEqual({ startsAt: new Date("2027-04-23T07:00:00.000Z") });
  });

  it("007 EARS-28: a stored start keeps its seconds and its place in a repeated hour", () => {
    // The second 02:30 of 31 October 2027 in Berlin.
    const second = {
      ...stored,
      startsAt: new Date("2027-10-31T01:30:15.000Z"),
      ...inCity("Europe/Berlin"),
    };
    expect(
      editedTime(
        { startsAtLocal: "2027-10-31T02:30" },
        second,
        inCity("Europe/Berlin"),
      ),
    ).toEqual({});
  });

  it("007 EARS-28: the start field of the other format and a skipped time are refused", async () => {
    const attempt = async (input: Parameters<typeof editedTime>[0]) =>
      editedTime(input, stored, inCity("Europe/Berlin"));
    expect(await refused(attempt({ startsAtMsk: "2027-04-23T10:00" }))).toBe(
      "startsAtMsk: format",
    );
    expect(await refused(attempt({ startsAtLocal: "2027-03-28T02:30" }))).toBe(
      "startsAtLocal: skipped",
    );
  });
});

describe("the end of an in-person event (007 EARS-27)", () => {
  // 10:00 on 23 April to 18:00 on 24 April 2027 in Владивосток.
  const stored = {
    startsAt: new Date("2027-04-23T00:00:00.000Z"),
    durationMin: 1920,
    origin: "platform" as const,
    ...inCity("Asia/Vladivostok"),
  };
  const edit = async (
    input: Parameters<typeof editedTime>[0],
    next: Parameters<typeof editedTime>[2] = inCity("Asia/Vladivostok"),
    from: Parameters<typeof editedTime>[1] = stored,
  ) => editedTime(input, from, next);

  it("007 EARS-27: a new event stores the instant of the start and the minutes to the end", () => {
    expect(
      createdTime(
        { startsAtLocal: "2027-04-23T10:00", endsAtLocal: "2027-04-24T18:00" },
        { ...inCity("Asia/Vladivostok"), origin: "platform" },
      ),
    ).toEqual({ startsAt: stored.startsAt, durationMin: 1920 });
  });

  it("007 EARS-27: the start and the end sent as they are shown change nothing", async () => {
    expect(
      await edit({
        startsAtLocal: "2027-04-23T10:00",
        endsAtLocal: "2027-04-24T18:00",
      }),
    ).toEqual({});
    // Seconds of the start, and an end in the second of two repeated hours.
    expect(
      await edit(
        { startsAtLocal: "2027-10-30T10:00", endsAtLocal: "2027-10-31T02:30" },
        inCity("Europe/Berlin"),
        {
          ...stored,
          ...inCity("Europe/Berlin"),
          startsAt: new Date("2027-10-30T08:00:20.000Z"),
          durationMin: 17.5 * 60,
        },
      ),
    ).toEqual({});
  });

  it("007 EARS-27: the length stays when the start moves or the city changes, and another end changes only the length", async () => {
    expect(await edit({ startsAtLocal: "2027-05-14T10:00" })).toEqual({
      startsAt: new Date("2027-05-14T00:00:00.000Z"),
    });
    expect(await edit({}, inCity("Europe/Moscow"))).toEqual({
      startsAt: new Date("2027-04-23T07:00:00.000Z"),
    });
    expect(await edit({ endsAtLocal: "2027-04-25T18:00" })).toEqual({
      durationMin: 3360,
    });
  });

  it("007 EARS-27: a wrong end is refused at the end, and 14 days are the most", async () => {
    for (const [endsAtLocal, reason] of [
      ["2027-04-23T10:00", "order"],
      ["2027-04-22T18:00", "order"],
      ["2027-05-07T10:01", "tooLong"],
    ] as const) {
      expect(await refused(edit({ endsAtLocal })), endsAtLocal).toBe(
        `endsAtLocal: ${reason}`,
      );
    }
    expect(await edit({ endsAtLocal: "2027-05-07T10:00" })).toEqual({
      durationMin: 20_160,
    });
    expect(
      await refused(
        edit(
          {
            startsAtLocal: "2027-03-27T10:00",
            endsAtLocal: "2027-03-28T02:30",
          },
          inCity("Europe/Berlin"),
        ),
      ),
    ).toBe("endsAtLocal: skipped");
  });

  it("007 EARS-27: minutes are refused in person, an end is refused online, and a long event does not become online or hybrid", async () => {
    expect(await refused(edit({ durationMin: 60 }))).toBe(
      "durationMin: format",
    );
    for (const participationFormat of ["online", "hybrid"] as const) {
      const next = { participationFormat, venueTimeZone: null };
      expect(
        await refused(edit({ endsAtLocal: "2027-04-24T18:00" }, next)),
      ).toBe("endsAtLocal: format");
      expect(await refused(edit({}, next))).toBe("durationMin: tooLong");
      expect(await refused(edit({ durationMin: 1920 }, next))).toBe(
        "durationMin: tooLong",
      );
      expect(await edit({ durationMin: 1440 }, next)).toMatchObject({
        durationMin: 1440,
      });
    }
  });

  it("007 EARS-27: an архивный эфир held in person keeps the start in МСК and the minutes", async () => {
    const legacy = { ...stored, origin: "legacy" as const, durationMin: 90 };
    const next = inCity("Asia/Vladivostok");
    expect(
      await edit(
        { startsAtMsk: "2027-04-23T03:00", durationMin: 90 },
        next,
        legacy,
      ),
    ).toEqual({});
    expect(
      await edit(
        { startsAtMsk: "2027-04-23T04:00", durationMin: 120 },
        next,
        legacy,
      ),
    ).toEqual({
      startsAt: new Date("2027-04-23T01:00:00.000Z"),
      durationMin: 120,
    });
    expect(
      await refused(edit({ endsAtLocal: "2027-04-24T18:00" }, next, legacy)),
    ).toBe("endsAtLocal: format");
    // Its time is never read by the clock of a city, so a city moves nothing.
    expect(await edit({}, inCity("Europe/Moscow"), legacy)).toEqual({});
  });
});
