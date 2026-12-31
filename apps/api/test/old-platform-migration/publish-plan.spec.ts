import { describe, expect, it } from "vitest";

import {
  planPublish,
  type ExpertRow,
  type OrganisationRow,
  type PublishState,
} from "../../src/old-platform-migration/publish/publish-plan.js";
import { publishReport } from "../../src/old-platform-migration/publish/publish-report.js";

/** #4498 — which drafts of the import are published, and why the others are not. */
const expert = (id: string, over: Partial<ExpertRow> = {}): ExpertRow => ({
  id,
  version: 1,
  familyName: `Пробников-${id}`,
  givenName: "Иван",
  patronymic: null,
  professionalRole: null,
  credentials: "к. м. н.",
  status: "draft",
  publishedBefore: false,
  contentRemoved: false,
  made: true,
  statusEdited: false,
  ...over,
});
const organisation = (
  id: string,
  over: Partial<OrganisationRow> = {},
): OrganisationRow => ({
  id,
  version: 1,
  roles: [{ status: "active" }],
  status: "draft",
  publishedBefore: false,
  made: true,
  statusEdited: false,
  ...over,
});
const plan = (over: Partial<PublishState>) =>
  planPublish({
    experts: [],
    carriedExperts: new Set(over.experts?.map((e) => e.id)),
    undecided: new Set(),
    organisations: [],
    carriedOrganisations: new Set(over.organisations?.map((o) => o.id)),
    ...over,
  });
const outcomeOf = (row: ExpertRow, over: Partial<PublishState> = {}) =>
  plan({ experts: [row], ...over }).experts.get(row);

describe("#4498 the experts", () => {
  it("#4498: a draft with a role or with regalia is published", () => {
    expect(outcomeOf(expert("a"))).toBe("publish");
    expect(
      outcomeOf(expert("a", { credentials: null, professionalRole: "Врач" })),
    ).toBe("publish");
  });

  it("#4498: a draft made for a person of a programme has no crosswalk row and is published too", () => {
    expect(outcomeOf(expert("a"), { carriedExperts: new Set() })).toBe(
      "publish",
    );
  });

  it("#4498: an expert the import neither made nor reached is not looked at", () => {
    const own = expert("a", { made: false });
    expect(outcomeOf(own, { carriedExperts: new Set() })).toBeUndefined();
  });

  it("#4498: a draft that was in DS before the import stays an editor's", () => {
    expect(outcomeOf(expert("a", { made: false }))).toBe("in-ds-before");
  });

  it("#4498: no role and no regalia, or no given name: a draft", () => {
    expect(outcomeOf(expert("a", { credentials: null }))).toBe(
      "no-role-or-regalia",
    );
    expect(outcomeOf(expert("a", { givenName: null }))).toBe("no-name");
  });

  it("#4498: both experts of an undecided pair stay drafts", () => {
    const [a, b, c] = [expert("a"), expert("b"), expert("c")];
    const { experts } = plan({
      experts: [a, b, c],
      undecided: new Set(["a", "b"]),
    });
    expect([a, b, c].map((e) => experts.get(e))).toEqual([
      "undecided-double",
      "undecided-double",
      "publish",
    ]);
  });

  it("#4498: the full name of a published expert, whatever its case and outer spaces, keeps the draft; a draft or a retired namesake does not", () => {
    const name = { familyName: "Макетов", givenName: "Пётр" };
    const namesake = (over: Partial<ExpertRow>) =>
      expert("own", {
        familyName: " МАКЕТОВ",
        givenName: "пётр ",
        made: false,
        ...over,
      });
    const row = expert("a", name);
    const withNamesake = (over: Partial<ExpertRow>) =>
      plan({
        experts: [row, namesake(over)],
        carriedExperts: new Set(["a"]),
      }).experts.get(row);
    expect(withNamesake({ status: "published" })).toBe("same-name-published");
    expect(withNamesake({ status: "published", patronymic: "Тестович" })).toBe(
      "publish",
    );
    expect(withNamesake({ status: "draft" })).toBe("publish");
    expect(withNamesake({ status: "retired" })).toBe("publish");
  });

  it("#4498: a draft that was published before, or whose status somebody else changed, is never published again", () => {
    expect(outcomeOf(expert("a", { publishedBefore: true }))).toBe(
      "published-or-retired-before",
    );
    expect(outcomeOf(expert("a", { statusEdited: true }))).toBe(
      "published-or-retired-before",
    );
  });

  it("#4498: a person who was taken off the site stays off", () => {
    expect(outcomeOf(expert("a", { contentRemoved: true }))).toBe(
      "content-removed",
    );
  });

  it("#4498: a published and a retired one are counted apart", () => {
    expect(outcomeOf(expert("a", { status: "published" }))).toBe(
      "already-published",
    );
    expect(outcomeOf(expert("a", { status: "retired" }))).toBe("retired");
  });
});

describe("#4498 the organisations", () => {
  const outcome = (
    over: Partial<OrganisationRow>,
    state: Partial<PublishState> = {},
  ) => {
    const row = organisation("o", over);
    return plan({ organisations: [row], ...state }).organisations.get(row);
  };

  it("#4498: a draft partner with an active role is published, one without stays", () => {
    expect(outcome({})).toBe("publish");
    expect(outcome({ roles: [{ status: "retired" }] })).toBe("no-active-role");
    expect(outcome({ roles: [] })).toBe("no-active-role");
  });

  it("#4498: an organisation of an editor, or returned to draft by one, stays", () => {
    expect(outcome({}, { carriedOrganisations: new Set() })).toBeUndefined();
    expect(outcome({ made: false })).toBe("in-ds-before");
    expect(outcome({ publishedBefore: true })).toBe(
      "published-or-retired-before",
    );
    expect(outcome({ statusEdited: true })).toBe("published-or-retired-before");
    expect(outcome({ status: "published" })).toBe("already-published");
    expect(outcome({ status: "retired" })).toBe("retired");
  });
});

describe("#4498 the report", () => {
  it("#4498: every record is counted once and nothing but counts is printed", () => {
    const report = publishReport(
      plan({
        experts: [
          expert("a"),
          expert("b", { credentials: null }),
          expert("c", { status: "published" }),
        ],
        organisations: [organisation("o"), organisation("p", { roles: [] })],
      }),
      true,
    );
    expect(report).toEqual({
      dryRun: true,
      experts: {
        read: 3,
        published: 1,
        alreadyPublished: 1,
        retired: 0,
        inDsBefore: 0,
        leftDraft: {
          "published-or-retired-before": 0,
          "content-removed": 0,
          "no-name": 0,
          "no-role-or-regalia": 1,
          "undecided-double": 0,
          "same-name-published": 0,
        },
      },
      organisations: {
        read: 2,
        published: 1,
        alreadyPublished: 0,
        retired: 0,
        inDsBefore: 0,
        leftDraft: { "published-or-retired-before": 0, "no-active-role": 1 },
      },
      writes: { experts: 1, organisations: 1 },
    });
  });
});
