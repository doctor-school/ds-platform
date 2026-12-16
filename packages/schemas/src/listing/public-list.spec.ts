import { describe, expect, it } from "vitest";
import { z } from "zod";
import { encodeQueryString, rawQueryFromEntries } from "./list-query.js";
import {
  createPublicListContract,
  PUBLIC_LIST_FACET_OPTIONS_MAX,
} from "./public-list.js";

// 050 V-1 — the contract of a public list: one description of its facets gives
// the read's query, its answer and the page's URL state.

const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const list = createPublicListContract({
  item: z.object({ id: z.string() }).strict(),
  facets: { project: slug, stage: z.enum(["running", "soon"]) },
  first: 24,
});

const href = (raw: Parameters<typeof list.url.read>[0]) =>
  encodeQueryString(list.url.encode(list.url.read(raw)));

describe("050 public list contract — the read", () => {
  it("050 EARS-19: an empty query reads the first size of the whole list", () => {
    expect(list.parseQuery({}).data).toEqual({
      project: [],
      stage: [],
      limit: 24,
    });
  });

  it("050 EARS-19: a facet takes one or several values, repeated or comma-spelled, each once", () => {
    expect(list.parseQuery({ project: "a" }).data?.project).toEqual(["a"]);
    expect(list.parseQuery({ project: ["a", "b"] }).data?.project).toEqual([
      "a",
      "b",
    ]);
    expect(list.parseQuery({ project: "a,b,a" }).data?.project).toEqual([
      "a",
      "b",
    ]);
  });

  it("050 EARS-19: q is normalised, trimmed, at most 160 characters, and empty is absent", () => {
    expect(list.parseQuery({ q: "  Петрова\u00a0" }).data?.q).toBe("Петрова");
    expect(list.parseQuery({ q: "   " }).data).not.toHaveProperty("q", "");
    expect(list.parseQuery({ q: "   " }).data?.q).toBeUndefined();
    expect(list.parseQuery({ q: ` ${"я".repeat(160)} ` }).success).toBe(true);
    expect(list.parseQuery({ q: "я".repeat(161) }).success).toBe(false);
    // A NUL is no text: Postgres refuses it, so the read answers 400, not 500.
    expect(list.parseQuery({ q: "а\u0000б" }).success).toBe(false);
  });

  it("050 EARS-19: limit is 1–1000", () => {
    expect(list.parseQuery({ limit: "1" }).data?.limit).toBe(1);
    expect(list.parseQuery({ limit: "1000" }).data?.limit).toBe(1000);
    for (const limit of ["0", "1001", "-1", "1.5", "ten"]) {
      expect(list.parseQuery({ limit }).success, limit).toBe(false);
    }
  });

  it("050 EARS-19: a malformed facet value or an undeclared key is refused", () => {
    expect(list.parseQuery({ project: "Not A Slug" }).success).toBe(false);
    expect(list.parseQuery({ stage: "done" }).success).toBe(false);
    expect(list.parseQuery({ cursor: "abc" }).success).toBe(false);
  });

  it("050 EARS-19: the answer carries the records, both totals and the options of every facet", () => {
    const option = { value: "a", label: "А", count: 0 };
    const answer = {
      data: [{ id: "1" }],
      total: 1,
      listTotal: 62,
      facets: { project: [option], stage: [] },
    };
    expect(list.answerSchema.parse(answer)).toEqual(answer);
    expect(
      list.answerSchema.safeParse({ ...answer, facets: { project: [option] } })
        .success,
    ).toBe(false);
    expect(
      list.answerSchema.safeParse({ ...answer, listTotal: undefined }).success,
    ).toBe(false);
    expect(
      list.answerSchema.safeParse({
        ...answer,
        facets: {
          ...answer.facets,
          project: Array.from(
            { length: PUBLIC_LIST_FACET_OPTIONS_MAX + 1 },
            () => option,
          ),
        },
      }).success,
    ).toBe(false);
  });
});

describe("050 public list contract — the URL", () => {
  it("050 EARS-8: a state survives the URL, facets first, then q, then count", () => {
    const state = {
      project: ["b", "a"],
      stage: ["running" as const],
      q: "петрова",
      count: 48,
    };
    const entries = list.url.encode(state);
    expect(entries).toEqual([
      ["project", "b"],
      ["project", "a"],
      ["stage", "running"],
      ["q", "петрова"],
      ["count", "48"],
    ]);
    expect(list.url.read(rawQueryFromEntries(entries))).toEqual(state);
  });

  it("050 EARS-8: the default length is not written", () => {
    expect(href({})).toBe("");
    expect(href({ count: "24" })).toBe("");
    expect(href({ count: "25" })).toBe("count=25");
  });

  it("050 EARS-8: the comma spelling is read and written back repeated", () => {
    expect(href({ project: "a,b" })).toBe("project=a&project=b");
  });

  it("050 EARS-10: one bad value is dropped alone", () => {
    expect(
      list.url.read({
        project: ["a", "Not A Slug", "b"],
        stage: "done",
        q: "я".repeat(161),
        count: "many",
      }),
    ).toEqual({ project: ["a", "b"], stage: [], count: 24 });
    expect(list.url.read({ project: "a", count: "x", q: "ок" })).toEqual({
      project: ["a"],
      stage: [],
      q: "ок",
      count: 24,
    });
  });

  it("050 EARS-10: a length below the first size reads as the first, above 1000 as 1000", () => {
    for (const count of ["0", "-5", "1", "23"]) {
      expect(list.url.read({ count }).count, count).toBe(24);
    }
    for (const count of ["1001", "99999999999999999999999"]) {
      expect(list.url.read({ count }).count, count).toBe(1000);
    }
  });

  it("050 EARS-8: the read asks for exactly the state of the URL", () => {
    const state = list.url.read({ project: "a", q: "ок", count: "48" });
    const entries = list.readEntries(state);
    expect(entries).toEqual([
      ["project", "a"],
      ["q", "ок"],
      ["limit", "48"],
    ]);
    expect(list.parseQuery(rawQueryFromEntries(entries)).data).toEqual({
      project: ["a"],
      stage: [],
      q: "ок",
      limit: 48,
    });
  });
});
