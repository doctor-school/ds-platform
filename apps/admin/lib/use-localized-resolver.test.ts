import { describe, expect, it } from "vitest";
import { z } from "zod";

import { EVENT_EXPERT_POSITION_MAX } from "@ds/schemas";

import {
  EventExpertFormSchema,
  EventFormSchema,
  ExpertFormSchema,
  LoginFormSchema,
  MaterialFormSchema,
  OrganisationFormSchema,
  OrganisationRoleFormSchema,
  ProjectFormSchema,
  ProjectResultRowFormSchema,
  EventKindFormSchema,
  RecordingExpectedByFormSchema,
  StreamConfigFormSchema,
  DirectionFormSchema,
  DeskRegistrationFormSchema,
} from "./form-schemas";
import { translateIssue, type ZodIssueLike } from "./use-localized-resolver";

/** The organisation form with every optional box empty (032 EARS-1). */
const ORG_EMPTY = {
  title: "",
  websiteUrl: "",
  description: "",
  roleIds: [] as string[],
  publicNameVisible: true,
  publicLogoVisible: true,
  catalogueHidden: false,
};

/**
 * #665 drift guard. The admin forms render RU validation copy by mapping the
 * STRUCTURED zod issue (code + shape + field path) of the SSOT-derived schemas —
 * never the English message text. This test drives every admin-form field's real
 * failing rule through `translateIssue` and asserts (a) none degrades to the
 * generic `fallback`, and (b) the field-specific keys resolve. A new `@ds/schemas`
 * bound the map doesn't handle fails here instead of leaking English to the
 * operator (mirrors the portal `use-localized-resolver.test.ts`, #188).
 */

// Identity translator — the RU catalog lookup is `next-intl`'s at runtime; here we
// assert the KEY the resolver chose (the catalog itself is covered by the e2e).
const id = (key: string) => key;

function issuesFor(schema: z.ZodType, value: unknown): ZodIssueLike[] {
  const result = schema.safeParse(value);
  expect(result.success, "expected the invalid fixture to fail").toBe(false);
  return result.success ? [] : (result.error.issues as ZodIssueLike[]);
}

function keysFor(schema: z.ZodType, value: unknown): string[] {
  return issuesFor(schema, value).map((issue) => translateIssue(issue, id));
}

