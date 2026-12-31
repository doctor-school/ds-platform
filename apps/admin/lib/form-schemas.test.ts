import { describe, expect, it } from "vitest";
import {
  eventEditFormSchema,
  EventFormSchema,
  type EventFormFields,
} from "./form-schemas";
import { translateIssue, type ZodIssueLike } from "./use-localized-resolver";

/**
 * 014 EARS-24 (#1741) — the «Это архивный эфир» branch of the ONE create/edit
 * event form. The checkbox does not open a second form; it turns the recording
 * block from decorative into required, which is a validation fact and therefore
 * asserted here rather than in the browser.
 */
const VALID_RUTUBE_CODE = "0123456789abcdef0123456789abcdef";

function fields(over: Partial<EventFormFields> = {}): EventFormFields {
  return {
    title: "Эфир до платформы",
    school: "Кардиошкола",
    startsAt: "2024-05-01T10:00",
    endsAt: "2024-05-01T11:00",
    cityTyped: false,
    settlementId: "",
    venueCity: "",
    venueTimeZone: "",
    durationMin: 60,
    description: "",
    venue: "",
    specialtiesText: "",
    specialtyLinks: [],
    legacy: false,
    recording: { kind: "edited", provider: "rutube", embedRef: "" },
    kindId: "44444444-4444-4444-8444-444444444444",
    participationFormat: "online",
    audience: "experts",
    projectId: "",
    hideSignUpCount: false,
    showPresenceCount: false,
    ...over,
  };
}

/** The stored event an edit form is opened on. */
const stored = {
  startsAt: "2024-05-01T07:00:00.000Z",
  durationMin: 60,
  participationFormat: "offline",
  venueCity: "Москва",
  venueTimeZone: "Europe/Moscow",
  origin: "platform",
} as const;

describe("EventFormSchema — «Скрыть число записавшихся» (007 EARS-12, #2913)", () => {
  it("007 EARS-12: the option is a plain boolean — on and off both validate, a missing value is refused", () => {
    expect(
      EventFormSchema.safeParse(fields({ hideSignUpCount: true })).success,
    ).toBe(true);
    expect(
      EventFormSchema.safeParse(fields({ hideSignUpCount: false })).success,
    ).toBe(true);
    const { hideSignUpCount: _omit, ...withoutOption } = fields();
    expect(EventFormSchema.safeParse(withoutOption).success).toBe(false);
  });
});

describe("EventFormSchema — «Показывать зрителям число участников» (007 EARS-13, #2911)", () => {
  it("007 EARS-13: the option is a plain boolean — on and off both validate, a missing value is refused", () => {
    expect(
      EventFormSchema.safeParse(fields({ showPresenceCount: true })).success,
    ).toBe(true);
    expect(
      EventFormSchema.safeParse(fields({ showPresenceCount: false })).success,
    ).toBe(true);
    const { showPresenceCount: _omit, ...withoutOption } = fields();
    expect(EventFormSchema.safeParse(withoutOption).success).toBe(false);
  });
});

describe("EventFormSchema — «Место проведения» (044 EARS-13, #2517)", () => {
  it("044 EARS-13: the venue is optional — empty and a typed place both validate, more than 300 characters is refused on the field", () => {
    expect(EventFormSchema.safeParse(fields({ venue: "" })).success).toBe(true);
    expect(
      EventFormSchema.safeParse(fields({ venue: "Москва, ГК «Милан»" }))
        .success,
    ).toBe(true);
    const tooLong = EventFormSchema.safeParse(
      fields({ venue: "м".repeat(301) }),
    );
    expect(tooLong.success).toBe(false);
    expect(tooLong.error!.issues.map((i) => i.path.join("."))).toEqual([
      "venue",
    ]);
  });
});

describe("EventFormSchema — kind, format and audience (012 EARS-26/29, #2509)", () => {
  it("012 EARS-29: an event with no chosen kind, format or audience is refused on each field", () => {
    const result = EventFormSchema.safeParse(
      fields({ kindId: "", participationFormat: "", audience: "" }),
    );
    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(
      expect.arrayContaining(["kindId", "participationFormat", "audience"]),
    );
  });

  it("012 EARS-30: the project link is optional — no project is a valid create", () => {
    expect(EventFormSchema.safeParse(fields({ projectId: "" })).success).toBe(
      true,
    );
  });
});

