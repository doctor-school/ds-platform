import { describe, expect, it } from "vitest";

import {
  AdminTaxonomyListQuerySchema,
  CreateEventExpertRequestSchema,
  EVENT_EXPERT_PROGRAM_ROLE_LABELS,
  EVENT_EXPERT_PROGRAM_ROLES,
  EventExpertAdminDetailSchema,
  EventExpertAdminListItemSchema,
  UpdateEventExpertRequestSchema,
  CreateExpertRequestSchema,
  CreateProjectRequestSchema,
  expertDisplayName,
  expertInitials,
  ExpertAdminDetailSchema,
  ExpertAdminListItemSchema,
  PublicExpertCountSchema,
  PublicExpertListItemSchema,
  PublicExpertListSchema,
  PUBLIC_EXPERT_LIST,
  EligibleExpertUserListSchema,
  EligibleExpertUserQuerySchema,
  CreateDirectionRequestSchema,
  CreateOrganisationRequestSchema,
  OrganisationAdminDetailSchema,
  OrganisationAdminListItemSchema,
  ORGANISATION_TITLE_MAX,
  ORGANISATION_WEBSITE_URL_MAX,
  UpdateOrganisationRequestSchema,
  isCanonicalIdempotencyKey,
  parseIfMatchVersion,
  slugifyTaxonomyTitle,
  SlugSchema,
  taxonomyETag,
  DirectionAdminDetailSchema,
  DirectionAdminListItemSchema,
  UpdateExpertRequestSchema,
  UpdateDirectionRequestSchema,
  UpdateProjectRequestSchema,
  CreateEventKindRequestSchema,
  UpdateEventKindRequestSchema,
  PublicEventKindSchema,
  CreateEventProjectRequestSchema,
  EventProjectAdminDetailSchema,
  LifecycleImpactRowSchema,
  LifecycleImpactSchema,
  PublicCursorQuerySchema,
  PublicEventSummarySchema,
  PublicPartnerSummarySchema,
  ProjectPartnerAdminListQuerySchema,
  ProjectAdminDetailSchema,
  PublicProjectSummarySchema,
  PUBLIC_PAGE_SIZE_MAX,
  SLUG_MAX,
} from "./index.js";
import { PublicExpertSpeakerSchema } from "../events/events.schema.js";

// 012 EARS-1 (#1283) — the wire-contract half. These are the bounds the Refine
// form derives its client-side messages from, so a bound asserted here is a
// bound the operator sees BEFORE the round-trip and the server enforces after.

