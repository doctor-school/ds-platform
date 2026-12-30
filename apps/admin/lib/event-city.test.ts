import type { EventAdminDetail } from "@ds/schemas";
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
import { eventTimeRefusal } from "./event-time-refusal";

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
});