describe("EventFormSchema — legacy эфир", () => {
  it("014 EARS-24.1: legacy requires a recording embedRef of the provider's shape", () => {
    const empty = EventFormSchema.safeParse(fields({ legacy: true }));
    expect(empty.success).toBe(false);
    expect(
      empty.success
        ? []
        : empty.error.issues.map((issue) => issue.path.join(".")),
    ).toContain("recording.embedRef");

    // A reference of the WRONG provider shape is refused with the SSOT's own
    // per-provider tag — the same refinement the attach dialog runs, never a
    // re-typed rule.
    const malformed = EventFormSchema.safeParse(
      fields({
        legacy: true,
        recording: { kind: "edited", provider: "rutube", embedRef: "ччсапп" },
      }),
    );
    expect(malformed.success).toBe(false);

    const ok = EventFormSchema.safeParse(
      fields({
        legacy: true,
        // No «Школа / серия»: an эфир that predates the platform routinely
        // predates the series taxonomy, and the SSOT legacy body defaults it
        // to "" — so the form must not demand what the API does not.
        school: "",
        recording: {
          kind: "edited",
          provider: "rutube",
          embedRef: VALID_RUTUBE_CODE,
        },
      }),
    );
    expect(ok.success).toBe(true);
  });

  it("014 EARS-24.2: platform ignores recording fields", () => {
    // Unchecked is today's behaviour byte-for-byte: an untouched recording block
    // is not a validation error, because a platform event carries no recording
    // at creation time at all.
    expect(EventFormSchema.safeParse(fields()).success).toBe(true);
    expect(
      EventFormSchema.safeParse(
        fields({
          recording: { kind: "edited", provider: "rutube", embedRef: "ччсапп" },
        }),
      ).success,
    ).toBe(true);
  });

  it("014 EARS-24.7: editing a legacy эфир saves without a recording block", () => {
    // On EDIT `legacy` is not a checkbox but the server's `origin`, and the
    // «Запись» block is not rendered at all — recordings belong to the «Записи»
    // tab by then. Requiring one here made an existing архивный эфир unsavable
    // (#1849 review BLOCKER), so the edit schema drops the requirement while
    // keeping every other rule (here: the optional «Школа / серия»).
    const editing = fields({ legacy: true, school: "" });
    expect(EventFormSchema.safeParse(editing).success).toBe(false);
    expect(
      eventEditFormSchema({ ...stored, origin: "legacy" }).safeParse(editing)
        .success,
    ).toBe(true);
  });
});

describe("EventFormSchema — one field per audience (#2612)", () => {
  const link = {
    specialtyId: "44444444-4444-4444-8444-444444444444",
    name: "Терапия",
    isPrimary: true,
  };

  it("007 EARS-1: only the field of the chosen audience is checked and kept", () => {
    const both = {
      specialtyLinks: [link],
      specialtiesText: "Подкастер",
    };
    const doctors = EventFormSchema.parse(
      fields({ ...both, audience: "doctors" }),
    );
    expect(doctors.specialtyLinks).toEqual([link]);
    expect(doctors.specialtiesText).toBe("");
    const experts = EventFormSchema.parse(
      fields({ ...both, audience: "experts" }),
    );
    expect(experts.specialtyLinks).toEqual([]);
    expect(experts.specialtiesText).toBe("Подкастер");
    // A text too long to save does not block an event it is not a field of.
    expect(
      EventFormSchema.safeParse(
        fields({ audience: "doctors", specialtiesText: "a".repeat(101) }),
      ).success,
    ).toBe(true);
  });

  it("007 EARS-1: rows without one primary mark are refused", () => {
    expect(
      EventFormSchema.safeParse(
        fields({
          audience: "doctors",
          specialtyLinks: [{ ...link, isPrimary: false }],
        }),
      ).success,
    ).toBe(false);
  });
});

describe("EventFormSchema — the city of an in-person event (007 EARS-26)", () => {
  const paths = (over: Partial<EventFormFields>, schema = EventFormSchema) => {
    const result = schema.safeParse(
      fields({ participationFormat: "offline", ...over }),
    );
    return result.success
      ? []
      : result.error.issues.map((issue) => String(issue.path[0]));
  };

  it("007 EARS-26: a new in-person event needs a city, and a typed one its zone", () => {
    expect(paths({})).toEqual(["venueCity"]);
    expect(paths({ cityTyped: true, venueCity: "Дубай" })).toEqual([
      "venueTimeZone",
    ]);
    expect(
      paths({
        cityTyped: true,
        venueCity: "Дубай",
        venueTimeZone: "Asia/Dubai",
      }),
    ).toEqual([]);
    expect(paths({ participationFormat: "hybrid" })).toEqual([]);
    expect(paths({ participationFormat: "online" })).toEqual([]);
  });

  it("007 EARS-26: an in-person event that never had a city is saved without one", () => {
    const without = { ...stored, venueCity: null, venueTimeZone: null };
    expect(paths({}, eventEditFormSchema(without))).toEqual([]);
    expect(paths({}, eventEditFormSchema(stored))).toEqual(["venueCity"]);
  });

  it("007 EARS-26, EARS-27: an impossible and an unfinished date or time are refused at their field with their own text", () => {
    const refusals = (over: Partial<EventFormFields>) => {
      const result = EventFormSchema.safeParse(
        fields({
          participationFormat: "offline",
          cityTyped: true,
          venueCity: "Дубай",
          venueTimeZone: "Asia/Dubai",
          ...over,
        }),
      );
      return result.success
        ? []
        : result.error.issues.map((issue) => [
            String(issue.path[0]),
            translateIssue(issue as ZodIssueLike, (key) => key),
          ]);
    };
    expect(refusals({})).toEqual([]);
    for (const field of ["startsAt", "endsAt"]) {
      for (const [typed, message] of [
        ["31.02.2031 10:00", "dateTimeImpossible"],
        ["23.04.2031 25:00", "dateTimeImpossible"],
        ["23.04.2031 1", "dateTimeUnfinished"],
        ["23.", "dateTimeUnfinished"],
        ["", "dateTime"],
      ]) {
        expect(refusals({ [field]: typed })).toEqual([[field, message]]);
      }
    }
  });

  it("007 EARS-28: a time the clocks of the city skip is refused at the start", () => {
    expect(
      paths({
        cityTyped: true,
        venueCity: "Берлин",
        venueTimeZone: "Europe/Berlin",
        startsAt: "2027-03-28T02:30",
        endsAt: "2027-03-28T12:00",
      }),
    ).toEqual(["startsAt"]);
  });
});
