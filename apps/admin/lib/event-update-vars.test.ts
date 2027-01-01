import { describe, expect, it } from "vitest";
import type { EventFormValues } from "@/components/event-form";
import { eventUpdateVars } from "./event-update-vars";

/**
 * 014 EARS-24 (#1741) Mode-a rework — an архивный эфир authored with an EMPTY
 * «Школа / серия» must stay editable.
 *
 * `LegacyBroadcastCreateBody.school` is `.max(200).default("")`, so a legacy эфир
 * legitimately carries no school; `UpdateEventRequest.school` is `.min(1).optional()`,
 * so the update either carries a non-empty school or omits the key. The edit page
 * used to send `school: ""` unconditionally, which the api refused with a 400 the
 * operator could only read as the generic «Не удалось сохранить изменения.» — an
 * эфир that could be created and never saved again. The rule is the client's to
 * apply because the server contract is the right one: absent ≠ blank.
 */
const base: EventFormValues = {
  title: "Эфир",
  school: "",
  startsAt: "2026-09-03T10:00",
  endsAt: "2026-09-03T11:00",
  city: {
    cityTyped: false,
    settlementId: "",
    venueCity: "",
    venueTimeZone: "",
  },
  durationMin: 60,
  description: "",
  specialties: [],
  specialtyLinks: [],
  venue: null,
  programPdf: null,
  legacy: false,
  recording: null,
  kindId: "22222222-2222-4222-8222-222222222222",
  participationFormat: "online",
  audience: "experts",
  projectId: null,
  hideSignUpCount: false,
  showPresenceCount: false,
};

describe("eventUpdateVars", () => {
  it("014 EARS-24.8: a legacy эфир with an empty school omits the key entirely", () => {
    const vars = eventUpdateVars(base, { legacy: true, version: 3 });
    expect("school" in vars).toBe(false);
    expect(vars.school).toBeUndefined();
  });

  it("014 EARS-24.9: a legacy эфир whose school is only whitespace omits the key too", () => {
    const vars = eventUpdateVars(
      { ...base, school: "   " },
      { legacy: true, version: 3 },
    );
    expect("school" in vars).toBe(false);
  });

  it("014 EARS-24.10: a legacy эфир with a school still sends it, verbatim", () => {
    const vars = eventUpdateVars(
      { ...base, school: "Кардиошкола" },
      { legacy: true, version: 3 },
    );
    expect(vars.school).toBe("Кардиошкола");
  });

  it("014 EARS-24.11: a platform event keeps the required rule — the empty value is sent and the api refuses it", () => {
    const vars = eventUpdateVars(base, { legacy: false, version: 3 });
    expect("school" in vars).toBe(true);
    expect(vars.school).toBe("");
  });

  it("014 EARS-24.12: every other authored field is carried through unchanged", () => {
    const values: EventFormValues = {
      ...base,
      school: "Кардиошкола",
      description: "Описание",
      specialties: ["cardiology"],
      specialtyLinks: [],
      venue: "Москва, ГК «Милан»",
    };
    expect(eventUpdateVars(values, { legacy: false, version: 3 })).toEqual({
      version: 3,
      title: "Эфир",
      school: "Кардиошкола",
      startsAtMsk: "2026-09-03T10:00",
      durationMin: 60,
      description: "Описание",
      specialties: ["cardiology"],
      venue: "Москва, ГК «Милан»",
      programPdf: null,
      kindId: "22222222-2222-4222-8222-222222222222",
      participationFormat: "online",
      audience: "experts",
      hideSignUpCount: false,
      showPresenceCount: false,
    });
  });

  it("007 EARS-27: an in-person event sends its start and end; an архивный эфир of the same format its start in МСК and the minutes", () => {
    const inPerson = { ...base, participationFormat: "offline" as const };
    const platform = eventUpdateVars(inPerson, { legacy: false, version: 3 });
    expect(platform).toMatchObject({
      startsAtLocal: "2026-09-03T10:00",
      endsAtLocal: "2026-09-03T11:00",
    });
    expect(platform).not.toHaveProperty("durationMin");
    const legacy = eventUpdateVars(inPerson, { legacy: true, version: 3 });
    expect(legacy).toMatchObject({
      startsAtMsk: "2026-09-03T10:00",
      durationMin: 60,
    });
    expect(legacy).not.toHaveProperty("endsAtLocal");
  });

  it("#2612: the update names only the field its audience has", () => {
    const specialtyLinks = [
      {
        specialtyId: "33333333-3333-4333-8333-333333333333",
        isPrimary: true,
      },
    ];
    const doctors = eventUpdateVars(
      { ...base, audience: "doctors", specialtyLinks },
      { legacy: false, version: 3 },
    );
    expect(doctors.specialtyLinks).toEqual(specialtyLinks);
    expect("specialties" in doctors).toBe(false);
    const experts = eventUpdateVars(
      { ...base, specialties: ["Подкастер"] },
      { legacy: false, version: 3 },
    );
    expect(experts.specialties).toEqual(["Подкастер"]);
    expect("specialtyLinks" in experts).toBe(false);
  });

  it("007 EARS-12: the update carries «Скрыть число записавшихся» as the editor left it — on and off alike", () => {
    expect(
      eventUpdateVars(
        { ...base, hideSignUpCount: true },
        { legacy: false, version: 3 },
      ).hideSignUpCount,
    ).toBe(true);
    expect(
      eventUpdateVars(
        { ...base, hideSignUpCount: false },
        { legacy: true, version: 3 },
      ).hideSignUpCount,
    ).toBe(false);
  });

  it("007 EARS-13: the update carries «Показывать зрителям число участников» as the editor left it — on and off alike", () => {
    expect(
      eventUpdateVars(
        { ...base, showPresenceCount: true },
        { legacy: false, version: 3 },
      ).showPresenceCount,
    ).toBe(true);
    expect(
      eventUpdateVars(
        { ...base, showPresenceCount: false },
        { legacy: true, version: 3 },
      ).showPresenceCount,
    ).toBe(false);
  });

  it("012 EARS-26/29: the update carries the kind, the participation format and the audience, and never a project link", () => {
    const vars = eventUpdateVars(
      {
        ...base,
        school: "Кардиошкола",
        participationFormat: "hybrid",
        audience: "doctors",
        projectId: "33333333-3333-4333-8333-333333333333",
      },
      { legacy: false, version: 3 },
    );
    expect(vars).toMatchObject({
      kindId: "22222222-2222-4222-8222-222222222222",
      participationFormat: "hybrid",
      audience: "doctors",
    });
    expect("projectId" in vars).toBe(false);
  });

  it("#4609: the event body never carries the free-text partner — an event's partners are links edited on its «Партнёры» tab", () => {
    const vars = eventUpdateVars(
      { ...base, school: "Кардиошкола" },
      { legacy: false, version: 3 },
    );
    expect("partnerRef" in vars).toBe(false);
  });

  it("007 EARS-25: the version the save is conditional on rides beside the fields", () => {
    expect(
      eventUpdateVars(
        { ...base, school: "Школа" },
        { legacy: false, version: 7 },
      ).version,
    ).toBe(7);
  });
});
