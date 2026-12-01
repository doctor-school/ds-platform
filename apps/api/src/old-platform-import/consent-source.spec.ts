import { describe, expect, it } from "vitest";

import { consentSource } from "./consent-source.js";
import type { JoinedPerson } from "./join.js";

/**
 * 043 EARS-7 — the consent source of a person, from the Bubble `Creation
 * Date` of the person's rows. Every value is synthetic (made-up ids, no
 * address or name).
 */
const bubble = (creationDate: string): JoinedPerson["bubbleRow"] => ({
  "unique id": "b-synthetic",
  "Creation Date": creationDate,
});

const member = (
  bubbleRow: JoinedPerson["bubbleRow"],
  webUserCreated?: string,
): Pick<JoinedPerson, "bubbleRow" | "webUserRows"> => ({
  bubbleRow,
  webUserRows:
    webUserCreated === undefined
      ? []
      : [{ id: "w-synthetic", "@dateCreated": webUserCreated }],
});

// Bubble dates are read as UTC; the window is Europe/Moscow (UTC+3).
describe("043 EARS-7 — consent source", () => {
  it("043 EARS-7: a Bubble Creation Date on 2023-08-13 or 2023-08-14 Europe/Moscow gives bulk-2023, the window edges in Moscow time", () => {
    // 2023-08-12 23:59 MSK — the day before the window.
    expect(consentSource([member(bubble("Aug 12, 2023 8:59 pm"))])).toBe(
      "form-registrant",
    );
    // 2023-08-13 00:00 MSK — the first minute of the window.
    expect(consentSource([member(bubble("Aug 12, 2023 9:00 pm"))])).toBe(
      "bulk-2023",
    );
    // 2023-08-14 23:59 MSK — the last minute of the window.
    expect(consentSource([member(bubble("Aug 14, 2023 8:59 pm"))])).toBe(
      "bulk-2023",
    );
    // 2023-08-15 00:00 MSK — the day after the window.
    expect(consentSource([member(bubble("Aug 14, 2023 9:00 pm"))])).toBe(
      "form-registrant",
    );
  });

  it("043 EARS-7: a WebUser-only person is form-registrant, whatever its WebUser creation date", () => {
    expect(consentSource([member(null, "Sun Aug 13 10:00:00 UTC 2023")])).toBe(
      "form-registrant",
    );
  });

  it("043 EARS-7: a WebUser link proves no checkbox — a bulk Bubble user linked to a later WebUser row stays bulk-2023", () => {
    expect(
      consentSource([
        member(bubble("Aug 13, 2023 10:00 am"), "Wed Feb 07 10:00:00 UTC 2024"),
      ]),
    ).toBe("bulk-2023");
  });

  it("043 EARS-7: a Bubble user with no parsed Creation Date is form-registrant", () => {
    expect(consentSource([member(bubble(""))])).toBe("form-registrant");
    expect(consentSource([member(bubble("not a date"))])).toBe(
      "form-registrant",
    );
  });

  it("043 EARS-7: a merged person is bulk-2023 only when every dated member Bubble row is in the window — one form registration outside it gives form-registrant", () => {
    expect(
      consentSource([
        member(bubble("Aug 13, 2023 10:00 am")),
        member(bubble("Aug 14, 2023 10:00 am")),
        member(null, "Mon Jan 01 10:00:00 UTC 2024"),
        member(bubble("")),
      ]),
    ).toBe("bulk-2023");
    expect(
      consentSource([
        member(bubble("Aug 13, 2023 10:00 am")),
        member(bubble("Jan 05, 2024 9:30 pm")),
      ]),
    ).toBe("form-registrant");
  });
});