describe("translateIssue — admin form RU error mapping (#665)", () => {
  it("every empty-required event field maps to a specific key, never fallback", () => {
    const keys = keysFor(EventFormSchema, {
      title: "",
      school: "",
      startsAt: "",
      cityTyped: false,
      settlementId: "",
      venueCity: "",
      venueTimeZone: "",
      durationMin: Number.NaN,
      description: "",
      specialtiesText: "",
      specialtyLinks: [],
    });
    expect(keys.length).toBeGreaterThan(0);
    expect(keys).not.toContain("fallback");
    expect(keys).toContain("required"); // title / school
    expect(keys).toContain("dateTime"); // startsAt
    expect(keys).toContain("duration"); // durationMin
  });

  it("maps the duration over-cap and length bounds distinctly", () => {
    expect(
      keysFor(EventFormSchema, {
        title: "ok",
        school: "ok",
        startsAt: "2026-07-17T19:00",
        durationMin: 5000,
        description: "",
        speakers: [],
        specialtiesText: "",
        specialtyLinks: [],
      }),
    ).toContain("durationMax");

    expect(
      keysFor(EventFormSchema, {
        title: "x".repeat(301),
        school: "ok",
        startsAt: "2026-07-17T19:00",
        durationMin: 60,
        description: "",
        speakers: [],
        specialtiesText: "",
        specialtyLinks: [],
      }),
    ).toContain("maxLength");
  });

  it("maps specialties per-token length and list-count caps", () => {
    expect(
      keysFor(EventFormSchema, {
        title: "ok",
        school: "ok",
        startsAt: "2026-07-17T19:00",
        durationMin: 60,
        description: "",
        speakers: [],
        specialtiesText: "a".repeat(101),
      }),
    ).toContain("specialty");

    const manyTokens = Array.from({ length: 101 }, (_, i) => `c${i}`).join(
      ", ",
    );
    expect(
      keysFor(EventFormSchema, {
        title: "ok",
        school: "ok",
        startsAt: "2026-07-17T19:00",
        durationMin: 60,
        description: "",
        speakers: [],
        specialtiesText: manyTokens,
      }),
    ).toContain("specialtyCount");
  });

  it("maps a required and a URL-shaped stream embed reference", () => {
    expect(
      keysFor(StreamConfigFormSchema, { provider: "rutube", embedRef: "" }),
    ).toContain("required");
    expect(
      keysFor(StreamConfigFormSchema, {
        provider: "rutube",
        embedRef: "https://rutube.ru/video/abc/",
      }),
    ).toContain("embedRefUrl");
  });

  it("007 EARS-32: Kinescope asks for no reference, whatever the hidden field holds", () => {
    for (const embedRef of ["", "ччсапп"])
      expect(
        StreamConfigFormSchema.safeParse({ provider: "kinescope", embedRef })
          .success,
      ).toBe(true);
  });

  it("maps a garbage embed id to the provider-specific shape key (Stage-B «ччсапп», #665)", () => {
    // The Stage-B repro: a keyboard-mash token is neither a URL nor a valid
    // provider id — the SSOT `EMBED_REF_SHAPES` refinement flags it with
    // `params.shape`, and the resolver renders the provider-named RU guidance
    // (never the generic URL copy, never fallback).
    expect(
      keysFor(StreamConfigFormSchema, {
        provider: "rutube",
        embedRef: "ччсапп",
      }),
    ).toEqual(["embedRefRutube"]);
    expect(
      keysFor(StreamConfigFormSchema, {
        provider: "youtube",
        embedRef: "ччсапп",
      }),
    ).toEqual(["embedRefYoutube"]);
    // #1134 — vk (malformed triple) and cdnvideo (non-allowlisted URL) map to
    // their own provider-named RU guidance, never the generic URL copy or fallback.
    expect(
      keysFor(StreamConfigFormSchema, { provider: "vk", embedRef: "ччсапп" }),
    ).toEqual(["embedRefVk"]);
    expect(
      keysFor(StreamConfigFormSchema, {
        provider: "cdnvideo",
        embedRef: "https://evil.example.com/aloha/players/x.html",
      }),
    ).toEqual(["embedRefCdnvideo"]);
  });

  it("login form: every field's real failing rule maps to a specific key, never fallback", () => {
    // Empty submit — the Stage-B finding: the login form showed NATIVE browser
    // bubbles («Please fill out this field.») instead of DS RU errors.
    const empty = keysFor(LoginFormSchema, { email: "", password: "" });
    expect(empty).toContain("email");
    expect(empty).toContain("passwordTooShort");
    expect(empty).not.toContain("fallback");

    // A malformed email and an over-long password map to their own keys.
    const malformed = keysFor(LoginFormSchema, {
      email: "not-an-email",
      password: "x".repeat(300),
    });
    expect(malformed).toContain("email");
    expect(malformed).toContain("maxLength");
    expect(malformed).not.toContain("fallback");
  });

  it("project form (012 EARS-1, 030 EARS-1): every field's real failing rule maps to a specific key, never fallback", () => {
    // Empty submit — the title is required (a draft may have no description,
    // EARS-1 below). The address is not an
    // authored field: the server derives it after save.
    const empty = keysFor(ProjectFormSchema, {
      defaultAudience: "",
      title: "",
      description: "",
      stage: "running",
      stageNote: "",
      soughtExpert: "",
      showOnHome: true,
    });
    expect(empty).toContain("required");
    expect(empty).not.toContain("fallback");

    // Over-long title/description → the length key.
    const tooLong = keysFor(ProjectFormSchema, {
      defaultAudience: "experts",
      title: "x".repeat(161),
      description: "x".repeat(2001),
      stage: "running",
      stageNote: "",
      soughtExpert: "",
      showOnHome: true,
    });
    expect(tooLong).toEqual(["maxLength", "maxLength"]);

    // Neither a client slug nor a former 012 kind enters the parsed shape:
    // 030 EARS-1 offers no project kind.
    const parsed = ProjectFormSchema.parse({
      defaultAudience: "doctors",
      title: "Школа",
      description: "Описание",
      stage: "running",
      stageNote: "",
      soughtExpert: "",
      showOnHome: true,
      slug: "Not valid",
      kind: "school",
    });
    expect(parsed).not.toHaveProperty("slug");
    expect(parsed).not.toHaveProperty("kind");

    // 030 EARS-1 — «Скоро» requires «Что происходит сейчас», with its own key.
    const filled = {
      defaultAudience: "doctors",
      title: "Школа",
      description: "Описание",
      soughtExpert: "",
      showOnHome: true,
    };

    // 030 EARS-21 — «Кого ищет проект» is optional (empty is legal) and an
    // over-long value says «сократите», never «проверьте значение».
    expect(
      keysFor(ProjectFormSchema, {
        ...filled,
        stage: "running",
        stageNote: "",
        soughtExpert: "x".repeat(121),
      }),
    ).toEqual(["maxLength"]);
    expect(
      ProjectFormSchema.safeParse({
        ...filled,
        stage: "running",
        stageNote: "",
      }).success,
    ).toBe(true);
    expect(
      keysFor(ProjectFormSchema, { ...filled, stage: "soon", stageNote: " " }),
    ).toEqual(["stageNote"]);
    expect(
      keysFor(ProjectFormSchema, {
        ...filled,
        stage: "soon",
        stageNote: "x".repeat(81),
      }),
    ).toEqual(["maxLength"]);
    // Through the resolver's error map (as `useLocalizedResolver` parses): an
    // explicit issue message would outrank the map and render English, so the
    // «Скоро» refusal must reach the operator as the catalog key.
    const viaMap = ProjectFormSchema.safeParse(
      { ...filled, stage: "soon", stageNote: "" },
      { error: (issue) => translateIssue(issue as ZodIssueLike, id) },
    );
    expect(viaMap.success).toBe(false);
    expect(viaMap.error?.issues.map((issue) => issue.message)).toEqual([
      "stageNote",
    ]);
    // Another stage stores the note empty, so an empty note is legal there.
    expect(
      ProjectFormSchema.safeParse({
        ...filled,
        stage: "completed",
        stageNote: "",
      }).success,
    ).toBe(true);
  });

  it("EARS-1: a draft project saves with no description — only the title is required, the description stays bounded", () => {
    const draft = {
      defaultAudience: "doctors",
      title: "Школа",
      stage: "running",
      stageNote: "",
      soughtExpert: "",
      showOnHome: true,
    };
    expect(
      ProjectFormSchema.safeParse({ ...draft, description: "" }).success,
    ).toBe(true);
    expect(
      ProjectFormSchema.safeParse({ ...draft, description: "   " }).success,
    ).toBe(true);
    expect(
      keysFor(ProjectFormSchema, { ...draft, title: "", description: "" }),
    ).toEqual(["required"]);
    expect(
      keysFor(ProjectFormSchema, { ...draft, description: "x".repeat(2001) }),
    ).toEqual(["maxLength"]);
  });

  it("030 EARS-2: a result row's real failing rules map to specific keys, never fallback", () => {
    expect(
      keysFor(ProjectResultRowFormSchema, {
        outputKindId: "",
        title: "",
        description: "x".repeat(301),
        storefrontUrl: "http://doctor.school/x",
      }),
    ).toEqual(["outputKind", "required", "maxLength", "storefrontUrl"]);
    // Through the resolver's error map: the link refusal reaches the operator
    // as the catalog key, not the SSOT schema's English refine message.
    const viaMap = ProjectResultRowFormSchema.safeParse(
      {
        outputKindId: "k",
        title: "Вебинар",
        description: "",
        storefrontUrl: "http://doctor.school/x",
      },
      { error: (issue) => translateIssue(issue as ZodIssueLike, id) },
    );
    expect(viaMap.error?.issues.map((issue) => issue.message)).toEqual([
      "storefrontUrl",
    ]);
  });

  it("EARS-20: the expert form validates structured names and exposes no authored slug", () => {
    const filled = {
      familyName: "Петров",
      givenName: "Иван",
      patronymic: "Сергеевич",
      userId: "",
      professionalRole: "Кардиолог",
      credentials: "д.м.н.",
      affiliation: "НМИЦ кардиологии",
      bio: "Практикующий кардиолог.",
    };

    // Family and given names are independently required. Patronymic and User link
    // remain optional; publication fields remain legal draft omissions.
    expect(
      keysFor(ExpertFormSchema, {
        ...filled,
        familyName: "",
        givenName: "",
        patronymic: "",
        userId: "",
        professionalRole: "",
        credentials: "",
        affiliation: "",
        bio: "",
      }),
    ).toEqual(["required", "required"]);

    // Every text field's over-long bound maps to the length key, never fallback.
    const tooLong = keysFor(ExpertFormSchema, {
      familyName: "x".repeat(81),
      givenName: "x".repeat(81),
      patronymic: "x".repeat(81),
      userId: "",
      professionalRole: "x".repeat(161),
      credentials: "x".repeat(501),
      affiliation: "x".repeat(241),
      bio: "x".repeat(4001),
    });
    expect(tooLong).toEqual([
      "maxLength",
      "maxLength",
      "maxLength",
      "maxLength",
      "maxLength",
      "maxLength",
      "maxLength",
    ]);

    // Slug is server-owned: the form schema strips an unknown slug property
    // rather than validating or forwarding an operator-authored value.
    expect(
      ExpertFormSchema.parse({
        ...filled,
        slug: "00000000-0000-4000-8000-000000000000",
      }),
    ).not.toHaveProperty("slug");
  });

  it("EARS-19: the Expert User selector accepts only an empty or existing UUID value", () => {
    const filled = {
      familyName: "Петров",
      givenName: "Иван",
      patronymic: "",
      professionalRole: "",
      credentials: "",
      affiliation: "",
      bio: "",
    };

    expect(ExpertFormSchema.safeParse({ ...filled, userId: "" }).success).toBe(
      true,
    );
    expect(
      ExpertFormSchema.safeParse({
        ...filled,
        userId: "00000000-0000-4000-8000-000000000001",
      }).success,
    ).toBe(true);
    expect(
      ExpertFormSchema.safeParse({ ...filled, userId: "manual-user-id" })
        .success,
    ).toBe(false);
  });

  it("EARS-3: every direction-form failing rule maps to a specific key, never fallback", () => {
    // Empty submit — «Название» is the direction's ONLY authored value (017
    // EARS-18): the address is derived server-side and the form has no slug box
    // at all, so there is no second field left to report against.
    expect(keysFor(DirectionFormSchema, { title: "" })).toEqual(["required"]);

    // The 120-character title bound maps to the length key, not the fallback.
    expect(keysFor(DirectionFormSchema, { title: "х".repeat(121) })).toEqual([
      "maxLength",
    ]);

    // …and there is nothing for a slug rule to fire on: the form's parsed shape
    // carries no address at all, so the create request cannot smuggle one past
    // the `.strict()` wire schema.
    expect(
      DirectionFormSchema.parse({
        title: "Кардиология",
        slug: "kardiologiya",
      }),
    ).not.toHaveProperty("slug");
  });

  it("EARS-4: every partner-form failing rule maps to a specific key, never fallback", () => {
    // Empty submit — the title is the partner's only required value; the website
    // may be empty and the address is generated by the server.
    expect(
      keysFor(OrganisationFormSchema, { ...ORG_EMPTY, title: "" }),
    ).toEqual(["required"]);

    // The 160-character title bound maps to the length key, not the fallback.
    expect(
      keysFor(OrganisationFormSchema, {
        ...ORG_EMPTY,
        title: "х".repeat(161),
        websiteUrl: "",
      }),
    ).toEqual(["maxLength"]);

    // The website box: a bare domain, an http:// address and a value carrying
    // whitespace are all the SAME fix — «начните с https://» — and none of them
    // may degrade to the generic sentence.
    for (const bad of [
      "example.ru",
      "http://example.ru",
      "https:// example.ru",
    ]) {
      expect(
        keysFor(OrganisationFormSchema, {
          ...ORG_EMPTY,
          title: "Фарма-Лаб",
          websiteUrl: bad,
        }),
      ).toEqual(["pattern"]);
    }
    // Over the 2048-character cap is its own key, not the pattern sentence.
    expect(
      keysFor(OrganisationFormSchema, {
        ...ORG_EMPTY,
        title: "Фарма-Лаб",
        websiteUrl: `https://example.ru/${"a".repeat(2100)}`,
      }),
    ).toEqual(["maxLength"]);

    // An attempted client slug cannot enter the form's parsed mutation shape.
    expect(
      OrganisationFormSchema.parse({
        ...ORG_EMPTY,
        title: "Фарма-Лаб",
        websiteUrl: "",
        slug: "Not valid",
      }),
    ).not.toHaveProperty("slug");
  });

  it("032 EARS-1: the organisation form refuses an over-long description with the length key, never fallback", () => {
    expect(
      keysFor(OrganisationFormSchema, {
        ...ORG_EMPTY,
        title: "Фарма-Лаб",
        description: "д".repeat(1001),
      }),
    ).toEqual(["maxLength"]);
    // An empty description and an empty role set are a legal draft.
    expect(
      OrganisationFormSchema.safeParse({ ...ORG_EMPTY, title: "Фарма-Лаб" })
        .success,
    ).toBe(true);
  });

  it("032 EARS-3: every organisation-role form failing rule maps to a specific key, never fallback", () => {
    expect(keysFor(OrganisationRoleFormSchema, { title: "" })).toEqual([
      "required",
    ]);
    expect(keysFor(OrganisationRoleFormSchema, { title: "   " })).toEqual([
      "required",
    ]);
    expect(
      keysFor(OrganisationRoleFormSchema, { title: "р".repeat(81) }),
    ).toEqual(["maxLength"]);
  });

  it("EARS-7: every event↔expert link failing rule maps to a specific key, never fallback", () => {
    const expertId = "11111111-1111-4111-8111-111111111111";

    // Empty submit — the expert selector, the programme role select and the
    // place box are required (the caption is not), and none may degrade to the
    // generic sentence.
    const empty = keysFor(EventExpertFormSchema, {
      expertId: "",
      programRole: "",
      role: "",
      positionText: "",
    });
    expect(empty).not.toContain("fallback");
    expect(empty).toContain("expert");
    expect(empty).toContain("programRole");
    // The slot sentence shows on the SAME submit, not only once the role is
    // fixed — an empty closed-set select must not hide it.
    expect(empty).toContain("position");

    // Nothing chosen in the selector gets the «pick from the list» sentence, not
    // «обязательное поле» — under a dropdown the latter names no action.
    expect(
      keysFor(EventExpertFormSchema, {
        expertId: "",
        programRole: "moderator",
        role: "Модератор",
        positionText: "1",
      }),
    ).toEqual(["expert"]);

    // EARS-31 — the programme role is the closed set only: nothing chosen and
    // a free-text value are the same refusal, naming the two choices.
    for (const bad of ["", "Ведущий", "Модератор"]) {
      expect(
        keysFor(EventExpertFormSchema, {
          expertId,
          programRole: bad,
          role: "",
          positionText: "1",
        }),
      ).toEqual(["programRole"]);
    }

    // EARS-31 — the caption is optional: blank passes, and over the 80-character
    // SSOT bound is its one failure shape.
    expect(
      EventExpertFormSchema.safeParse({
        expertId,
        programRole: "speaker",
        role: "",
        positionText: "1",
      }).success,
    ).toBe(true);
    expect(
      keysFor(EventExpertFormSchema, {
        expertId,
        programRole: "speaker",
        role: "х".repeat(81),
        positionText: "1",
      }),
    ).toEqual(["maxLength"]);

    // The place box is a TEXT box folded through the SSOT number check. Empty,
    // whitespace-only, non-numeric, an exponent and a negative slot are ONE fix
    // — type a whole number in range — and `Number(" ")` = 0 / `Number("1e3")` =
    // 1000 must not slip through as a legal slot the operator never typed.
    for (const bad of ["", " ", "abc", "1e3", "-1", "1.5"]) {
      expect(
        keysFor(EventExpertFormSchema, {
          expertId,
          programRole: "moderator",
          role: "Модератор",
          positionText: bad,
        }),
      ).toEqual(["position"]);
    }

    // Over the SSOT cap is its own sentence, not the generic «type a number».
    expect(
      keysFor(EventExpertFormSchema, {
        expertId,
        programRole: "moderator",
        role: "Модератор",
        positionText: String(EVENT_EXPERT_POSITION_MAX + 1),
      }),
    ).toEqual(["positionMax"]);
  });

  it("the 014 readiness date maps every refusal to its own key, never fallback", () => {
    // Wrong shape, impossible month and impossible DAY are one fix — «type
    // ГГГГ-ММ-ДД» — and none of them may degrade to the generic sentence.
    for (const bad of ["01.09.2026", "2026-13-45", "2026-02-31"]) {
      expect(
        keysFor(RecordingExpectedByFormSchema, { expectedBy: bad }),
      ).toEqual(["expectedBy"]);
    }
    // The two legal values: a real day, and the empty box that means «no promise».
    for (const good of ["2026-09-01", ""]) {
      expect(
        RecordingExpectedByFormSchema.safeParse({ expectedBy: good }).success,
      ).toBe(true);
    }
  });
  it("044 EARS-35: every desk-entry failing rule maps to a specific key, never fallback", () => {
    const valid = {
      surname: "Иванова",
      firstName: "Анна",
      patronymic: "",
      email: "walkin@example.org",
      specialtyId: "11111111-1111-4111-8111-111111111111",
      workplace: "ГКБ №1",
      city: "Москва",
      region: "Московская область",
      contactPhone: "+7 (999) 123-45-67",
      paperConsent: true,
    };
    // An empty patronymic is «no patronymic» (EARS-3), not a refusal.
    expect(DeskRegistrationFormSchema.safeParse(valid).success).toBe(true);

    const empty = keysFor(DeskRegistrationFormSchema, {
      surname: "",
      firstName: "",
      patronymic: "",
      email: "",
      specialtyId: "",
      workplace: "",
      city: "",
      region: "",
      contactPhone: "",
      paperConsent: false,
    });
    expect(empty).not.toContain("fallback");
    expect(empty).toEqual(
      expect.arrayContaining([
        "required",
        "email",
        "specialty",
        "phone",
        "paperConsent",
      ]),
    );

    // The unticked paper-consent box is its own sentence (the refused state).
    expect(
      keysFor(DeskRegistrationFormSchema, { ...valid, paperConsent: false }),
    ).toEqual(["paperConsent"]);
    // A phone that does not normalise to E.164 names the phone, not «check the value».
    expect(
      keysFor(DeskRegistrationFormSchema, { ...valid, contactPhone: "12" }),
    ).toEqual(["phone"]);
    expect(
      keysFor(DeskRegistrationFormSchema, { ...valid, city: "г".repeat(201) }),
    ).toEqual(["maxLength"]);
  });
});

