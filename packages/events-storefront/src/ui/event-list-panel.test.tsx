// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { cleanup } from "@testing-library/react";
import type { RawQueryRecord } from "@ds/schemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type EventsFilterSet,
  filterOptionsOf,
  withKnownSpecialties,
  withOfferedValues,
} from "../model/facets";
import type { FeedFacetOptions } from "../model/feed";
import {
  canonicalHref,
  feedReadQuery,
  liveReadHref,
  monthReadQuery,
  pageQueryOf,
} from "../model/feed-url";
import { EventListPanel, EventListSheet } from "./event-list-panel";

/**
 * 050 EARS-23 — the events pages on the settings of the list module: the search
 * of the Academy, the facet set of each host, and the values of a link that the
 * list does not know (EARS-10).
 */
const nav = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

const option = (slug: string, title: string) => ({ slug, title, count: 1 });
const BLOCK: Record<EventsFilterSet, FeedFacetOptions> = {
  academy: {
    project: [option("golden", "Золотая школа")],
    expert: [option("petrova", "Петрова Анна")],
    topic: [option("metrics", "Метрики")],
  },
  doctor: { kind: [option("vebinar", "Вебинар")], city: [] },
};
const BOOK = [{ code: "cardio", name: "Кардиология" }];

const propsOf = (
  filterSet: EventsFilterSet,
  raw: RawQueryRecord,
  read: FeedFacetOptions = BLOCK[filterSet],
) => ({
  filterSet,
  listing: filterSet === "academy" ? "/webinars" : "/events",
  raw,
  options: filterOptionsOf(filterSet, read, BOOK),
  optionBlock: read,
  specialties: BOOK,
  matching: 5,
  noun: { one: "эфир", few: "эфира", many: "эфиров" },
});
const panel = (...args: Parameters<typeof propsOf>) =>
  render(<EventListPanel {...propsOf(...args)} />);
const search = () =>
  screen.getByRole("searchbox", { name: "Поиск по названию" });
const q = encodeURIComponent("школа");

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

describe("050 EARS-23: the panel of each host", () => {
  it.each([
    ["academy", "Например, программа", ["Проект", "Эксперт", "Тема"]],
    ["doctor", "Например, PRP", ["Специальность", "Формат", "Вид события"]],
  ] as const)(
    "050 EARS-23: %s — the search first, then its own facets in the canvas order",
    (host, placeholder, groups) => {
      panel(host, {});
      expect(search()).toHaveAttribute("placeholder", placeholder);
      expect(
        screen.getAllByRole("group").map((g) => g.getAttribute("aria-label")),
      ).toEqual(groups);
      const region = screen.getByRole("region", { name: "Фильтры" });
      expect(region.lastElementChild!.firstElementChild!).toContainElement(
        search(),
      );
    },
  );

  it("050 EARS-9, EARS-23: the Academy search keeps the view, the month, the tense and the facets, starts the length anew and replaces the history step", () => {
    panel("academy", {
      view: "month",
      month: "2026-11",
      tense: "past",
      project: "golden",
      from: "2026-09-01",
      day: "2026-09-02",
    });
    fireEvent.change(search(), { target: { value: "  школа " } });
    act(() => {
      fireEvent.keyDown(search(), { key: "Enter" });
    });
    expect(nav.replace).toHaveBeenCalledWith(
      `/webinars?view=month&month=2026-11&tense=past&q=${q}&project=golden`,
      { scroll: false },
    );
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("050 EARS-3: the search counts in «Применено: N» and «Фильтры (N)» of the Academy; spaces alone do not", async () => {
    const applied = { q: "школа", project: "golden" };
    const { unmount } = panel("academy", applied);
    expect(screen.getByText("Применено: 2")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Сбросить" })).toHaveAttribute(
      "href",
      "/webinars",
    );
    unmount();
    const sheet = render(<EventListSheet {...propsOf("academy", applied)} />);
    expect(screen.getByTestId("events-filter-open")).toHaveTextContent(
      "Фильтры (2)",
    );
    await userEvent.click(screen.getByTestId("events-filter-open"));
    expect(
      within(screen.getByTestId("events-filter-sheet")).getByRole("searchbox"),
    ).toHaveValue("школа");
    expect(screen.getByTestId("events-filter-show")).toHaveTextContent(
      "Показать 5 эфиров",
    );
    sheet.unmount();
    panel("academy", { q: "   " });
    expect(screen.queryByText(/Применено/)).toBeNull();
  });
});

describe("050 EARS-10: one wrong value costs the link nothing else", () => {
  it("050 EARS-10: an unknown project gives no chip and no count and leaves the address with the next change; the rest stays", async () => {
    panel("academy", { project: ["ghost", "golden"], q: "школа" });
    expect(screen.getByText("Применено: 2")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Убрать: / })).toHaveLength(
      1,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Убрать: Золотая школа" }),
    );
    expect(nav.push).toHaveBeenCalledWith(`/webinars?q=${q}`, {
      scroll: false,
    });
  });

  it("050 EARS-15: a failed read knows no option, so it drops no value", () => {
    panel("academy", { project: "golden", q: "школа" }, {});
    fireEvent.change(search(), { target: { value: "" } });
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(nav.replace).toHaveBeenCalledWith("/webinars?project=golden", {
      scroll: false,
    });
    const raw = { project: "golden" };
    expect(withOfferedValues(raw, {})).toEqual(raw);
  });

  it("050 EARS-10: a specialty the book does not name is dropped alone; a scope stays, and an unread book drops nothing", () => {
    expect(
      withKnownSpecialties({ specialty: ["ghost", "cardio"], q: "а" }, BOOK),
    ).toEqual({ specialty: ["cardio"], q: "а" });
    expect(withKnownSpecialties({ specialty: "all" }, BOOK)).toEqual({
      specialty: "all",
    });
    expect(withKnownSpecialties({ specialty: "ghost" }, [])).toEqual({
      specialty: "ghost",
    });
  });

  it("050 EARS-10: the page reads its link value by value", () => {
    expect(
      pageQueryOf({
        tense: "past",
        month: "2026-99",
        format: ["online", "teleport"],
        project: "Not A Slug",
        q: "  сон ",
        count: "many",
        notice: "x",
      }),
    ).toEqual({ tense: "past", format: "online", q: "сон", notice: "x" });
    expect(pageQueryOf({ q: "я".repeat(161), tense: "past" })).toEqual({
      tense: "past",
    });
  });
});

describe("050 EARS-23: the search in every read of the page", () => {
  it("050 EARS-23: the feed, the month, the counts and the live strip of the Academy take the search", () => {
    const raw = { q: "школа", kind: "vebinar", project: "golden" };
    expect(`${feedReadQuery(raw, "timeframe", "academy")}`).toBe(
      `q=${q}&project=golden&timeframe=upcoming`,
    );
    expect(`${monthReadQuery(raw, "academy", { month: "2026-11" })}`).toBe(
      `month=2026-11&q=${q}&project=golden`,
    );
    expect(liveReadHref("/live", raw, "academy")).toBe(
      `/live?q=${q}&project=golden`,
    );
  });

  it("050 EARS-11: the canonical address drops the search, the facets and the length, and keeps the view, the month and the tense", () => {
    expect(
      canonicalHref("/webinars", {
        view: "month",
        month: "2026-11",
        tense: "past",
        q: "школа",
        project: "golden",
        count: "30",
      }),
    ).toBe("/webinars?view=month&month=2026-11&tense=past");
  });
});
