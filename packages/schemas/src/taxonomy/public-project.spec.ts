import { describe, expect, it } from "vitest";
import {
  PublicProjectCatalogItemSchema,
  PublicProjectResultSchema,
  PublicProjectSchema,
} from "./public-project.js";
import {
  CreateProjectRequestSchema,
  PROJECT_SOUGHT_EXPERT_MAX,
  ProjectAdminDetailSchema,
  UpdateProjectRequestSchema,
} from "./taxonomy.schema.js";

const item = {
  slug: "ortobiologiya",
  title: "Ортобиология",
  description: "О проекте",
  coverUrl: null,
  stage: "soon",
  stageNote: "идёт набор команды",
  outputs: ["Школа", "Подкаст"],
  investor: { title: "Фарма Плюс", logoUrl: null },
};

const page = {
  slug: "ortobiologiya",
  title: "Ортобиология",
  description: "О проекте",
  coverUrl: null,
  stage: "running",
  stageNote: null,
  curatorName: "Иванова Анна Сергеевна",
  resultCount: 2,
  expertCount: 3,
  sinceYear: 2024,
  organisations: [
    {
      title: "Фарма Плюс",
      logoUrl: null,
      roleTitle: "Инвестор проекта",
      note: null,
      isInvestor: true,
    },
  ],
  investorPlaceOpen: false,
  soughtExpert: null,
};

describe("030 public project contract", () => {
  it("EARS-8: a catalog item shall carry no project kind, status or storage key", () => {
    expect(PublicProjectCatalogItemSchema.parse(item)).toEqual(item);
    for (const leak of [
      { kind: "school" },
      { legacyKind: "school" },
      { status: "published" },
      { coverRef: "taxonomy/projects/covers/a.webp" },
      { id: "22222222-2222-4222-8222-222222222222" },
    ]) {
      expect(
        PublicProjectCatalogItemSchema.safeParse({ ...item, ...leak }).success,
        JSON.stringify(leak),
      ).toBe(false);
    }
    expect(
      PublicProjectCatalogItemSchema.safeParse({
        ...item,
        investor: { ...item.investor, slug: "farma" },
      }).success,
    ).toBe(false);
  });

  it("EARS-13: the project read shall carry the curator's name and nothing else of the curator", () => {
    expect(PublicProjectSchema.parse(page)).toEqual(page);
    for (const leak of [
      { curator: { slug: "ivanova" } },
      { curatorSlug: "ivanova" },
      { kind: "school" },
    ]) {
      expect(
        PublicProjectSchema.safeParse({ ...page, ...leak }).success,
        JSON.stringify(leak),
      ).toBe(false);
    }
  });

  it("EARS-13: a result shall carry no row id, since results are replaced as a set", () => {
    const result = {
      kindTitle: "Школа",
      title: "Школа ортобиологии",
      description: null,
      storefrontUrl: "https://doctor.school/schools/ortho",
    };
    expect(PublicProjectResultSchema.parse(result)).toEqual(result);
    expect(
      PublicProjectResultSchema.safeParse({
        ...result,
        id: "22222222-2222-4222-8222-222222222222",
      }).success,
    ).toBe(false);
  });
});

describe("030 EARS-21 — «Кого ищет проект» contract", () => {
  const create = {
    title: "Ортобиология",
    stage: "running",
    defaultAudience: "doctors",
  } as const;

  it("EARS-21: the admin form shall store the trimmed free text", () => {
    expect(
      CreateProjectRequestSchema.parse({
        ...create,
        soughtExpert: "  эксперта по регенеративной медицине ",
      }).soughtExpert,
    ).toBe("эксперта по регенеративной медицине");
    expect(
      UpdateProjectRequestSchema.parse({ soughtExpert: "врача-ортопеда" })
        .soughtExpert,
    ).toBe("врача-ортопеда");
  });

  it("EARS-21: an empty or whitespace-only value shall clear the field", () => {
    for (const empty of ["", "   ", null]) {
      expect(
        UpdateProjectRequestSchema.parse({ soughtExpert: empty }).soughtExpert,
        JSON.stringify(empty),
      ).toBeNull();
    }
    expect(
      "soughtExpert" in UpdateProjectRequestSchema.parse({ title: "Т" }),
    ).toBe(false);
    expect(
      CreateProjectRequestSchema.parse(create).soughtExpert,
    ).toBeUndefined();
  });

  it("EARS-21: a value over the bound shall be refused with a field error", () => {
    const over = "э".repeat(PROJECT_SOUGHT_EXPERT_MAX + 1);
    for (const schema of [
      CreateProjectRequestSchema.safeParse({ ...create, soughtExpert: over }),
      UpdateProjectRequestSchema.safeParse({ soughtExpert: over }),
    ]) {
      expect(schema.success).toBe(false);
      expect(schema.error?.issues[0]?.path).toEqual(["soughtExpert"]);
    }
    expect(
      UpdateProjectRequestSchema.safeParse({
        soughtExpert: "э".repeat(PROJECT_SOUGHT_EXPERT_MAX),
      }).success,
    ).toBe(true);
  });

  it("EARS-21: the admin detail and the project read shall carry it as a nullable string", () => {
    expect(
      PublicProjectSchema.parse({ ...page, soughtExpert: "врача-ортопеда" })
        .soughtExpert,
    ).toBe("врача-ортопеда");
    const { soughtExpert: _omitted, ...withoutField } = page;
    expect(PublicProjectSchema.safeParse(withoutField).success).toBe(false);
    expect(
      ProjectAdminDetailSchema.shape.soughtExpert.safeParse(null).success,
    ).toBe(true);
  });
});
