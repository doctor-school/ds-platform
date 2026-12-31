import { describe, expect, it } from "vitest";
import type { EventAdminDetail } from "@ds/schemas";
import {
  FORM_SAVED_RESET_OPTIONS,
  FORM_SYNC_RESET_OPTIONS,
  eventFormFields,
  streamConfigFields,
} from "./event-form-fields";

/**
 * #1593 owner Stage-B finding (2026-09-01) — 007 EARS-2 / EARS-3 form fields as a
 * PROJECTION of the server aggregate, not a mount-time snapshot.
 *
 * The stale-refusal copy promises «Данные на этой странице уже обновлены до
 * актуального состояния». Before this, only the badge and the action bar honoured
 * that promise: the edit form and the stream form were seeded once through
 * `defaultValues` and then never followed the refetched detail, so the sentence
 * was false about every field the operator could see. Making it true means the
 * forms re-derive from each refetched detail — and, because an operator may be
 * mid-edit when someone else's write lands, they re-derive WITHOUT discarding
 * what that operator has typed ({@link FORM_SYNC_RESET_OPTIONS}).
 */
const detail = {
  id: "11111111-1111-4111-8111-111111111111",
  version: 7,
  title: "Кардиология сегодня",
  school: "Кардиология",
  startsAt: "2026-09-10T07:00:00.000Z",
  durationMin: 90,
  description: "Описание",
  venue: "Москва, ГК «Милан»",
  specialties: ["cardiology", "therapy"],
  streamConfig: { provider: "rutube", embedRef: "abc123" },
  kind: {
    id: "44444444-4444-4444-8444-444444444444",
    slug: "efir",
    title: "Эфир",
  },
  participationFormat: "online",
  origin: "platform",
  audience: "experts",
} as unknown as EventAdminDetail;

