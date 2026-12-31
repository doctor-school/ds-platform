import { describe, expect, it } from "vitest";
import { eventFormFields } from "./event-form-fields";
import {
  cityTimeOf,
  endFieldValue,
  startMoment,
  type StoredEventTime,
  typedLength,
  type TypedTime,
} from "./event-time";
import {
  eventEditFormSchema,
  type EventFormFields,
  EventFormSchema,
} from "./form-schemas";
import { translateIssue, type ZodIssueLike } from "./use-localized-resolver";

/** 10:00 on 23 April to 18:00 on 24 April 2027 in Владивосток. */
const TWO_DAYS = {
  startsAt: "2027-04-23T10:00",
  endsAt: "2027-04-24T18:00",
  participationFormat: "offline",
  venueTimeZone: "Asia/Vladivostok",
} satisfies TypedTime;

const stored = (over: Partial<StoredEventTime> = {}): StoredEventTime => ({
  startsAt: "2027-04-23T00:00:00.000Z",
  durationMin: 1920,
  participationFormat: "offline",
  venueTimeZone: "Asia/Vladivostok",
  origin: "platform",
  ...over,
});

describe("the typed start and end of an in-person event (007 EARS-27)", () => {
  it("007 EARS-27: a local start and end give the length in minutes, or the reason they give none", () => {
    const length = (over: Partial<TypedTime>) =>
      typedLength({ ...TWO_DAYS, ...over }, undefined);
    expect(length({})).toBe(1920);
    expect(length({ endsAt: "2027-04-23T10:00" })).toBe("order");
    expect(length({ endsAt: "2027-04-22T18:00" })).toBe("order");
    expect(length({ endsAt: "2027-05-07T10:00" })).toBe(20_160);
    expect(length({ endsAt: "2027-05-07T10:01" })).toBe("tooLong");
    expect(
      length({
        startsAt: "2027-03-27T10:00",
        endsAt: "2027-03-28T02:30",
        venueTimeZone: "Europe/Berlin",
      }),
    ).toBe("skipped");
    expect(length({ endsAt: "" })).toBeNull();
    expect(length({ startsAt: "" })).toBeNull();
  });

  it("007 EARS-27: an untouched time stands for the stored one: seconds, and the second of two repeated hours", () => {
    // From the second 02:30 of 31 October 2027 in Berlin to 04:00.
    const night = stored({
      startsAt: "2027-10-31T01:30:15.000Z",
      durationMin: 90,
      venueTimeZone: "Europe/Berlin",
    });
    const shown: TypedTime = {
      startsAt: "2027-10-31T02:30",
      endsAt: "2027-10-31T04:00",
      participationFormat: "offline",
      venueTimeZone: "Europe/Berlin",
    };
    expect(endFieldValue(night)).toBe(shown.endsAt);
    expect(startMoment(shown, night)?.toISOString()).toBe(night.startsAt);
    expect(typedLength(shown, night)).toBe(90);
    // Read afresh it is the first 02:30, an hour earlier.
    expect(typedLength(shown, undefined)).toBe(150);
  });

  it("007 EARS-27: an event of 2880 minutes without a city has its end in МСК", () => {
    const congress = stored({ durationMin: 2880, venueTimeZone: null });
    expect(endFieldValue(congress)).toBe("2027-04-25T03:00");
  });
});

describe("the start of a hybrid event by the clock of its city (007 EARS-27)", () => {
  const hybrid = {
    startsAt: "2027-04-23T10:00",
    participationFormat: "hybrid",
    venueTimeZone: "Asia/Vladivostok",
  } as const;

  it("007 EARS-27: it is shown with its own date and label, and only where the clocks differ", () => {
    expect(cityTimeOf(hybrid)).toBe("23 апреля 2027 г., 17:00 МСК+7");
    expect(cityTimeOf({ ...hybrid, startsAt: "2027-04-23T19:00" })).toBe(
      "24 апреля 2027 г., 02:00 МСК+7",
    );
    expect(cityTimeOf({ ...hybrid, venueTimeZone: "Europe/Kirov" })).toBeNull();
    expect(cityTimeOf({ ...hybrid, venueTimeZone: "" })).toBeNull();
    expect(cityTimeOf({ ...hybrid, startsAt: "" })).toBeNull();
    for (const participationFormat of ["online", "offline", ""] as const) {
      expect(cityTimeOf({ ...hybrid, participationFormat })).toBeNull();
    }
  });
});

describe("the event form refuses a wrong length at its field (007 EARS-27)", () => {
  const refusals = (over: Partial<EventFormFields>, schema = EventFormSchema) =>
    (
      (schema.safeParse({
        ...eventFormFields(),
        title: "Конгресс",
        school: "Ортопедия",
        kindId: "44444444-4444-4444-8444-444444444444",
        audience: "experts",
        cityTyped: true,
        venueCity: "Владивосток",
        durationMin: 1920,
        ...TWO_DAYS,
        ...over,
      }).error?.issues ?? []) as ZodIssueLike[]
    ).map(
      (issue) =>
        `${String(issue.path?.[0])}: ${translateIssue(issue, (key) => key)}`,
    );

  it("007 EARS-27: in person the end is checked and the minutes are not", () => {
    expect(refusals({})).toEqual([]);
    expect(refusals({ durationMin: 0 })).toEqual([]);
    expect(refusals({ endsAt: "" })).toEqual(["endsAt: dateTime"]);
    expect(refusals({ endsAt: "2027-04-22T18:00" })).toEqual([
      "endsAt: endOrder",
    ]);
    expect(refusals({ endsAt: "2027-05-07T10:01" })).toEqual([
      "endsAt: endTooLong",
    ]);
  });

  it("007 EARS-27: online and hybrid check the minutes, at most 24 hours, and not the end", () => {
    for (const participationFormat of ["online", "hybrid"] as const) {
      expect(refusals({ participationFormat })).toEqual([
        "durationMin: durationMax",
      ]);
      expect(
        refusals({ participationFormat, durationMin: 1440, endsAt: "" }),
      ).toEqual([]);
    }
  });

  it("014 EARS-24: an архивный эфир held in person checks its minutes", () => {
    const edit = eventEditFormSchema({
      ...stored({ origin: "legacy" }),
      venueCity: "Владивосток",
    });
    const legacy = { legacy: true, endsAt: "" };
    expect(refusals({ ...legacy, durationMin: 90 }, edit)).toEqual([]);
    expect(refusals({ ...legacy, durationMin: 0 }, edit)).toEqual([
      "durationMin: duration",
    ]);
    expect(refusals({ ...legacy, durationMin: 20_161 }, edit)).toEqual([
      "durationMin: durationMaxInPerson",
    ]);
  });
});
