import { describe, expect, it } from "vitest";
import { eventCopyErrorKey, eventCopyRequest } from "./event-copy";

describe("007 EARS-22 — the «Копировать» request and its refusals", () => {
  it("007 EARS-22: the МСК date and time entered in the copy form is sent as one instant to the copy route, with no If-Match", () => {
    expect(
      eventCopyRequest("ev-1", { typed: "2027-03-04T19:30", inPerson: false }),
    ).toEqual({
      url: "/v1/admin/events/ev-1/copy",
      method: "post",
      values: { startsAt: "2027-03-04T16:30:00.000Z" },
    });
  });

  it("007 EARS-22: an empty or malformed start builds no request", () => {
    expect(eventCopyRequest("ev-1", { typed: "", inPerson: false })).toBeNull();
    expect(
      eventCopyRequest("ev-1", { typed: "2027-03-04", inPerson: false }),
    ).toBeNull();
  });

  it("007 EARS-22: a 400 names the source's classification, a 404 the missing source, anything else the generic failure", () => {
    expect(eventCopyErrorKey({ statusCode: 400 })).toBe(
      "events.copy.errors.invalidSource",
    );
    expect(eventCopyErrorKey({ statusCode: 404 })).toBe(
      "events.copy.errors.notFound",
    );
    expect(eventCopyErrorKey({ statusCode: 500 })).toBe(
      "events.copy.errors.failed",
    );
    expect(eventCopyErrorKey(undefined)).toBe("events.copy.errors.failed");
  });
});

describe("007 EARS-26 — the copy of an in-person event", () => {
  it("007 EARS-26: the typed hours of the city are sent as typed, for the server to convert", () => {
    expect(
      eventCopyRequest("ev-1", { typed: "2027-03-04T10:00", inPerson: true }),
    ).toEqual({
      url: "/v1/admin/events/ev-1/copy",
      method: "post",
      values: { startsAtLocal: "2027-03-04T10:00" },
    });
  });

  it("007 EARS-28: an hour the clocks of the city skip has its own sentence", () => {
    expect(
      eventCopyErrorKey({
        statusCode: 400,
        issues: [{ path: ["startsAtLocal"], params: { reason: "skipped" } }],
      }),
    ).toBe("events.copy.errors.skipped");
  });
});

describe("007 EARS-23 — «Это замена отменённого мероприятия»", () => {
  it("007 EARS-23: a replacement copy sends asReplacement under the source's rendered version as If-Match", () => {
    expect(
      eventCopyRequest(
        "ev-1",
        { typed: "2027-03-04T19:30", inPerson: false },
        {
          asReplacement: true,
          sourceVersion: 7,
        },
      ),
    ).toEqual({
      url: "/v1/admin/events/ev-1/copy",
      method: "post",
      values: { startsAt: "2027-03-04T16:30:00.000Z", asReplacement: true },
      meta: { version: 7 },
    });
  });

  it("007 EARS-23: an unchecked option sends a plain copy with no If-Match", () => {
    expect(
      eventCopyRequest(
        "ev-1",
        { typed: "2027-03-04T19:30", inPerson: false },
        {
          asReplacement: false,
          sourceVersion: 7,
        },
      ),
    ).toEqual({
      url: "/v1/admin/events/ev-1/copy",
      method: "post",
      values: { startsAt: "2027-03-04T16:30:00.000Z" },
    });
  });

  it("007 EARS-23: a stale source (412) asks for a reload", () => {
    expect(eventCopyErrorKey({ statusCode: 412 })).toBe(
      "events.copy.errors.stale",
    );
  });
});