describe("007 EARS-2/EARS-3 form fields projection (#1593)", () => {
  it("EARS-2: the edit fields are derived from the detail — title, school, МСК wall clock, duration, description and the comma-joined specialties", () => {
    const fields = eventFormFields(detail);
    expect(fields.title).toBe("Кардиология сегодня");
    expect(fields.school).toBe("Кардиология");
    // 07:00Z is 10:00 МСК (UTC+3), rendered as the raw `datetime-local` value.
    expect(fields.startsAt).toBe("2026-09-10T10:00");
    expect(fields.durationMin).toBe(90);
    expect(fields.description).toBe("Описание");
    // 044 EARS-13 (#2517) — «Место проведения».
    expect(fields.venue).toBe("Москва, ГК «Милан»");
    expect(fields.specialtiesText).toBe("cardiology, therapy");
  });

  it("007 EARS-27: the end of a stored event is its length by the clock the form reads: the city's in person, МСК without a city and for an архивный эфир", () => {
    const inPerson = {
      ...detail,
      participationFormat: "offline",
      venueCity: "Владивосток",
      venueTimeZone: "Asia/Vladivostok",
      startsAt: "2027-04-23T00:00:00.000Z",
      durationMin: 1920,
    } as EventAdminDetail;
    expect(eventFormFields(inPerson)).toMatchObject({
      startsAt: "2027-04-23T10:00",
      endsAt: "2027-04-24T18:00",
      durationMin: 1920,
    });
    expect(
      eventFormFields({
        ...inPerson,
        venueCity: null,
        venueTimeZone: null,
        durationMin: 2880,
      }),
    ).toMatchObject({
      startsAt: "2027-04-23T03:00",
      endsAt: "2027-04-25T03:00",
    });
    expect(eventFormFields({ ...inPerson, origin: "legacy" }).startsAt).toBe(
      "2027-04-23T03:00",
    );
  });

  it("#2612: the specialties are copied from the detail in their order, never shared with it", () => {
    const specialtyLinks = [
      { specialtyId: "b", name: "Хирургия", isPrimary: false },
      { specialtyId: "a", name: "Терапия", isPrimary: true },
    ];
    const fields = eventFormFields({ ...detail, specialtyLinks });
    expect(fields.specialtyLinks).toEqual(specialtyLinks);
    expect(fields.specialtyLinks[0]).not.toBe(specialtyLinks[0]);
  });

  it("012 EARS-24: the projection carries no free-text speaker list — event experts are the only speaker source", () => {
    const fields = eventFormFields(detail);
    expect(fields).not.toHaveProperty("speakers");
  });

  it("EARS-2: with no detail (the create surface) the projection is the empty authoring form, never undefined fields", () => {
    const fields = eventFormFields(undefined);
    expect(fields).toEqual({
      title: "",
      school: "",
      startsAt: "",
      endsAt: "",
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
      // 012 EARS-26/29/30 — no kind, no format and no audience are preselected:
      // the editor chooses them, and only a linked project prefills the audience.
      kindId: "",
      participationFormat: "",
      audience: "",
      projectId: "",
      // 007 EARS-12 (#2913, #3479) — «Скрыть число записавшихся» starts ticked.
      hideSignUpCount: true,
      // 007 EARS-13 (#2911) — «Показывать зрителям число участников» starts off.
      showPresenceCount: false,
    });
  });

  it("007 EARS-12: the editor pre-fills «Скрыть число записавшихся» from the detail — on stays on, off stays off", () => {
    expect(
      eventFormFields({ ...detail, hideSignUpCount: true }).hideSignUpCount,
    ).toBe(true);
    expect(
      eventFormFields({ ...detail, hideSignUpCount: false }).hideSignUpCount,
    ).toBe(false);
  });

  it("007 EARS-13: the editor pre-fills «Показывать зрителям число участников» from the detail — on stays on, off stays off", () => {
    expect(
      eventFormFields({ ...detail, showPresenceCount: true }).showPresenceCount,
    ).toBe(true);
    expect(
      eventFormFields({ ...detail, showPresenceCount: false })
        .showPresenceCount,
    ).toBe(false);
  });

  it("012 EARS-26/29: the edit fields project the event's kind id, participation format and audience", () => {
    const fields = eventFormFields({
      ...detail,
      kind: {
        id: "22222222-2222-4222-8222-222222222222",
        slug: "vebinar",
        title: "Вебинар",
      },
      participationFormat: "offline",
      audience: "doctors",
    });
    expect(fields.kindId).toBe("22222222-2222-4222-8222-222222222222");
    expect(fields.participationFormat).toBe("offline");
    expect(fields.audience).toBe("doctors");
    expect(fields.projectId).toBe("");
  });

  it("014 EARS-24: a legacy detail projects `legacy: true`, a platform detail `false`", () => {
    expect(eventFormFields({ ...detail, origin: "legacy" }).legacy).toBe(true);
    expect(eventFormFields({ ...detail, origin: "platform" }).legacy).toBe(
      false,
    );
  });

  it("EARS-3: the stream fields are derived from the detail's configured provider and reference", () => {
    expect(streamConfigFields(detail)).toEqual({
      provider: "rutube",
      embedRef: "abc123",
    });
  });

  it("EARS-3: an unconfigured stream projects the first enum provider and an empty reference", () => {
    expect(
      streamConfigFields({ ...detail, streamConfig: null } as EventAdminDetail),
    ).toEqual({ provider: "rutube", embedRef: "" });
  });

  it("EARS-2: the shared sync options keep the operator's own edits — a server refetch updates untouched fields ONLY", () => {
    expect(FORM_SYNC_RESET_OPTIONS).toEqual({ keepDirtyValues: true });
  });

  it("EARS-2: a landed save re-baselines the form CLEAN — otherwise every field the operator ever touched stays dirty for the life of the page and a colleague's later change to it is silently dropped by the very option meant to keep the page current", () => {
    expect(FORM_SAVED_RESET_OPTIONS).toEqual({ keepDirtyValues: false });
    expect(FORM_SAVED_RESET_OPTIONS.keepDirtyValues).not.toBe(
      FORM_SYNC_RESET_OPTIONS.keepDirtyValues,
    );
  });
});