describe("012 taxonomy — authoring contract (SSOT)", () => {
  it("EARS-20: every taxonomy DTO slug shall be 1..80 characters and non-UUID", () => {
    expect(SLUG_MAX).toBe(80);
    expect(SlugSchema.safeParse("a".repeat(80)).success).toBe(true);
    expect(SlugSchema.safeParse("a".repeat(81)).success).toBe(false);
    expect(
      SlugSchema.safeParse("123e4567-e89b-12d3-a456-426614174000").success,
    ).toBe(false);

    for (const schema of [
      ProjectAdminDetailSchema.shape.slug,
      ExpertAdminDetailSchema.shape.slug,
      DirectionAdminDetailSchema.shape.slug,
      OrganisationAdminDetailSchema.shape.slug,
      PublicProjectSummarySchema.shape.slug,
      PublicPartnerSummarySchema.shape.slug,
    ]) {
      expect(schema.safeParse("a".repeat(81)).success).toBe(false);
      expect(
        schema.safeParse("123e4567-e89b-12d3-a456-426614174000").success,
      ).toBe(false);
    }
  });

  it("012 EARS-1: when a project create omits the title or exceeds its bound, the schema shall refuse it", () => {
    expect(
      CreateProjectRequestSchema.safeParse({ stage: "running" }).success,
    ).toBe(false);
    expect(
      CreateProjectRequestSchema.safeParse({ stage: "running", title: "" })
        .success,
    ).toBe(false);
    expect(
      CreateProjectRequestSchema.safeParse({
        stage: "running",
        title: "x".repeat(161),
      }).success,
    ).toBe(false);
    expect(
      CreateProjectRequestSchema.safeParse({
        stage: "running",
        title: "Школа кардиологии",
        defaultAudience: "doctors",
      }).success,
    ).toBe(true);
  });

  it("012 EARS-30: a project create requires a default audience doctors | experts", () => {
    const body = { stage: "running", title: "Академия смыслов" };
    expect(CreateProjectRequestSchema.safeParse(body).success).toBe(false);
    expect(
      CreateProjectRequestSchema.safeParse({ ...body, defaultAudience: "all" })
        .success,
    ).toBe(false);
    expect(
      CreateProjectRequestSchema.parse({ ...body, defaultAudience: "experts" })
        .defaultAudience,
    ).toBe("experts");
    // An edit may change it but never clear it.
    expect(
      UpdateProjectRequestSchema.safeParse({ defaultAudience: null }).success,
    ).toBe(false);
  });

  it("030 EARS-1: when a project create carries a project kind or an over-long description, the schema shall refuse it", () => {
    expect(
      CreateProjectRequestSchema.safeParse({
        kind: "school",
        stage: "running",
        title: "Тест",
        defaultAudience: "doctors",
      }).success,
    ).toBe(false);
    expect(
      CreateProjectRequestSchema.safeParse({
        stage: "running",
        title: "Тест",
        description: "x".repeat(2001),
      }).success,
    ).toBe(false);
  });

  it("012 EARS-16: when client JSON supplies a storage reference, the schema shall refuse it rather than ignore it", () => {
    const withRef = CreateProjectRequestSchema.safeParse({
      stage: "running",
      title: "Тест",
      coverRef: "projects/covers/attacker.webp",
    });
    expect(withRef.success).toBe(false);
    const withUrl = UpdateProjectRequestSchema.safeParse({
      coverUrl: "https://example.test/x.webp",
    });
    expect(withUrl.success).toBe(false);
  });

  it("EARS-20: when project create or update carries a slug, the schema shall reject the client-owned identity", () => {
    expect(
      CreateProjectRequestSchema.safeParse({
        stage: "running",
        title: "System-owned address",
        slug: "client-owned-address",
      }).success,
    ).toBe(false);
    expect(
      UpdateProjectRequestSchema.safeParse({
        slug: "client-owned-address",
      }).success,
    ).toBe(false);
  });

  it("EARS-20: when project admin detail is projected, the schema shall not advertise slug editability", () => {
    const parsed = ProjectAdminDetailSchema.parse({
      id: "11111111-1111-4111-8111-111111111111",
      slug: "system-owned-address",
      stage: "running",
      stageNote: null,
      soughtExpert: null,
      showOnHome: true,
      legacyKind: null,
      resultCount: 0,
      title: "System-owned address",
      description: null,
      coverUrl: null,
      defaultAudience: "doctors",
      status: "draft",
      firstPublishedAt: null,
      slugEditable: true,
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    expect(parsed).not.toHaveProperty("slugEditable");
  });

  it("012 EARS-1: mediaAction shall be a PATCH-only verb", () => {
    expect(
      CreateProjectRequestSchema.safeParse({
        stage: "running",
        title: "Тест",
        mediaAction: "clear",
      }).success,
    ).toBe(false);
    expect(
      UpdateProjectRequestSchema.safeParse({ mediaAction: "clear" }).success,
    ).toBe(true);
    expect(
      UpdateProjectRequestSchema.safeParse({ mediaAction: "set" }).success,
    ).toBe(false);
  });

  it("012 EARS-1: an authored slug shall be lowercase-hyphen ASCII and never canonical UUID text", () => {
    expect(SlugSchema.safeParse("shkola-kardiologii").success).toBe(true);
    for (const bad of [
      "Not valid",
      "trailing-",
      "-leading",
      "double--hyphen",
      "под-чёрту",
      "00000000-0000-4000-8000-000000000000",
    ]) {
      expect(SlugSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("012 EARS-1: the shared slugifier shall transliterate Cyrillic deterministically", () => {
    expect(slugifyTaxonomyTitle("Школа кардиологии")).toBe(
      "shkola-kardiologii",
    );
    expect(slugifyTaxonomyTitle("  Щи & Ёлка — 2026!  ")).toBe(
      "shchi-elka-2026",
    );
    expect(slugifyTaxonomyTitle("Café Zürich")).toBe("cafe-zurich");
    // No sluggable character at all — the allocator supplies a kind fallback.
    expect(slugifyTaxonomyTitle("🙂🙂")).toBe("");
    // Every produced value satisfies the wire schema.
    for (const title of ["Школа кардиологии", "Медиа-проект №3", "ABC"]) {
      const s = slugifyTaxonomyTitle(title);
      expect(SlugSchema.safeParse(s).success, `${title} → ${s}`).toBe(true);
    }
  });

  it("012 EARS-15: the admin list query shall default to page 1 and exclude retired rows", () => {
    const parsed = AdminTaxonomyListQuerySchema.parse({});
    expect(parsed).toMatchObject({
      page: 1,
      pageSize: 20,
      includeRetired: false,
    });
    expect(
      AdminTaxonomyListQuerySchema.parse({ includeRetired: "true" })
        .includeRetired,
    ).toBe(true);
    expect(
      AdminTaxonomyListQuerySchema.safeParse({ pageSize: "500" }).success,
    ).toBe(false);
    expect(
      AdminTaxonomyListQuerySchema.safeParse({ status: "gone" }).success,
    ).toBe(false);
  });

  it("EARS-22: the project-partner admin query shall strictly filter the primary flag", () => {
    expect(
      ProjectPartnerAdminListQuerySchema.parse({ isPrimary: "true" }).isPrimary,
    ).toBe(true);
    expect(
      ProjectPartnerAdminListQuerySchema.parse({ isPrimary: "false" })
        .isPrimary,
    ).toBe(false);
    expect(
      ProjectPartnerAdminListQuerySchema.safeParse({ isPrimary: "1" }).success,
    ).toBe(false);
    expect(
      ProjectPartnerAdminListQuerySchema.safeParse({ isPrimary: "yes" })
        .success,
    ).toBe(false);
  });

  it("012 EARS-17: only canonical lowercase UUID text shall be a valid idempotency key", () => {
    expect(
      isCanonicalIdempotencyKey("6f9619ff-8b86-4d01-b42d-00cf4fc964ff"),
    ).toBe(true);
    for (const bad of [
      "6F9619FF-8B86-4D01-B42D-00CF4FC964FF",
      "{6f9619ff-8b86-4d01-b42d-00cf4fc964ff}",
      "6f9619ff8b864d01b42d00cf4fc964ff",
      "",
    ]) {
      expect(isCanonicalIdempotencyKey(bad), bad).toBe(false);
    }
  });

  it("012 EARS-17: an If-Match echo of the issued ETag shall always parse back to its version", () => {
    expect(parseIfMatchVersion(taxonomyETag(7))).toBe(7);
    expect(parseIfMatchVersion('"7"')).toBe(7);
    expect(parseIfMatchVersion("7")).toBe(7);
    expect(parseIfMatchVersion(undefined)).toBeNull();
    expect(parseIfMatchVersion("*")).toBeNull();
    expect(parseIfMatchVersion('W/"abc"')).toBeNull();
  });
});

// 012 EARS-2 (#1284) — the expert wire contract. Same rule as EARS-1: a bound
// asserted here is the bound the Refine form shows the operator BEFORE the
// round-trip and the one the server enforces after.
describe("012 taxonomy — expert authoring contract (SSOT)", () => {
  it("012 EARS-19: when the Expert form requests eligible Users, the schema shall bound pagination, trim search and validate the current Expert id", () => {
    expect(
      EligibleExpertUserQuerySchema.parse({
        q: "  doctor@example.test  ",
        currentExpertId: "11111111-1111-4111-8111-111111111111",
      }),
    ).toEqual({
      q: "doctor@example.test",
      page: 1,
      pageSize: 20,
      currentExpertId: "11111111-1111-4111-8111-111111111111",
    });
    expect(
      EligibleExpertUserQuerySchema.safeParse({ pageSize: "101" }).success,
    ).toBe(false);
    expect(
      EligibleExpertUserQuerySchema.safeParse({ currentExpertId: "expert-1" })
        .success,
    ).toBe(false);
  });

  it("012 EARS-19: when eligible User options cross the wire, the schema shall expose stable id, nullable display name and a required operator-readable identifier", () => {
    const option = {
      id: "11111111-1111-4111-8111-111111111111",
      displayName: null,
      identifier: "doctor@example.test",
    };
    expect(
      EligibleExpertUserListSchema.parse({
        data: [option],
        total: 1,
        page: 1,
        pageSize: 20,
      }),
    ).toEqual({ data: [option], total: 1, page: 1, pageSize: 20 });
    expect(
      EligibleExpertUserListSchema.safeParse({
        data: [{ ...option, email: "doctor@example.test" }],
        total: 1,
        page: 1,
        pageSize: 20,
      }).success,
    ).toBe(false);
    expect(
      EligibleExpertUserListSchema.safeParse({
        data: [{ id: option.id, displayName: null, identifier: null }],
        total: 1,
        page: 1,
        pageSize: 20,
      }).success,
    ).toBe(false);
  });

  it("EARS-19: when an Expert is authored, the system shall accept an optional User link and explicit unlink", () => {
    const userId = "11111111-1111-4111-8111-111111111111";

    expect(
      CreateExpertRequestSchema.safeParse({
        familyName: "Иванов",
        givenName: "Иван",
        patronymic: "Иванович",
        userId,
      }).success,
    ).toBe(true);
    expect(UpdateExpertRequestSchema.safeParse({ userId }).success).toBe(true);
    expect(UpdateExpertRequestSchema.safeParse({ userId: null }).success).toBe(
      true,
    );
  });

  it("EARS-20: when an Expert is authored, the system shall require structured names and derive its display name", () => {
    expect(
      CreateExpertRequestSchema.safeParse({
        familyName: "Иванов",
        givenName: "Иван",
        patronymic: "Иванович",
      }).success,
    ).toBe(true);
    expect(
      CreateExpertRequestSchema.safeParse({
        familyName: "Иванов",
        givenName: "Иван",
      }).success,
    ).toBe(true);
    expect(
      CreateExpertRequestSchema.safeParse({ name: "Иванов Иван" }).success,
    ).toBe(false);
    expect(
      expertDisplayName({
        familyName: "Иванов",
        givenName: "Иван",
        patronymic: "Иванович",
      }),
    ).toBe("Иванов Иван Иванович");
  });

  it("012 EARS-2: when an expert create omits a required structured name or exceeds a field bound, the schema shall refuse it", () => {
    expect(CreateExpertRequestSchema.safeParse({}).success).toBe(false);
    expect(
      CreateExpertRequestSchema.safeParse({ familyName: "", givenName: "Иван" })
        .success,
    ).toBe(false);
    expect(
      CreateExpertRequestSchema.safeParse({
        familyName: "x".repeat(81),
        givenName: "Иван",
      }).success,
    ).toBe(false);
    // Every §2.2 bound, at its exact edge.
    for (const [field, max] of [
      ["professionalRole", 160],
      ["credentials", 500],
      ["affiliation", 240],
      ["bio", 4000],
    ] as const) {
      expect(
        CreateExpertRequestSchema.safeParse({
          familyName: "Иванов",
          givenName: "Иван",
          [field]: "x".repeat(max + 1),
        }).success,
      ).toBe(false);
      expect(
        CreateExpertRequestSchema.safeParse({
          familyName: "Иванов",
          givenName: "Иван",
          [field]: "x".repeat(max),
        }).success,
      ).toBe(true);
    }
    expect(
      CreateExpertRequestSchema.safeParse({
        familyName: "Иванов",
        givenName: "Иван",
      }).success,
    ).toBe(true);
  });

  it("012 EARS-2: when client JSON carries a storage reference or a create-time mediaAction, the schema shall refuse it", () => {
    // `.strict()` — an attempt to supply storage authority is a refusal, never
    // an ignored field (012-design §5.1).
    expect(
      CreateExpertRequestSchema.safeParse({
        familyName: "Иванов",
        givenName: "Иван",
        photoRef: "taxonomy/experts/photos/x.webp",
      }).success,
    ).toBe(false);
    expect(
      CreateExpertRequestSchema.safeParse({
        familyName: "Иванов",
        givenName: "Иван",
        photoUrl: "https://cdn.example/x.webp",
      }).success,
    ).toBe(false);
    // `mediaAction` is a PATCH-only verb: there is nothing to clear on create.
    expect(
      CreateExpertRequestSchema.safeParse({
        familyName: "Иванов",
        givenName: "Иван",
        mediaAction: "clear",
      }).success,
    ).toBe(false);
    expect(
      UpdateExpertRequestSchema.safeParse({ mediaAction: "clear" }).success,
    ).toBe(true);
    // The optional User link must be a canonical UUID.
    expect(
      CreateExpertRequestSchema.safeParse({
        familyName: "Иванов",
        givenName: "Иван",
        userId: "u1",
      }).success,
    ).toBe(false);
  });

  it("012 EARS-2: when an expert PATCH omits a field, the schema shall mean unchanged — and shall refuse a null display label", () => {
    const empty = UpdateExpertRequestSchema.parse({});
    expect(Object.keys(empty)).toHaveLength(0);
    // Explicit null clears an optional / still-incomplete draft field…
    expect(
      UpdateExpertRequestSchema.safeParse({ affiliation: null, bio: null })
        .success,
    ).toBe(true);
    // …but required structured names are only removed by editorial removal.
    expect(
      UpdateExpertRequestSchema.safeParse({ familyName: null }).success,
    ).toBe(false);
  });

  it("012 EARS-2: when an expert has no photo, initials shall be derived deterministically from the name", () => {
    expect(expertInitials("Иванов Иван Петрович")).toBe("ИИ");
    expect(expertInitials("Мария Смирнова")).toBe("МС");
    expect(expertInitials("  анна   ")).toBe("А");
    expect(expertInitials("John Ronald Reuel Tolkien")).toBe("JR");
    // Same input, same output — the admin renders what the API computed.
    expect(expertInitials("Иванов Иван")).toBe(expertInitials("Иванов Иван"));
    // No letter at all yields no fabricated glyph.
    expect(expertInitials("🙂 🙃")).toBe("");
    expect(expertInitials(null)).toBe("");
  });

  it("012 EARS-2: when an admin expert detail is projected, it shall carry no storage key", () => {
    const detail = {
      id: "11111111-1111-4111-8111-111111111111",
      slug: "ivanov-ivan",
      name: "Иванов Иван",
      familyName: "Иванов",
      givenName: "Иван",
      patronymic: null,
      userId: null,
      professionalRole: "Кардиолог",
      credentials: "д.м.н.",
      affiliation: "НМИЦ кардиологии",
      bio: "Биография",
      photoUrl: "https://cdn.example/photo.webp",
      initials: "ИИ",
      status: "draft" as const,
      firstPublishedAt: null,
      contentRemovedAt: null,
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const parsed = ExpertAdminDetailSchema.parse(detail);
    expect(parsed).not.toHaveProperty("photoRef");
    expect(ExpertAdminListItemSchema.parse(detail)).not.toHaveProperty("bio");
  });

  it("012 EARS-3: when a direction create omits the title or exceeds its 120-char bound, the schema shall refuse it", () => {
    expect(CreateDirectionRequestSchema.safeParse({}).success).toBe(false);
    expect(CreateDirectionRequestSchema.safeParse({ title: "" }).success).toBe(
      false,
    );
    expect(
      CreateDirectionRequestSchema.safeParse({ title: "x".repeat(121) })
        .success,
    ).toBe(false);
    // 120 is the direction's own bound (012-design §2.2) — deliberately tighter
    // than the 160 a project title or an expert name allows.
    expect(
      CreateDirectionRequestSchema.safeParse({ title: "x".repeat(120) })
        .success,
    ).toBe(true);
    expect(
      CreateDirectionRequestSchema.safeParse({ title: "Кардиология" }).success,
    ).toBe(true);
  });

  it("EARS-18.7: when a direction request carries a slug, the schema shall refuse it rather than honour the override", () => {
    // The address is derived from the title by the server and frozen on first
    // publish (017-design §9.3). It is not an editorial decision, so `.strict()`
    // makes a posted `slug` a 400 — the derivation has exactly ONE
    // implementation and a client cannot opt out of it.
    for (const slug of ["kardiologiya", "", null]) {
      expect(
        CreateDirectionRequestSchema.safeParse({ title: "Кардиология", slug })
          .success,
      ).toBe(false);
      expect(UpdateDirectionRequestSchema.safeParse({ slug }).success).toBe(
        false,
      );
    }
    expect(
      CreateDirectionRequestSchema.parse({ title: "Детская кардиология" }),
    ).toEqual({ title: "Детская кардиология" });
  });

  it("012 EARS-3: when a direction request carries a field the entity does not have, the schema shall refuse it", () => {
    // A direction has NO description and NO media (012-design §2 ER, §5.2
    // `PublicDirection { id, slug, title }`). `.strict()` turns an attempt to author
    // one into a refusal instead of a silently dropped field the operator would
    // believe was stored.
    for (const extra of [
      { description: "Про сердце" },
      { coverRef: "taxonomy/directions/covers/x.webp" },
      { mediaAction: "clear" },
      { stage: "running" },
    ]) {
      expect(
        CreateDirectionRequestSchema.safeParse({
          title: "Кардиология",
          ...extra,
        }).success,
      ).toBe(false);
      expect(
        UpdateDirectionRequestSchema.safeParse({
          title: "Кардиология",
          ...extra,
        }).success,
      ).toBe(false);
    }
  });

  it("012 EARS-3: when a direction PATCH omits a field, the schema shall mean unchanged — and shall refuse a null title", () => {
    const empty = UpdateDirectionRequestSchema.parse({});
    expect(Object.keys(empty)).toHaveLength(0);
    expect(
      UpdateDirectionRequestSchema.safeParse({ title: "Кардиология" }).success,
    ).toBe(true);
    // `title` is the direction's only descriptive value and NOT NULL in the DB,
    // so it is never cleared.
    expect(
      UpdateDirectionRequestSchema.safeParse({ title: null }).success,
    ).toBe(false);
  });

  it("012 EARS-3: when an admin direction detail is projected, it shall carry exactly the curated identity", () => {
    const detail = {
      id: "11111111-1111-4111-8111-111111111111",
      slug: "kardiologiya",
      title: "Кардиология",
      status: "draft" as const,
      firstPublishedAt: null,
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const parsed = DirectionAdminDetailSchema.parse(detail);
    expect(parsed).not.toHaveProperty("description");
    expect(parsed).not.toHaveProperty("coverUrl");
    // No `slugEditable` counterpart: "may the operator change the public URL"
    // has one permanent answer, and a boolean stating it would advertise an
    // affordance the interface does not offer.
    expect(parsed).not.toHaveProperty("slugEditable");
    expect(DirectionAdminListItemSchema.parse(detail)).not.toHaveProperty(
      "firstPublishedAt",
    );
  });
});

// 012 EARS-4 (#1286) — the partner wire contract. The partner-specific half of
// the matrix is the optional absolute-HTTPS website: everything else is the
// shared §2.2 vocabulary the sibling entities already prove.
describe("012 taxonomy — partner authoring contract (SSOT)", () => {
  it("012 EARS-4: when a partner create carries a title, the system shall accept it with an optional website", () => {
    expect(
      CreateOrganisationRequestSchema.parse({ title: "  Фармкомпания  " }),
    ).toEqual({ title: "Фармкомпания" });
    expect(
      CreateOrganisationRequestSchema.parse({
        title: "Фармкомпания",
        websiteUrl: "https://example.org/ru/about?x=1#top",
      }).websiteUrl,
      // Stored VERBATIM — path, query and fragment survive, because a sponsor's
      // URL is their identity and a "tidied" one may point elsewhere.
    ).toBe("https://example.org/ru/about?x=1#top");
  });

  it("EARS-20: when partner create or update carries a slug, the schema shall reject the client-owned identity", () => {
    expect(
      CreateOrganisationRequestSchema.safeParse({
        title: "System-owned address",
        slug: "client-owned-address",
      }).success,
    ).toBe(false);
    expect(
      UpdateOrganisationRequestSchema.safeParse({
        slug: "client-owned-address",
      }).success,
    ).toBe(false);
  });

  it("012 EARS-4: when the website is not an absolute https URL, the system shall reject it", () => {
    for (const bad of [
      "doctor.school",
      "/about",
      "http://example.org",
      "ftp://example.org",
      "javascript:alert(1)",
      "data:text/html,x",
      "https:///nohost",
      "",
    ]) {
      expect(
        CreateOrganisationRequestSchema.safeParse({
          title: "Партнёр",
          websiteUrl: bad,
        }).success,
        `websiteUrl ${JSON.stringify(bad)} must be refused`,
      ).toBe(false);
    }
    expect(
      CreateOrganisationRequestSchema.safeParse({
        title: "Партнёр",
        websiteUrl: `https://example.org/${"x".repeat(ORGANISATION_WEBSITE_URL_MAX)}`,
      }).success,
    ).toBe(false);
  });

  it("012 EARS-4: when the title is empty or over the matrix bound, the system shall reject it", () => {
    expect(
      CreateOrganisationRequestSchema.safeParse({ title: "   " }).success,
    ).toBe(false);
    expect(
      CreateOrganisationRequestSchema.safeParse({
        title: "x".repeat(ORGANISATION_TITLE_MAX + 1),
      }).success,
    ).toBe(false);
  });

  it("012 EARS-16: when client JSON supplies a storage reference or mediaAction on create, the system shall reject the request", () => {
    expect(
      CreateOrganisationRequestSchema.safeParse({
        title: "Партнёр",
        logoRef: "taxonomy/partners/logos/x.webp",
      }).success,
    ).toBe(false);
    expect(
      CreateOrganisationRequestSchema.safeParse({
        title: "Партнёр",
        logoUrl: "https://cdn.example.org/x.webp",
      }).success,
    ).toBe(false);
    // `mediaAction` is a PATCH-only verb — there is nothing to clear on create.
    expect(
      CreateOrganisationRequestSchema.safeParse({
        title: "Партнёр",
        mediaAction: "clear",
      }).success,
    ).toBe(false);
  });

  it("012 EARS-4: when a partner PATCH clears the website, the system shall accept null there but never for the title", () => {
    expect(UpdateOrganisationRequestSchema.parse({ websiteUrl: null })).toEqual(
      {
        websiteUrl: null,
      },
    );
    expect(UpdateOrganisationRequestSchema.parse({})).toEqual({});
    expect(
      UpdateOrganisationRequestSchema.parse({ mediaAction: "clear" })
        .mediaAction,
    ).toBe("clear");
    expect(
      UpdateOrganisationRequestSchema.safeParse({ title: null }).success,
    ).toBe(false);
    expect(
      UpdateOrganisationRequestSchema.safeParse({ mediaAction: "replace" })
        .success,
    ).toBe(false);
  });

  it("012 EARS-4: when an admin partner detail is projected, it shall carry the logo URL and never the storage key", () => {
    const detail = {
      id: "11111111-1111-4111-8111-111111111111",
      slug: "farmkompaniya",
      title: "Фармкомпания",
      logoUrl: "https://cdn.example.org/taxonomy/partners/logos/a.webp",
      websiteUrl: null,
      description: null,
      publicNameVisible: true,
      publicLogoVisible: true,
      catalogueHidden: false,
      roles: [],
      status: "draft" as const,
      firstPublishedAt: null,
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const parsed = OrganisationAdminDetailSchema.parse(detail);
    expect(parsed).not.toHaveProperty("logoRef");
    expect(parsed).not.toHaveProperty("slugEditable");
    expect(OrganisationAdminListItemSchema.parse(detail)).not.toHaveProperty(
      "logoUrl",
    );
  });
});

// 012 EARS-6 (#1288) — the wire-contract half of the event↔project relationship.
// The public summaries are a DISCLOSURE boundary (012-design §5.2): a field added
// to an admin projection must be unable to reach them by being spread into a
// response, which is what `.strict()` is asserted for here.

const PUBLIC_PROJECT_SUMMARY_KEYS = [
  "id",
  "slug",
  "title",
  "description",
  "coverUrl",
  "stage",
  "primaryPartner",
] as const;

const PUBLIC_EVENT_SUMMARY_KEYS = [
  "id",
  "slug",
  "title",
  "school",
  "startsAt",
  "state",
  "kind",
] as const;

const publicProjectSummary = {
  id: "22222222-2222-4222-8222-222222222222",
  slug: "kardio-school",
  title: "Кардиошкола",
  description: null,
  coverUrl: null,
  stage: "running",
  primaryPartner: null,
};

const publicEventSummary = {
  id: "33333333-3333-4333-8333-333333333333",
  slug: "vebinar-2026",
  title: "Вебинар 2026",
  school: "Кардиошкола",
  startsAt: new Date().toISOString(),
  state: "published",
  kind: {
    id: "44444444-4444-4444-8444-444444444444",
    slug: "vebinar",
    title: "Вебинар",
  },
};

describe("012 EARS-6 — event↔project relationship contract (SSOT)", () => {
  it("012 EARS-6: when a public project summary is projected, it shall carry exactly the §5.2 key set and refuse any admin or storage field", () => {
    const parsed = PublicProjectSummarySchema.parse(publicProjectSummary);
    expect(Object.keys(parsed).sort()).toEqual(
      [...PUBLIC_PROJECT_SUMMARY_KEYS].sort(),
    );
    for (const leak of [
      { coverRef: "taxonomy/projects/covers/a.webp" },
      { status: "draft" },
      { version: 1 },
      { deletedAt: null },
      { relationshipId: "44444444-4444-4444-8444-444444444444" },
      { kind: "school" },
    ]) {
      expect(
        PublicProjectSummarySchema.safeParse({
          ...publicProjectSummary,
          ...leak,
        }).success,
        `public project summary must refuse ${JSON.stringify(leak)}`,
      ).toBe(false);
    }
  });

  it("012 EARS-6: when a public event summary is projected, it shall carry exactly the §5.2 key set and refuse any admin or storage field", () => {
    const parsed = PublicEventSummarySchema.parse(publicEventSummary);
    expect(Object.keys(parsed).sort()).toEqual(
      [...PUBLIC_EVENT_SUMMARY_KEYS].sort(),
    );
    for (const leak of [
      { coverRef: "events/covers/a.webp" },
      { coverUrl: "https://cdn.example.org/a.webp" },
      { version: 2 },
      { deletedAt: null },
    ]) {
      expect(
        PublicEventSummarySchema.safeParse({ ...publicEventSummary, ...leak })
          .success,
        `public event summary must refuse ${JSON.stringify(leak)}`,
      ).toBe(false);
    }
  });

  it("012 EARS-6: when a public traversal is paged, the schema shall bound the limit and keep the cursor opaque", () => {
    expect(PublicCursorQuerySchema.parse({}).limit).toBe(20);
    expect(PublicCursorQuerySchema.parse({ limit: "5" }).limit).toBe(5);
    expect(
      PublicCursorQuerySchema.safeParse({ limit: PUBLIC_PAGE_SIZE_MAX + 1 })
        .success,
    ).toBe(false);
    expect(PublicCursorQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(PublicCursorQuerySchema.safeParse({ cursor: "" }).success).toBe(
      false,
    );
    // An unknown query key is a caller mistake, not a silently ignored field.
    expect(PublicCursorQuerySchema.safeParse({ offset: 10 }).success).toBe(
      false,
    );
  });

  it("012 EARS-6: when an affected row is previewed, the schema shall require an operator-readable title and refuse a draft status", () => {
    const row = {
      kind: "event↔project" as const,
      id: "44444444-4444-4444-8444-444444444444",
      title: "Вебинар 2026 — Кардиошкола",
      slug: null,
      status: "active" as const,
    };
    expect(LifecycleImpactRowSchema.parse(row)).toEqual(row);
    expect(
      LifecycleImpactRowSchema.safeParse({ ...row, title: null }).success,
    ).toBe(false);
    expect(
      LifecycleImpactRowSchema.safeParse({ ...row, title: "" }).success,
    ).toBe(false);
    // `draft` never appears — the affected list is scoped to public projections.
    expect(
      LifecycleImpactRowSchema.safeParse({ ...row, status: "draft" }).success,
    ).toBe(false);
    // ADR-0016 design §2.17 (#4609): the partners of an event are a relation kind.
    expect(
      LifecycleImpactRowSchema.safeParse({ ...row, kind: "event↔partner" })
        .success,
    ).toBe(true);
    expect(
      LifecycleImpactRowSchema.safeParse({ ...row, kind: "event↔unknown" })
        .success,
    ).toBe(false);

    const impact = {
      transition: "retire" as const,
      version: 1,
      affected: [row],
      impactToken: "signed.envelope.value",
    };
    expect(LifecycleImpactSchema.parse(impact)).toEqual(impact);
    // A transition with no visible consequence is an EMPTY list, never absent.
    expect(
      LifecycleImpactSchema.parse({ ...impact, affected: [] }).affected,
    ).toEqual([]);
    expect(
      LifecycleImpactSchema.safeParse({ ...impact, impactToken: "" }).success,
    ).toBe(false);
    expect(
      LifecycleImpactSchema.safeParse({ ...impact, version: 0 }).success,
    ).toBe(false);
    expect(
      LifecycleImpactSchema.safeParse({ ...impact, transition: "delete" })
        .success,
    ).toBe(false);
  });

  it("012 EARS-6: when a relate request is made, the schema shall demand two endpoint ids and refuse a client-supplied lifecycle field", () => {
    const body = {
      eventId: "33333333-3333-4333-8333-333333333333",
      projectId: "22222222-2222-4222-8222-222222222222",
    };
    expect(CreateEventProjectRequestSchema.parse(body)).toEqual(body);
    expect(
      CreateEventProjectRequestSchema.safeParse({ eventId: body.eventId })
        .success,
    ).toBe(false);
    for (const bad of ["", "not-a-uuid", "33333333-3333-4333-8333"]) {
      expect(
        CreateEventProjectRequestSchema.safeParse({ ...body, projectId: bad })
          .success,
        `projectId ${JSON.stringify(bad)} must be refused`,
      ).toBe(false);
    }
    // Lifecycle moves via retire/restore behind the §3.1 impact gate only.
    for (const leak of [
      { status: "active" },
      { version: 1 },
      { deletedAt: null },
    ]) {
      expect(
        CreateEventProjectRequestSchema.safeParse({ ...body, ...leak }).success,
        `create body must refuse ${JSON.stringify(leak)}`,
      ).toBe(false);
    }
  });

  it("012 EARS-6: when a relationship is projected for the admin, it shall round-trip both endpoints' display forms", () => {
    const detail = {
      id: "44444444-4444-4444-8444-444444444444",
      eventId: "33333333-3333-4333-8333-333333333333",
      eventTitle: "Вебинар 2026",
      eventSlug: "vebinar-2026",
      projectId: "22222222-2222-4222-8222-222222222222",
      projectTitle: "Кардиошкола",
      projectSlug: "kardio-school",
      status: "active" as const,
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    expect(EventProjectAdminDetailSchema.parse(detail)).toEqual(detail);
    expect(
      EventProjectAdminDetailSchema.safeParse({ ...detail, version: 0 })
        .success,
    ).toBe(false);
    expect(
      EventProjectAdminDetailSchema.safeParse({ ...detail, status: "draft" })
        .success,
    ).toBe(false);
  });
});

describe("012 EARS-25 / EARS-28 — event-kind dictionary contract (SSOT)", () => {
  it("012 EARS-25: a kind create requires a title and a non-empty, duplicate-free set of allowed formats, and accepts no slug or storefront attribute", () => {
    const body = { title: "Клинический разбор", allowedFormats: ["online"] };
    expect(CreateEventKindRequestSchema.safeParse(body).success).toBe(true);
    for (const bad of [
      { ...body, allowedFormats: [] },
      { ...body, allowedFormats: ["online", "online"] },
      { ...body, allowedFormats: ["webinar"] },
      { ...body, title: "" },
      { ...body, slug: "klinicheskiy-razbor" },
      { ...body, audience: "doctors" },
    ]) {
      expect(
        CreateEventKindRequestSchema.safeParse(bad).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
    expect(
      UpdateEventKindRequestSchema.safeParse({
        allowedFormats: ["offline", "hybrid"],
      }).success,
    ).toBe(true);
  });

  it("012 EARS-28: PublicEventKind is exactly { id, slug, title }", () => {
    const kind = {
      id: "55555555-5555-4555-8555-555555555555",
      slug: "efir",
      title: "Эфир",
    };
    expect(PublicEventKindSchema.parse(kind)).toEqual(kind);
    expect(
      PublicEventKindSchema.safeParse({ ...kind, allowedFormats: ["online"] })
        .success,
    ).toBe(false);
    expect(
      PublicEventKindSchema.safeParse({ ...kind, status: "published" }).success,
    ).toBe(false);
  });
});

describe("029 public expert count contract", () => {
  it("EARS-4: the count body is exactly { count }, a non-negative integer", () => {
    expect(PublicExpertCountSchema.parse({ count: 12 })).toEqual({ count: 12 });
    expect(PublicExpertCountSchema.safeParse({ count: -1 }).success).toBe(
      false,
    );
    expect(PublicExpertCountSchema.safeParse({ count: 1.5 }).success).toBe(
      false,
    );
    expect(
      PublicExpertCountSchema.safeParse({ count: 1, total: 1 }).success,
    ).toBe(false);
  });
});

describe("029 public experts list contract", () => {
  const item = {
    id: "0190a000-0000-7000-8000-000000000001",
    slug: "ivanova-anna",
    name: "Иванова Анна",
    professionalRole: "Ведёт школу эндокринолога.",
    credentials: "",
    affiliation: "",
    photoUrl: null,
    initials: "ИА",
    firstProject: { slug: "diabet-school", title: "Школа диабета" },
  };

  it("EARS-16: the list item is exactly the public summary + initials + firstProject, strict", () => {
    expect(PublicExpertListItemSchema.parse(item)).toEqual(item);
    expect(
      PublicExpertListItemSchema.parse({ ...item, firstProject: null })
        .firstProject,
    ).toBeNull();
    for (const extra of ["photoRef", "status", "userId", "bio", "version"]) {
      expect(
        PublicExpertListItemSchema.safeParse({ ...item, [extra]: "x" }).success,
        extra,
      ).toBe(false);
    }
    expect(
      PublicExpertListItemSchema.safeParse({
        ...item,
        firstProject: { ...item.firstProject, id: item.id },
      }).success,
    ).toBe(false);
    expect(
      PublicExpertListSchema.parse({
        data: [item],
        total: 1,
        listTotal: 1,
        facets: { project: [] },
      }).data,
    ).toHaveLength(1);
  });

  it("050 EARS-19: the experts read takes q, project and limit, 24 by default, and no cursor", () => {
    expect(PUBLIC_EXPERT_LIST.parseQuery({}).data).toEqual({
      project: [],
      limit: 24,
    });
    expect(
      PUBLIC_EXPERT_LIST.parseQuery({
        q: "Иванова",
        project: ["diabet-school", "ortho"],
        limit: "1000",
      }).data,
    ).toEqual({
      q: "Иванова",
      project: ["diabet-school", "ortho"],
      limit: 1000,
    });
    expect(PUBLIC_EXPERT_LIST.parseQuery({ cursor: "x" }).success).toBe(false);
  });
});

describe("012 EARS-31 — event_experts programme role and optional caption (#4306)", () => {
  const base = {
    eventId: "00000000-0000-4000-8000-000000000001",
    expertId: "00000000-0000-4000-8000-000000000002",
    position: 0,
  };

  it("012 EARS-31: a link create requires a programme role from the closed set and refuses any other value", () => {
    expect(CreateEventExpertRequestSchema.safeParse(base).success).toBe(false);
    expect(
      CreateEventExpertRequestSchema.safeParse({ ...base, programRole: "host" })
        .success,
    ).toBe(false);
    for (const programRole of EVENT_EXPERT_PROGRAM_ROLES) {
      expect(
        CreateEventExpertRequestSchema.parse({ ...base, programRole }),
      ).toMatchObject({ programRole });
    }
    expect(
      UpdateEventExpertRequestSchema.safeParse({ programRole: "speaker " })
        .success,
    ).toBe(false);
    expect(
      UpdateEventExpertRequestSchema.parse({ programRole: "moderator" }),
    ).toEqual({ programRole: "moderator" });
  });

  it("012 EARS-31: the caption is optional — absent, null or blank stores none, a written one is trimmed and bounded to 80", () => {
    const withRole = { ...base, programRole: "speaker" as const };
    expect(CreateEventExpertRequestSchema.parse(withRole).role).toBeUndefined();
    expect(
      CreateEventExpertRequestSchema.parse({ ...withRole, role: null }).role,
    ).toBeNull();
    expect(
      CreateEventExpertRequestSchema.parse({ ...withRole, role: "   " }).role,
    ).toBeNull();
    expect(
      CreateEventExpertRequestSchema.parse({ ...withRole, role: "  к.м.н.  " })
        .role,
    ).toBe("к.м.н.");
    expect(
      CreateEventExpertRequestSchema.safeParse({
        ...withRole,
        role: "x".repeat(81),
      }).success,
    ).toBe(false);
    expect(UpdateEventExpertRequestSchema.parse({ role: "" })).toEqual({
      role: null,
    });
    expect(UpdateEventExpertRequestSchema.parse({})).toEqual({});
  });

  it("012 EARS-32: a list item carries the expert's publication status beside the link status, and the link detail does not", () => {
    const item = {
      id: base.eventId,
      eventId: base.eventId,
      expertId: base.expertId,
      programRole: "speaker",
      role: null,
      position: 0,
      status: "active",
      version: 1,
      updatedAt: "2026-12-16T00:00:00.000Z",
    };
    for (const expertStatus of ["draft", "published", "retired"]) {
      expect(
        EventExpertAdminListItemSchema.parse({ ...item, expertStatus }),
      ).toMatchObject({ status: "active", expertStatus });
    }
    expect(EventExpertAdminListItemSchema.safeParse(item).success).toBe(false);
    expect(Object.keys(EventExpertAdminDetailSchema.shape)).not.toContain(
      "expertStatus",
    );
  });

  it("012 EARS-31: the admin projection carries the programme role, the public speaker item carries a nullable caption and no programme role", () => {
    const detail = {
      id: base.eventId,
      eventId: base.eventId,
      expertId: base.expertId,
      programRole: "moderator",
      role: null,
      position: 0,
      status: "active",
      version: 1,
      createdAt: "2026-11-26T00:00:00.000Z",
      updatedAt: "2026-11-26T00:00:00.000Z",
    };
    expect(EventExpertAdminDetailSchema.parse(detail)).toMatchObject({
      programRole: "moderator",
      role: null,
    });
    expect(
      EventExpertAdminDetailSchema.safeParse({ ...detail, programRole: null })
        .success,
    ).toBe(false);
    expect(Object.keys(EventExpertAdminListItemSchema.shape)).toContain(
      "programRole",
    );
    expect(PublicExpertSpeakerSchema.shape.role.safeParse(null).success).toBe(
      true,
    );
    expect(Object.keys(PublicExpertSpeakerSchema.shape)).not.toContain(
      "programRole",
    );
  });

  it("012 EARS-31: each programme role has exactly one Russian name", () => {
    expect(EVENT_EXPERT_PROGRAM_ROLE_LABELS).toEqual({
      speaker: "Докладчик",
      moderator: "Модератор",
    });
  });
});
