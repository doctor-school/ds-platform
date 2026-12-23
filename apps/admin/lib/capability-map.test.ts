import { describe, expect, it } from "vitest";
import {
  type CapabilitiesView,
  type CapabilitiesVocabulary,
  capabilitiesHref,
  capabilitiesViewFromAddress,
  narrowCapabilities,
  relatedView,
  searchCapabilities,
  showCapabilities,
  withoutFilters,
} from "./capability-map";

/** 60 records: ids r0…r59, every third one «Нельзя», the second half another topic. */
const records = Array.from({ length: 60 }, (_, at) => ({
  id: `r${at}`,
  state: at % 3 === 0 ? ("limit" as const) : ("works" as const),
  topic: at < 30 ? "sign-in" : "broadcast",
  places: [{ id: "admin" as const, label: "Админка", host: null }],
}));
const known: CapabilitiesVocabulary = {
  status: new Set(["works", "limit"]),
  place: new Set(["admin", "doctor"]),
  topic: new Set(["sign-in", "broadcast"]),
  record: new Set(records.map(({ id }) => id)),
};
/** «one» is answered by r40, r3 and r1 in that order; anything else by nothing. */
const search = (query: string) =>
  query.length < 2
    ? null
    : query === "one"
      ? [40, 3, 1].map((at) => records[at]!)
      : [];
const read = (query: string) =>
  capabilitiesViewFromAddress(new URLSearchParams(query), known);
const show = (view: CapabilitiesView) =>
  showCapabilities(records, search, view);
const ids = (view: CapabilitiesView) => show(view).rows.map(({ id }) => id);

describe("051 EARS-7 the address of «Что умеет платформа»", () => {
  it("051 EARS-7: a full view survives the address", () => {
    const view: CapabilitiesView = {
      q: "скрыть прошедший эфир",
      status: "works",
      place: "admin",
      topic: "broadcast",
      page: 2,
      record: "r40",
    };
    const href = capabilitiesHref("/capabilities", view);
    expect(read(href.split("?")[1]!)).toEqual(view);
  });

  it("051 EARS-7: the plain list is the bare path", () => {
    expect(capabilitiesHref("/capabilities", read(""))).toBe("/capabilities");
  });

  it.each([
    ["status", "status=wrong&topic=broadcast"],
    ["place", "place=mars&topic=broadcast"],
    ["page", "page=-3&topic=broadcast"],
    ["record", "record=gone&topic=broadcast"],
    ["an unknown key", "sort=asc&topic=broadcast"],
  ])("051 EARS-7: an unknown %s is dropped alone", (_name, query) => {
    expect(read(query)).toEqual({ ...read(""), topic: "broadcast" });
  });

  it("051 EARS-7: a page past the last one shows the last one", () => {
    expect(show(read("page=99")).view.page).toBe(3);
  });

  it("051 EARS-7: a link that names a record shows its page and the record open", () => {
    const shown = show(read("record=r40"));
    expect(shown.view.page).toBe(2);
    expect(shown.openId).toBe("r40");
    expect(shown.rows.map(({ id }) => id)).toContain("r40");
  });

  it("051 EARS-3 / EARS-7: a related record outside the found ones is shown in the whole list", () => {
    const shown = show({ ...read("q=one&status=limit"), record: "r2" });
    expect(shown.view).toEqual({ ...read(""), record: "r2" });
    expect(shown.openId).toBe("r2");
  });

  it("051 EARS-3 / EARS-7: a related record among the found ones keeps the search", () => {
    expect(show({ ...read("q=one"), record: "r1" }).view.q).toBe("one");
  });

  it("051 EARS-3 / EARS-7: the link of a related record opens what a click on it opens", () => {
    for (const from of ["", "page=2", "q=one&status=limit", "topic=broadcast"])
      for (const id of ["r2", "r3", "r40"])
        expect(show(relatedView(show(read(from)), id))).toEqual(
          show({ ...read(from), record: id }),
        );
  });

  it("051 EARS-3: the links of related records run no search of their own", () => {
    let searches = 0;
    const shown = showCapabilities(
      records,
      (query) => {
        searches++;
        return search(query);
      },
      read("q=one"),
    );
    for (const { id } of records) relatedView(shown, id);
    expect(searches).toBe(1);
  });

  it("051 EARS-7: a search for the same text keeps the page and the open record", () => {
    const view = read("q=эфир&page=2&record=r40");
    for (const text of ["эфир", "эфир ", " эфир"])
      expect(searchCapabilities(view, text)).toBe(view);
    const long = read(`q=${"эфир ".repeat(60)}`);
    expect(searchCapabilities(long, `${"эфир ".repeat(60)} `)).toBe(long);
  });

  it("051 EARS-7: a search for another text starts at page 1 with no record", () => {
    const view = read("q=эфир&status=limit&page=2&record=r40");
    expect(searchCapabilities(view, "запись ")).toEqual(
      read("q=запись&status=limit"),
    );
    expect(searchCapabilities(view, "")).toEqual(read("status=limit"));
  });
});

describe("051 EARS-2 / EARS-6 / EARS-8 what is shown", () => {
  it("051 EARS-2: without a search all records stand in their order, 25 to a page, none open", () => {
    const shown = show(read(""));
    expect(shown.total).toBe(60);
    expect(shown.rows.map(({ id }) => id)).toEqual(
      records.slice(0, 25).map(({ id }) => id),
    );
    expect(shown.openId).toBeNull();
  });

  it("051 EARS-6: the found records keep the order of the search and the first is open", () => {
    expect(ids(read("q=one"))).toEqual(["r40", "r3", "r1"]);
    expect(show(read("q=one")).openId).toBe("r40");
  });

  it("051 EARS-6: a filter narrows the found records without changing their order", () => {
    expect(ids(read("q=one&topic=sign-in"))).toEqual(["r3", "r1"]);
    expect(show(read("q=one&topic=sign-in")).openId).toBe("r3");
  });

  it("051 EARS-6: one filter is removable alone and all together", () => {
    const view = read("q=one&status=limit&topic=sign-in&page=2");
    expect(narrowCapabilities(view, { topic: "" })).toEqual(
      read("q=one&status=limit"),
    );
    expect(withoutFilters(view)).toEqual(read("q=one"));
  });

  it("051 EARS-5: one letter is not a search yet", () => {
    expect(show(read("q=o")).total).toBe(60);
    expect(show(read("q=o")).openId).toBeNull();
  });

  it("051 EARS-8: no answer and answers hidden by the filters are told apart", () => {
    expect(show(read("q=nothing")).nothing).toBe("no-answer");
    expect(show(read("q=nothing&status=works")).nothing).toBe("no-answer");
    const hidden = show(read("q=one&place=doctor"));
    expect(hidden.nothing).toBe("hidden-by-filters");
    expect(hidden.answersTotal).toBe(3);
    expect(show(read("place=doctor")).nothing).toBeNull();
  });
});
