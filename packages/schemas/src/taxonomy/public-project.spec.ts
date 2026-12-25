import { describe, expect, it } from "vitest";
import {
  PUBLIC_PROJECT_LIST,
  PublicProjectCatalogItemSchema,
  PublicProjectCatalogSchema,
  PublicProjectResultSchema,
  PublicProjectSchema,
  PublicProjectSelectionSchema,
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
  investor: { slug: "farma-plus", title: "Фарма Плюс", logoUrl: null },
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
      slug: "farma-plus",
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
        investor: { ...item.investor, id: "farma" },
      }).success,
    ).toBe(false);
  });

  it("030 EARS-8, EARS-13: an organization shall carry the address of its partner page or null, never leave it out", () => {
    const { slug: _investor, ...investor } = item.investor;
    const { slug: _organisation, ...organisation } = page.organisations[0]!;
    const catalog = (value: object) =>
      PublicProjectCatalogItemSchema.safeParse({ ...item, investor: value })
        .success;
    const project = (value: object) =>
      PublicProjectSchema.safeParse({ ...page, organisations: [value] })
        .success;
    for (const slug of ["farma-plus", null]) {
      expect(catalog({ ...investor, slug })).toBe(true);
      expect(project({ ...organisation, slug })).toBe(true);
    }
    for (const wrong of [{}, { slug: "" }, { slug: "Фарма Плюс" }]) {
      expect(catalog({ ...investor, ...wrong })).toBe(false);
      expect(project({ ...organisation, ...wrong })).toBe(false);
    }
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

describe("030 EARS-22 — «Показывать на главной» contract", () => {
  const create = {
    title: "Ортобиология",
    stage: "running",
    defaultAudience: "doctors",
  } as const;

  it("EARS-22: a new project shall be marked «Показывать на главной» unless the form clears it", () => {
    expect(CreateProjectRequestSchema.parse(create).showOnHome).toBe(true);
    expect(
      CreateProjectRequestSchema.parse({ ...create, showOnHome: false })
        .showOnHome,
    ).toBe(false);
  });

  it("EARS-22: a PATCH shall set or clear the mark and keep it when omitted", () => {
    expect(
      UpdateProjectRequestSchema.parse({ showOnHome: false }).showOnHome,
    ).toBe(false);
    expect(
      UpdateProjectRequestSchema.parse({ showOnHome: true }).showOnHome,
    ).toBe(true);
    expect(
      "showOnHome" in UpdateProjectRequestSchema.parse({ title: "Т" }),
    ).toBe(false);
  });

  it("EARS-22: a value that is not a boolean shall be refused with a field error", () => {
    for (const bad of ["true", 1, null, "да"]) {
      for (const parsed of [
        CreateProjectRequestSchema.safeParse({ ...create, showOnHome: bad }),
        UpdateProjectRequestSchema.safeParse({ showOnHome: bad }),
      ]) {
        expect(parsed.success, JSON.stringify(bad)).toBe(false);
        expect(parsed.error?.issues[0]?.path).toEqual(["showOnHome"]);
      }
    }
  });

  it("EARS-22: the admin detail shall carry the mark and no public item shall", () => {
    expect(
      ProjectAdminDetailSchema.shape.showOnHome.safeParse(false).success,
    ).toBe(true);
    expect(
      PublicProjectCatalogItemSchema.safeParse({ ...item, showOnHome: true })
        .success,
    ).toBe(false);
    expect(
      PublicProjectSchema.safeParse({
        ...page,
        soughtExpert: null,
        showOnHome: true,
      }).success,
    ).toBe(false);
  });

  it("EARS-22: the home selection shall accept onHome=true or nothing and refuse any other value", () => {
    expect(PublicProjectSelectionSchema.parse({})).toEqual({});
    expect(PublicProjectSelectionSchema.parse({ onHome: "true" })).toEqual({
      onHome: true,
    });
    for (const bad of ["false", "1", "", "TRUE", "yes"]) {
      const parsed = PublicProjectSelectionSchema.safeParse({ onHome: bad });
      expect(parsed.success, bad).toBe(false);
      expect(parsed.error?.issues[0]?.path).toEqual(["onHome"]);
    }
  });
});

describe("050 EARS-19, EARS-20 — the catalog on the list contract", () => {
  it("the read takes q, stage, output and limit, 12 by default, and nothing else", () => {
    expect(PUBLIC_PROJECT_LIST.parseQuery({}).data).toEqual({
      stage: [],
      output: [],
      limit: 12,
    });
    expect(
      PUBLIC_PROJECT_LIST.parseQuery({
        q: " орто ",
        stage: ["running", "soon"],
        output: "podcast",
        limit: "1",
      }).data,
    ).toEqual({
      q: "орто",
      stage: ["running", "soon"],
      output: ["podcast"],
      limit: 1,
    });
    for (const refused of [
      { cursor: "x" },
      { stage: "paused" },
      { output: "Not a slug" },
      { limit: "1001" },
      { onHome: "true" },
    ])
      expect(PUBLIC_PROJECT_LIST.parseQuery(refused).success).toBe(false);
  });

  it("the page's URL never carries the home selection", () => {
    const state = PUBLIC_PROJECT_LIST.url.read({
      stage: "soon",
      onHome: "true",
    });
    expect(state).toEqual({ stage: ["soon"], output: [], count: 12 });
    expect(PUBLIC_PROJECT_LIST.url.encode(state)).toEqual([["stage", "soon"]]);
  });

  it("the answer holds the cards, both totals and the options of the two facets", () => {
    const answer = {
      data: [item],
      total: 1,
      listTotal: 15,
      facets: {
        stage: [{ value: "running", label: "Проект идёт", count: 0 }],
        output: [{ value: "podcast", label: "Подкаст", count: 1 }],
      },
    };
    expect(PublicProjectCatalogSchema.parse(answer)).toEqual(answer);
    expect(PublicProjectCatalogSchema.safeParse({ data: [item] }).success).toBe(
      false,
    );
  });
});
