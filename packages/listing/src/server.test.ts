import { createPublicListContract } from "@ds/schemas";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { listMetadata, readPublicList, readShownCount } from "./server";

const contract = createPublicListContract({
  item: z.object({ slug: z.string() }),
  facets: { project: z.string().regex(/^[a-z-]+$/) },
  first: 24,
});
const withSearch = { search: { label: "Имя", placeholder: "Поиск" } };
const URL_ = "http://api.test/v1/public/experts";
const respond = (body: unknown, status = 200) =>
  vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(JSON.stringify(body), { status }));

afterEach(() => vi.restoreAllMocks());

describe("050 the server read of a list page", () => {
  it("050 EARS-8: the whole visible extent is one read, each bad value of the link dropped alone", async () => {
    const value = { data: [], total: 0, listTotal: 3, facets: { project: [] } };
    const fetched = respond(value);
    const raw = { project: ["orto", "НЕТ"], count: "48", tab: "past" };
    const page = await readPublicList(contract, withSearch, raw, URL_);
    expect(fetched.mock.calls[0]![0]).toBe(`${URL_}?project=orto&limit=48`);
    expect(page).toEqual({
      first: 24,
      raw,
      state: { project: ["orto"], q: undefined, count: 48 },
      read: { ok: true, value },
    });
  });

  it("050 EARS-15: a refused, an unreadable and an unreachable answer are a failed read", async () => {
    respond({}, 500);
    expect((await readPublicList(contract, withSearch, {}, URL_)).read.ok).toBe(
      false,
    );
    respond({ data: [] });
    expect((await readPublicList(contract, withSearch, {}, URL_)).read.ok).toBe(
      false,
    );
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));
    expect((await readPublicList(contract, withSearch, {}, URL_)).read.ok).toBe(
      false,
    );
  });

  it("050 EARS-8: a list without a search ignores `q` of the link; a list with one reads it", async () => {
    const fetched = respond({});
    const raw = { q: "zzz", project: "orto" };
    const { state } = await readPublicList(contract, {}, raw, URL_);
    expect(fetched.mock.calls[0]![0]).toBe(`${URL_}?project=orto&limit=24`);
    expect(state.q).toBeUndefined();
    await readPublicList(contract, withSearch, raw, URL_);
    expect(fetched.mock.calls[1]![0]).toContain("q=zzz");
  });

  it("050 EARS-11: the canonical address is the page without its list keys", () => {
    expect(listMetadata({ path: "/experts" })).toEqual({
      alternates: { canonical: "/experts" },
    });
  });

  it("050 EARS-21: a section's length keeps the bounds of a list", () => {
    expect(readShownCount({}, 5)).toBe(5);
    expect(readShownCount({ count: "2" }, 5)).toBe(5);
    expect(readShownCount({ count: "15" }, 5)).toBe(15);
    expect(readShownCount({ count: "5000" }, 5)).toBe(1000);
  });

  it("050 EARS-21: each section of a page reads its own length", () => {
    const raw = { projects: "18", events: "x", count: "40" };
    expect(readShownCount(raw, 6, "projects")).toBe(18);
    expect(readShownCount(raw, 5, "events")).toBe(5);
    expect(readShownCount(raw, 8, "experts")).toBe(8);
  });
});
