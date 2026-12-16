import { describe, expect, it } from "vitest";

import {
  parseBubbleDate,
  parseDirectualDate,
} from "../cleansing/source-dates.js";
import { personConsentSource, type ConsentRecord } from "./consent-source.js";

/** 043 EARS-7 — the consent source of a person, from the source records. */
const bubble = (creationDate: string): ConsentRecord => ({
  system: "bubble",
  // The text in these tests is UTC.
  createdAt: parseBubbleDate(creationDate, { offsetMinutes: 0 }),
});
const webUser = (created: string): ConsentRecord => ({
  system: "directual",
  createdAt: parseDirectualDate(created),
});
const intake: ConsentRecord = { system: "intake-2024", createdAt: null };

// The window is Europe/Moscow (UTC+3).
describe("043 EARS-7 — consent source", () => {
  it("043 EARS-7: a Bubble Creation Date on 2023-08-13 or 2023-08-14 Europe/Moscow gives no-evidence, the window edges in Moscow time", () => {
    // 2023-08-12 23:59 MSK — the day before the window.
    expect(personConsentSource([bubble("Aug 12, 2023 8:59 pm")])).toBe(
      "form-checkbox",
    );
    // 2023-08-13 00:00 MSK — the first minute of the window.
    expect(personConsentSource([bubble("Aug 12, 2023 9:00 pm")])).toBe(
      "no-evidence",
    );
    // 2023-08-14 23:59 MSK — the last minute of the window.
    expect(personConsentSource([bubble("Aug 14, 2023 8:59 pm")])).toBe(
      "no-evidence",
    );
    // 2023-08-15 00:00 MSK — the day after the window.
    expect(personConsentSource([bubble("Aug 14, 2023 9:00 pm")])).toBe(
      "form-checkbox",
    );
  });

  it("043 EARS-7: a WebUser-only person is form-checkbox, whatever its WebUser creation date", () => {
    expect(personConsentSource([webUser("Sun Aug 13 10:00:00 UTC 2023")])).toBe(
      "form-checkbox",
    );
  });

  it("043 EARS-7: a WebUser link proves no checkbox — a bulk Bubble user linked to a later WebUser row stays no-evidence", () => {
    expect(
      personConsentSource([
        bubble("Aug 13, 2023 10:00 am"),
        webUser("Wed Feb 07 10:00:00 UTC 2024"),
      ]),
    ).toBe("no-evidence");
  });

  it("043 EARS-7: a Bubble user with no parsed Creation Date is form-checkbox", () => {
    expect(personConsentSource([bubble("")])).toBe("form-checkbox");
    expect(personConsentSource([bubble("not a date")])).toBe("form-checkbox");
  });

  it("043 EARS-7: a merged person is no-evidence only when every dated Bubble record is in the window — one form registration outside it gives form-checkbox", () => {
    expect(
      personConsentSource([
        bubble("Aug 13, 2023 10:00 am"),
        bubble("Aug 14, 2023 10:00 am"),
        webUser("Mon Jan 01 10:00:00 UTC 2024"),
        bubble(""),
      ]),
    ).toBe("no-evidence");
    expect(
      personConsentSource([
        bubble("Aug 13, 2023 10:00 am"),
        bubble("Jan 05, 2024 9:30 pm"),
      ]),
    ).toBe("form-checkbox");
  });

  it("043 EARS-7: a person the 2024 intake alone brought in is no-evidence; beside another base the intake record proves nothing", () => {
    expect(personConsentSource([intake, intake])).toBe("no-evidence");
    expect(
      personConsentSource([intake, webUser("Mon Jan 01 10:00:00 UTC 2024")]),
    ).toBe("form-checkbox");
  });
});
