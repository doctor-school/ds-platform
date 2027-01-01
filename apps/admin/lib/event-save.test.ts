import { describe, expect, it } from "vitest";
import type { EventAdminDetail } from "@ds/schemas";
import {
  eventSaveRefusal,
  marksAnEdit,
  newerDetail,
  showsFields,
  versionToSend,
} from "./event-save";

const KEYS = { closed: "events.errors.saveClosed", fallback: "x.failed" };
const event = (version: number, id = "a") =>
  ({ id, version }) as EventAdminDetail;

describe("007 EARS-25 — the version a form is saved from (#1719)", () => {
  it("007 EARS-25: with no own write the form sends the version it was rendered from", () => {
    expect(versionToSend(4, new Map())).toBe(4);
  });

  it("007 EARS-25: own writes carry the form forward one after another", () => {
    const own = new Map([
      [4, 5],
      [5, 6],
      [6, 7],
    ]);
    expect(versionToSend(4, own)).toBe(7);
    expect(versionToSend(6, own)).toBe(7);
  });

  it("007 EARS-25: a foreign write before, between or after the own ones stops it", () => {
    // Foreign 4→5, own 5→6.
    expect(versionToSend(4, new Map([[5, 6]]))).toBe(4);
    // Own 4→5, foreign 5→6, own 6→7.
    expect(
      versionToSend(
        4,
        new Map([
          [4, 5],
          [6, 7],
        ]),
      ),
    ).toBe(5);
  });

  it("007 EARS-25: the card shows the newer of the read and the answer to an own write", () => {
    expect(newerDetail(event(4), event(5))?.version).toBe(5);
    expect(newerDetail(event(6), event(5))?.version).toBe(6);
    expect(newerDetail(event(4), event(9, "b"))?.version).toBe(4);
    expect(newerDetail(event(4), undefined)?.version).toBe(4);
    expect(newerDetail(undefined, event(5))).toBeUndefined();
  });

  it("007 EARS-25: a form shows the server's values only while every field equals them", () => {
    const server = { title: "А", durationMin: 90, recording: { kind: "raw" } };
    expect(showsFields({ ...server, durationMin: "90" }, server)).toBe(true);
    expect(showsFields({ ...server, title: "Б" }, server)).toBe(false);
    expect(
      showsFields({ ...server, recording: { kind: "edited" } }, server),
    ).toBe(false);
  });

  it("007 EARS-25: the specialties count by content, order and primary mark, whatever order their keys are in (#2612)", () => {
    const therapy = { specialtyId: "1", name: "Терапия", isPrimary: true };
    const surgery = { specialtyId: "2", name: "Хирургия", isPrimary: false };
    const server = { specialtyLinks: [therapy, surgery] };
    const shows = (...specialtyLinks: object[]) =>
      showsFields({ specialtyLinks }, server);
    expect(
      shows({ isPrimary: true, name: "Терапия", specialtyId: "1" }, surgery),
    ).toBe(true);
    expect(shows(surgery, therapy)).toBe(false);
    expect(shows(therapy)).toBe(false);
    expect(
      shows({ ...therapy, isPrimary: false }, { ...surgery, isPrimary: true }),
    ).toBe(false);
  });
});

describe("007 EARS-25 — whether a form holds an edit", () => {
  it("007 EARS-25: marks of a list field count only while one of them is set", () => {
    expect(marksAnEdit({})).toBe(false);
    expect(marksAnEdit({ title: true })).toBe(true);
    expect(marksAnEdit({ specialtyLinks: true })).toBe(true);
    expect(marksAnEdit({ specialtyLinks: [{ isPrimary: true }] })).toBe(true);
    expect(marksAnEdit({ specialtyLinks: [] })).toBe(false);
    expect(marksAnEdit({ specialtyLinks: [{ isPrimary: false }] })).toBe(false);
  });
});

describe("007 EARS-25 — what a refused save says (#1719, #1720)", () => {
  it.each([
    [412, "PRECONDITION_FAILED"],
    [428, "PRECONDITION_REQUIRED"],
  ])("007 EARS-25: %i reads as an outdated form", (statusCode, errorCode) => {
    expect(
      eventSaveRefusal({ statusCode, errorCode, message: "" }, KEYS),
    ).toEqual({ messageKey: "events.errors.saveStale", outdated: true });
  });

  it("007 EARS-25: a 409 names the state that refuses the edit", () => {
    expect(
      eventSaveRefusal(
        { statusCode: 409, eventState: "hidden", message: "" },
        KEYS,
      ),
    ).toEqual({
      messageKey: "events.errors.saveClosed",
      stateKey: "events.state.hidden",
      outdated: true,
    });
  });

  it("007 EARS-25: any other failure keeps the form's own sentence", () => {
    // 007 EARS-32, EARS-34 — the refusals of the Kinescope broadcast.
    for (const [errorCode, messageKey] of [
      ["KINESCOPE_NOT_CONFIGURED", "events.errors.kinescopeNotConfigured"],
      ["KINESCOPE_BROADCAST_NOT_READY", "events.errors.kinescopeNotReady"],
    ] as const)
      expect(
        eventSaveRefusal({ statusCode: 409, errorCode, message: "" }, KEYS),
      ).toEqual({ messageKey, outdated: false });
    expect(eventSaveRefusal({ statusCode: 500, message: "" }, KEYS)).toEqual({
      messageKey: "x.failed",
      outdated: false,
    });
    expect(eventSaveRefusal(undefined, KEYS).messageKey).toBe("x.failed");
    expect(
      eventSaveRefusal(
        { statusCode: 409, errorCode: "RESOURCE_BUSY", message: "" },
        KEYS,
      ).messageKey,
    ).toBe("events.errors.busy");
  });
});
