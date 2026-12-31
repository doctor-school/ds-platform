import { comboboxMatches } from "@ds/design-system/blocks";
import {
  type EventAdminDetail,
  timeZoneSearchCities,
  timeZoneSearchWords,
} from "@ds/schemas";
import { describe, expect, it } from "vitest";
import {
  cityIsOptional,
  cityZoneWasChosenFor,
  eventCityFields,
  eventCityVars,
  fetchSettlementPage,
  settlementLabel,
  timeZoneOption,
} from "./event-city";
import { eventTimeRefusal, eventTimeRefusalKey } from "./event-time-refusal";

const ID = "11111111-1111-4111-8111-111111111111";
const chosen = {
  cityTyped: false,
  settlementId: ID,
  venueCity: "Владивосток",
  venueTimeZone: "Asia/Vladivostok",
};
const typed = {
  cityTyped: true,
  settlementId: "",
  venueCity: " Дубай ",
  venueTimeZone: "Asia/Dubai",
};
const none = {
  cityTyped: false,
  settlementId: "",
  venueCity: "",
  venueTimeZone: "",
};

describe("007 EARS-26 — the city in the form and in the request", () => {
  it("007 EARS-26: the fields are the city the event stores", () => {
    const detail = {
      venueCity: "Владивосток",
      venueTimeZone: "Asia/Vladivostok",
      settlement: { id: ID },
    } as unknown as EventAdminDetail;
    expect(eventCityFields(detail)).toEqual(chosen);
    expect(eventCityFields({ ...detail, settlement: null }).cityTyped).toBe(
      true,
    );
    expect(
      eventCityFields({ ...detail, venueCity: null, venueTimeZone: null }),
    ).toEqual(none);
    expect(eventCityFields(undefined)).toEqual(none);
  });

  it("007 EARS-26: a settlement is sent by its id, a typed city by its name, an online event sends neither", () => {
    expect(eventCityVars(chosen, "offline")).toEqual({
      settlementId: ID,
      venueTimeZone: "Asia/Vladivostok",
    });
    expect(eventCityVars(typed, "hybrid")).toEqual({
      settlementId: null,
      venueCity: "Дубай",
      venueTimeZone: "Asia/Dubai",
    });
    expect(eventCityVars(none, "offline")).toEqual({
      settlementId: null,
      venueCity: null,
      venueTimeZone: null,
    });
    expect(eventCityVars(chosen, "online")).toEqual({});
  });

  it("007 EARS-26: only an in-person event that never had a city is saved without one", () => {
    const event = (participationFormat: string, venueCity: string | null) =>
      ({ participationFormat, venueCity }) as EventAdminDetail;
    expect(cityIsOptional(event("offline", null))).toBe(true);
    expect(cityIsOptional(event("offline", "Казань"))).toBe(false);
    expect(cityIsOptional(event("online", null))).toBe(false);
    expect(cityIsOptional(undefined)).toBe(false);
  });

  it("007 EARS-26: a suggestion names its region, a zone its place, difference and IANA name", () => {
    const region = { id: ID, fiasId: ID, title: "Приморский край" };
    expect(settlementLabel({ title: "Владивосток", region })).toBe(
      "Владивосток, Приморский край",
    );
    expect(
      settlementLabel({
        title: "Москва",
        region: { ...region, title: "Москва" },
      }),
    ).toBe("Москва");
    expect(
      timeZoneOption(
        { timeZone: "Asia/Dubai", place: "ОАЭ" },
        new Date("2027-04-23T00:00:00Z"),
      ).label,
    ).toBe("ОАЭ, МСК+1 (Asia/Dubai)");
  });

  it("007 EARS-26: a zone carries the words it is searched by beside its label", () => {
    expect(
      timeZoneOption(
        { timeZone: "Asia/Dubai", place: "ОАЭ", searchWords: ["Дубай"] },
        new Date("2027-04-23T00:00:00Z"),
      ),
    ).toEqual({
      value: "Asia/Dubai",
      label: "ОАЭ, МСК+1 (Asia/Dubai)",
      keywords: ["Дубай"],
    });
  });

  it("007 EARS-26: every city of the tables, typed in full, offers its own zone first", () => {
    const at = new Date("2027-04-23T00:00:00Z");
    // As the server and the field build the list.
    const place = (timeZone: string) =>
      new Intl.DateTimeFormat("ru", { timeZone, timeZoneName: "shortGeneric" })
        .formatToParts(at)
        .find((part) => part.type === "timeZoneName")?.value ?? timeZone;
    const options = Intl.supportedValuesOf("timeZone")
      .map((timeZone) =>
        timeZoneOption(
          {
            timeZone,
            place: place(timeZone),
            searchWords: timeZoneSearchWords(timeZone),
          },
          at,
        ),
      )
      .sort((a, b) => a.label.localeCompare(b.label, "ru"));
    const cities = timeZoneSearchCities();
    expect(cities.length).toBeGreaterThan(300);
    // One name, two cities in two zones: both zones stand first.
    const shared: Record<string, string[]> = {
      Железногорск: ["Asia/Krasnoyarsk", "Europe/Moscow"],
    };
    for (const [name, zones] of Object.entries(shared)) {
      expect(
        cities
          .filter(({ city }) => city === name)
          .map((c) => c.timeZone)
          .sort(),
      ).toEqual(zones);
      expect(
        comboboxMatches(options, name)
          .slice(0, zones.length)
          .map((option) => option.value)
          .sort(),
      ).toEqual(zones);
    }
    const wrong = cities
      .filter(({ city }) => !(city in shared))
      .flatMap(({ city, timeZone }) =>
        [city, city.replaceAll("ё", "е")].map((typed) => ({
          typed,
          timeZone,
          first: comboboxMatches(options, typed)[0]?.value,
        })),
      )
      .filter(({ timeZone, first }) => first !== timeZone);
    expect(wrong).toEqual([]);
  });

  it("007 EARS-26: a zone is checked again when the typed city is not the one it was chosen or stored for", () => {
    const YEKB = "Asia/Yekaterinburg";
    const stored = { venueCity: "Екатеринбург", venueTimeZone: YEKB };
    const at = (venueCity: string, venueTimeZone = YEKB) => ({
      venueCity,
      venueTimeZone,
    });
    // The stored pair, and the name with spaces around it.
    expect(cityZoneWasChosenFor(at(" Екатеринбург "), null, stored)).toBeNull();
    expect(cityZoneWasChosenFor(at("Калининград"), null, stored)).toBe(
      "Екатеринбург",
    );
    // Chosen again for the new name; then the name changes once more.
    const chosenFor = at("Калининград", "Europe/Kaliningrad");
    expect(cityZoneWasChosenFor(chosenFor, chosenFor, stored)).toBeNull();
    expect(
      cityZoneWasChosenFor(at("Тула", "Europe/Kaliningrad"), chosenFor, stored),
    ).toBe("Калининград");
    // No zone, or one that was never tied to a name.
    expect(cityZoneWasChosenFor(at("Тула", ""), null, stored)).toBeNull();
    expect(cityZoneWasChosenFor(at("Тула"), null, undefined)).toBeNull();
    expect(cityZoneWasChosenFor(at("Тула"), at(""), undefined)).toBeNull();
  });

  it("007 EARS-26: an empty search box asks the book nothing", async () => {
    expect(
      await fetchSettlementPage({ q: "  " }, () => {
        throw new Error("no request expected");
      }),
    ).toEqual({ data: [], total: 0, page: 1 });
  });

  it("007 EARS-26: a refusal of the server stands at its field", () => {
    const refusal = (path: string, reason: string) =>
      eventTimeRefusal({
        statusCode: 400,
        issues: [{ path: [path], params: { reason } }],
      });
    expect(refusal("settlementId", "retired")).toEqual({
      field: "venueCity",
      reason: "retired",
    });
    expect(refusal("startsAtLocal", "skipped")).toEqual({
      field: "startsAt",
      reason: "skipped",
    });
    expect(refusal("specialtyLinks", "primary")).toBe(null);
  });

  it("007 EARS-27: a refused end or length stands at its field in its own words", () => {
    const key = (path: string, reason: string) => {
      const refused = eventTimeRefusal({
        statusCode: 400,
        issues: [{ path: [path], params: { reason } }],
      });
      return refused && [refused.field, eventTimeRefusalKey(refused)];
    };
    expect(key("endsAtLocal", "order")).toEqual([
      "endsAt",
      "events.city.refused.order",
    ]);
    expect(key("endsAtLocal", "tooLong")).toEqual([
      "endsAt",
      "events.city.refused.tooLong",
    ]);
    expect(key("durationMin", "tooLong")).toEqual([
      "durationMin",
      "events.validation.durationMax",
    ]);
  });
});
