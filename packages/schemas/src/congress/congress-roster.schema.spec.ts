import { describe, expect, it } from "vitest";
import {
  CONGRESS_ROSTER_PAGE_SIZE_DEFAULT,
  CONGRESS_ROSTER_PAGE_SIZE_MAX,
  CONGRESS_ROSTER_SEARCH_MAX,
  CONGRESS_ROSTER_SORT_DEFAULT,
  CONGRESS_ROSTER_SORT_KEYS,
  CongressRosterListSchema,
  CongressRosterQuerySchema,
  CongressRosterRowSchema,
} from "./congress-roster.schema.js";
import {
  CongressAttendanceParamsSchema,
  CongressAttendanceRequestSchema,
} from "./congress-attendance.schema.js";

/**
 * 044 EARS-18 — the contract of the admin roster read, asserted where it is
 * declared. The query arrives from a URL, so every value is a string: these
 * cases fix the coercion, the defaults and the bounds that the controller's
 * `safeParse` turns into a 400, and the row/envelope shape the registrar's
 * screen is allowed to rely on.
 */

const ROW = {
  registrationId: "11111111-1111-4111-8111-111111111111",
  fullName: "Иванова Мария Петровна",
  specialtyName: "Кардиология",
  workplace: "ГКБ №1",
  city: "Москва",
  region: "Москва",
  phone: "+79001112233",
  email: "a@ds.test",
  registeredAt: "2026-11-01T07:00:00.000Z",
  confirmationMailStatus: "sent" as const,
  possibleDuplicate: false,
  attendance: [
    { day: "2027-04-23", present: true },
    { day: "2027-04-24", present: false },
  ],
};

describe("CongressRosterQuerySchema", () => {
  it("044 EARS-18.6: an empty query is the AdminDataList baseline page — page 1, the default size, no search term", () => {
    expect(CongressRosterQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: CONGRESS_ROSTER_PAGE_SIZE_DEFAULT,
    });
  });

  it("044 EARS-18.6.1: the string values a URL carries are coerced to numbers", () => {
    expect(
      CongressRosterQuerySchema.parse({ page: "3", pageSize: "50" }),
    ).toEqual({ page: 3, pageSize: 50 });
  });

  it("044 EARS-18.6.2: a page size above the ceiling is refused rather than clamped — the 400 branch of the route", () => {
    expect(
      CongressRosterQuerySchema.safeParse({
        pageSize: String(CONGRESS_ROSTER_PAGE_SIZE_MAX + 1),
      }).success,
    ).toBe(false);
    expect(
      CongressRosterQuerySchema.safeParse({
        pageSize: String(CONGRESS_ROSTER_PAGE_SIZE_MAX),
      }).success,
    ).toBe(true);
  });

  it("044 EARS-18.6.3: page 0, a negative page and a fractional page are refused — a pager coordinate is a whole position", () => {
    for (const page of ["0", "-1", "1.5"]) {
      expect(
        CongressRosterQuerySchema.safeParse({ page }).success,
        `page=${page}`,
      ).toBe(false);
    }
  });

  it("044 EARS-18.6.4: the search term is trimmed and bounded at the 007 admin-list maximum", () => {
    expect(CongressRosterQuerySchema.parse({ q: "  Иванова  " }).q).toBe(
      "Иванова",
    );
    expect(
      CongressRosterQuerySchema.safeParse({
        q: "x".repeat(CONGRESS_ROSTER_SEARCH_MAX),
      }).success,
    ).toBe(true);
    expect(
      CongressRosterQuerySchema.safeParse({
        q: "x".repeat(CONGRESS_ROSTER_SEARCH_MAX + 1),
      }).success,
    ).toBe(false);
  });
});