describe("event-kind form (012 EARS-25, #2509)", () => {
  it("012 EARS-25: an empty title is required and an empty format set has its own key", () => {
    expect(
      keysFor(EventKindFormSchema, { title: "", allowedFormats: [] }).sort(),
    ).toEqual(["allowedFormats", "required"]);
    expect(
      EventKindFormSchema.safeParse({
        title: "Лекция",
        allowedFormats: ["online", "hybrid"],
      }).success,
    ).toBe(true);
  });
});

describe("translateIssue — the material form (048 EARS-1)", () => {
  const empty = {
    kind: "news" as const,
    title: "",
    authorLine: "",
    expertId: "",
    partnerOrganisationId: "",
  };

  it("048 EARS-1: an empty title and an over-long author line map to their keys", () => {
    expect(keysFor(MaterialFormSchema, empty)).toEqual(["required"]);
    expect(
      keysFor(MaterialFormSchema, {
        ...empty,
        title: "Новость",
        authorLine: "а".repeat(121),
      }),
    ).toEqual(["maxLength"]);
  });

  it("048 EARS-1: a column with no expert is refused at the expert, never fallback", () => {
    expect(
      keysFor(MaterialFormSchema, {
        ...empty,
        kind: "column",
        title: "Колонка",
      }),
    ).toEqual(["expert"]);
    expect(
      MaterialFormSchema.safeParse({ ...empty, title: "Новость" }).success,
    ).toBe(true);
  });
});
