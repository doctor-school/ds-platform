import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/** 053 V-12: the metadata of `/model` and its HTML for every value of `view`. */
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({ host: "academy.example", "x-forwarded-proto": "https" }),
}));

const page = await import("./page");

type Query = Record<string, string | string[]>;
const QUERIES: readonly Query[] = [
  {},
  { view: "case-4" },
  { view: "expert" },
  { view: "place-fund" },
  { view: "nothing" },
  { view: ["case-1", "case-2"], utm_source: "letter" },
];
/** As Next calls them: a query the page does not take changes nothing. */
const describePage = page.generateMetadata as (props: {
  searchParams: Promise<Query>;
}) => ReturnType<typeof page.generateMetadata>;
const drawPage = page.default as (props: {
  searchParams: Promise<Query>;
}) => ReactElement;

describe("053 the route /model", () => {
  it("EARS-1, EARS-7: the page has its own title and description, one canonical address for every view, and may be indexed", async () => {
    const description =
      "Врачи учатся на случаях друг друга, партнёры помогают появляться новым урокам.";
    for (const query of QUERIES)
      expect(
        await describePage({ searchParams: Promise.resolve(query) }),
      ).toEqual({
        title: "Макет Doctor.School\u00a0— Академия",
        description,
        alternates: { canonical: "https://academy.example/model" },
        openGraph: {
          type: "website",
          url: "https://academy.example/model",
          title: "Макет Doctor.School\u00a0— Академия",
          description,
        },
      });
  });

  it("EARS-7: the poster and the story in the HTML are the same for every view", () => {
    const [whole, ...others] = QUERIES.map((query) =>
      renderToStaticMarkup(drawPage({ searchParams: Promise.resolve(query) })),
    );
    expect(whole).toContain("/model/poster.");
    expect(whole).toContain("Врач приносит случай");
    expect(whole).toContain("Первая школа");
    for (const other of others) expect(other).toBe(whole);
  });
});