describe("CongressRosterRowSchema", () => {
  it("044 EARS-18.7: a full row parses with every desk cell present", () => {
    expect(CongressRosterRowSchema.parse(ROW)).toEqual(ROW);
  });

  it("044 EARS-18.7.1: EARS-16 — every answer-derived cell is nullable, so a platform-origin row with nothing to show is still a valid row", () => {
    const empty = {
      ...ROW,
      specialtyName: null,
      workplace: null,
      city: null,
      region: null,
      phone: null,
      email: null,
      confirmationMailStatus: null,
    };
    expect(CongressRosterRowSchema.parse(empty)).toEqual(empty);
  });

  it("044 EARS-18.7.2: fullName is never null — it is the one cell the roster always renders, empty string at worst", () => {
    expect(
      CongressRosterRowSchema.safeParse({ ...ROW, fullName: null }).success,
    ).toBe(false);
    expect(
      CongressRosterRowSchema.parse({ ...ROW, fullName: "" }).fullName,
    ).toBe("");
  });

  it("044 EARS-18.7.3: the confirmation-letter outcome is the EARS-27 pair or nothing — no free-form status leaks onto the row", () => {
    expect(
      CongressRosterRowSchema.safeParse({
        ...ROW,
        confirmationMailStatus: "queued",
      }).success,
    ).toBe(false);
  });
});

describe("CongressRosterListSchema", () => {
  it("044 EARS-18.8: the envelope carries the rows, the page coordinates, the whole-event total and the event header", () => {
    const list = {
      items: [ROW],
      page: 1,
      pageSize: 20,
      total: 1,
      event: {
        id: "22222222-2222-4222-8222-222222222222",
        slug: "congress-2027",
        title: "Конгресс-2027",
        startsAt: "2026-11-20T09:00:00.000Z",
        format: "offline",
        venueTimeZone: null,
      },
      congressDays: ["2027-04-23", "2027-04-24"],
    };
    expect(CongressRosterListSchema.parse(list)).toEqual(list);
  });

  it("044 EARS-18.8.1: an empty roster of a real event is a valid page — zero rows, total zero, header still present", () => {
    const parsed = CongressRosterListSchema.parse({
      items: [],
      page: 1,
      pageSize: 20,
      total: 0,
      event: {
        id: "22222222-2222-4222-8222-222222222222",
        slug: "congress-2027",
        title: "Конгресс-2027",
        startsAt: "2026-11-20T09:00:00.000Z",
        format: "offline",
        venueTimeZone: null,
      },
      congressDays: ["2027-04-23", "2027-04-24"],
    });
    expect(parsed.items).toEqual([]);
    expect(parsed.total).toBe(0);
  });

  it("044 EARS-18.8.2: a negative total is refused — the pager's denominator cannot be less than nothing", () => {
    expect(
      CongressRosterListSchema.safeParse({
        items: [],
        page: 1,
        pageSize: 20,
        total: -1,
        event: {
          id: "22222222-2222-4222-8222-222222222222",
          slug: "congress-2027",
          title: "Конгресс-2027",
          startsAt: "2026-11-20T09:00:00.000Z",
          format: "offline",
          venueTimeZone: null,
        },
        congressDays: [],
      }).success,
    ).toBe(false);
  });
});

describe("044 EARS-34 — attendance on the roster contract", () => {
  it("044 EARS-34.9: the query takes attendanceDay + present, and present alone is refused", () => {
    expect(
      CongressRosterQuerySchema.parse({
        attendanceDay: "2027-04-23",
        present: "marked",
      }),
    ).toMatchObject({ attendanceDay: "2027-04-23", present: "marked" });
    expect(
      CongressRosterQuerySchema.parse({ attendanceDay: "2027-04-23" }),
    ).toMatchObject({ attendanceDay: "2027-04-23" });
    expect(
      CongressRosterQuerySchema.safeParse({ present: "unmarked" }).success,
    ).toBe(false);
    expect(
      CongressRosterQuerySchema.safeParse({
        attendanceDay: "2027-04-23",
        present: "yes",
      }).success,
    ).toBe(false);
    expect(
      CongressRosterQuerySchema.safeParse({ attendanceDay: "23.04.2027" })
        .success,
    ).toBe(false);
  });

  it("044 EARS-34.10: a row's attendance is a list of { day, present } — a non-date day is refused", () => {
    expect(
      CongressRosterRowSchema.safeParse({
        ...ROW,
        attendance: [{ day: "2027-04-31", present: true }],
      }).success,
    ).toBe(false);
    expect(
      CongressRosterRowSchema.safeParse({ ...ROW, attendance: undefined })
        .success,
    ).toBe(false);
  });
});

describe("044 EARS-34 — a mark on a former day of the event", () => {
  it("044 EARS-34.12: `former` is carried only as true", () => {
    const former = { day: "2027-04-22", present: true, former: true };
    expect(
      CongressRosterRowSchema.parse({ ...ROW, attendance: [former] })
        .attendance,
    ).toEqual([former]);
    expect(
      CongressRosterRowSchema.safeParse({
        ...ROW,
        attendance: [{ ...former, former: false }],
      }).success,
    ).toBe(false);
  });
});

describe("044 EARS-34 — the attendance mark contract", () => {
  it("044 EARS-34.11: the body is exactly { present: boolean } and the path day is an ISO date", () => {
    expect(CongressAttendanceRequestSchema.parse({ present: false })).toEqual({
      present: false,
    });
    expect(
      CongressAttendanceRequestSchema.safeParse({ present: "true" }).success,
    ).toBe(false);
    expect(
      CongressAttendanceRequestSchema.safeParse({ present: true, day: "x" })
        .success,
    ).toBe(false);
    expect(
      CongressAttendanceParamsSchema.safeParse({
        registrationId: ROW.registrationId,
        day: "2027-04-23",
      }).success,
    ).toBe(true);
    expect(
      CongressAttendanceParamsSchema.safeParse({
        registrationId: ROW.registrationId,
        day: "2027-04-23T00:00:00Z",
      }).success,
    ).toBe(false);
  });
});

describe("044 EARS-22 — the roster sort on the list query", () => {
  it("044 EARS-22.1: sort takes exactly the visible sortable keys (EARS-37) in both directions; no sort keeps the default registration-date ascending order", () => {
    expect([...CONGRESS_ROSTER_SORT_KEYS]).toEqual([
      "fullName",
      "specialty",
      "city",
      "phone",
      "registeredAt",
      "presence",
    ]);
    expect(CONGRESS_ROSTER_SORT_DEFAULT).toEqual({
      sort: "registeredAt",
      dir: "asc",
    });
    for (const sort of CONGRESS_ROSTER_SORT_KEYS.filter(
      (k) => k !== "presence",
    )) {
      for (const dir of ["asc", "desc"] as const) {
        expect(CongressRosterQuerySchema.parse({ sort, dir })).toMatchObject({
          sort,
          dir,
        });
      }
    }
    // Absent = today's order; the query carries nothing it was not given.
    expect(CongressRosterQuerySchema.parse({})).not.toHaveProperty("sort");
  });

  it("044 EARS-37.1: the columns that left the table — workplace, region, email, mail status — and the row counter are not sort keys; an unknown direction is refused", () => {
    for (const sort of [
      "workplace",
      "region",
      "email",
      "confirmationMailStatus",
      "number",
      "registrationId",
    ]) {
      expect(CongressRosterQuerySchema.safeParse({ sort }).success, sort).toBe(
        false,
      );
    }
    expect(
      CongressRosterQuerySchema.safeParse({ sort: "city", dir: "up" }).success,
    ).toBe(false);
  });

  it("044 EARS-37.2: sort=presence orders by the mark of a chosen congress day, so it is refused without attendanceDay", () => {
    expect(
      CongressRosterQuerySchema.safeParse({ sort: "presence", dir: "desc" })
        .success,
    ).toBe(false);
    expect(
      CongressRosterQuerySchema.parse({
        sort: "presence",
        dir: "desc",
        attendanceDay: "2027-04-24",
      }),
    ).toMatchObject({
      sort: "presence",
      dir: "desc",
      attendanceDay: "2027-04-24",
    });
  });
});

describe("044 EARS-23 — the roster filters on the list query", () => {
  it("044 EARS-23.11: every filter is optional and the text ones are trimmed; a blank text filter is no filter", () => {
    expect(CongressRosterQuerySchema.parse({})).not.toHaveProperty("name");
    expect(
      CongressRosterQuerySchema.parse({
        name: "  Иванова ",
        workplace: " ГКБ ",
        email: " a@b ",
        phone: " 8 900 ",
        city: " Москва ",
        region: " Московская область ",
      }),
    ).toMatchObject({
      name: "Иванова",
      workplace: "ГКБ",
      email: "a@b",
      phone: "8 900",
      city: "Москва",
      region: "Московская область",
    });
    expect(CongressRosterQuerySchema.parse({ name: "   " })).toMatchObject({
      name: "",
    });
    expect(
      CongressRosterQuerySchema.safeParse({
        name: "x".repeat(CONGRESS_ROSTER_SEARCH_MAX + 1),
      }).success,
    ).toBe(false);
  });

  it("044 EARS-23.12: a phone filter must carry at least one digit", () => {
    expect(CongressRosterQuerySchema.safeParse({ phone: "abc" }).success).toBe(
      false,
    );
    expect(CongressRosterQuerySchema.safeParse({ phone: "+7" }).success).toBe(
      true,
    );
  });

  it("044 EARS-23.13: specialtyId is a directory uuid; mailStatus is sent, failed or none", () => {
    expect(
      CongressRosterQuerySchema.safeParse({ specialtyId: "cardiology" })
        .success,
    ).toBe(false);
    for (const mailStatus of ["sent", "failed", "none"]) {
      expect(CongressRosterQuerySchema.parse({ mailStatus })).toMatchObject({
        mailStatus,
      });
    }
    expect(
      CongressRosterQuerySchema.safeParse({ mailStatus: "pending" }).success,
    ).toBe(false);
  });

  it("044 EARS-23.14: the registration range is two ISO calendar days, either end optional, and from after to is refused", () => {
    expect(
      CongressRosterQuerySchema.parse({
        registeredFrom: "2027-03-02",
        registeredTo: "2027-03-02",
      }),
    ).toMatchObject({
      registeredFrom: "2027-03-02",
      registeredTo: "2027-03-02",
    });
    expect(
      CongressRosterQuerySchema.safeParse({ registeredTo: "2027-03-01" })
        .success,
    ).toBe(true);
    const inverted = CongressRosterQuerySchema.safeParse({
      registeredFrom: "2027-03-03",
      registeredTo: "2027-03-02",
    });
    expect(inverted.success).toBe(false);
    expect(inverted.error?.issues[0]?.path).toEqual(["registeredTo"]);
    for (const bad of ["03.03.2027", "2027-02-30", "2027-03-02T00:00:00Z"]) {
      expect(
        CongressRosterQuerySchema.safeParse({ registeredFrom: bad }).success,
        bad,
      ).toBe(false);
    }
  });
});

describe("044 EARS-31 — «возможный дубль» on the roster contract", () => {
  it("044 EARS-31.5: the query takes possibleDuplicate as yes or no; absent is no filter, anything else is refused", () => {
    expect(
      CongressRosterQuerySchema.parse({}).possibleDuplicate,
    ).toBeUndefined();
    for (const possibleDuplicate of ["yes", "no"]) {
      expect(
        CongressRosterQuerySchema.parse({ possibleDuplicate }),
      ).toMatchObject({ possibleDuplicate });
    }
    for (const bad of ["true", "false", "maybe", ""]) {
      expect(
        CongressRosterQuerySchema.safeParse({ possibleDuplicate: bad }).success,
        bad,
      ).toBe(false);
    }
  });

  it("044 EARS-31.6: every row carries the marker as a boolean — never missing, never null", () => {
    expect(
      CongressRosterRowSchema.parse({ ...ROW, possibleDuplicate: true })
        .possibleDuplicate,
    ).toBe(true);
    for (const possibleDuplicate of [undefined, null, "yes"]) {
      expect(
        CongressRosterRowSchema.safeParse({ ...ROW, possibleDuplicate })
          .success,
      ).toBe(false);
    }
  });
});

describe("003 EARS-26 — the roster's hide-staff filter (#2518)", () => {
  it("EARS-26: hideStaff is a URL boolean — absent shows staff, true hides them, false shows them, anything else is refused", () => {
    expect(CongressRosterQuerySchema.parse({}).hideStaff).toBeUndefined();
    expect(
      CongressRosterQuerySchema.parse({ hideStaff: "true" }).hideStaff,
    ).toBe(true);
    expect(
      CongressRosterQuerySchema.parse({ hideStaff: "false" }).hideStaff,
    ).toBe(false);
    for (const bad of ["yes", "1", ""]) {
      expect(
        CongressRosterQuerySchema.safeParse({ hideStaff: bad }).success,
        bad,
      ).toBe(false);
    }
  });
});
