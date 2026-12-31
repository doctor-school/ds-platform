import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { use, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AppliedList } from "../model/facets";
import type { ListFacet, SideListSettings } from "../model/settings";
import { HorizonMore } from "./horizon-more";
import { ListPanel, ListPanelSheet, type ListPanelProps } from "./list-panel";
import { ListNavigationScope, useListNavigation } from "./navigation";

const nav = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

const pick = (key: string, label: string): ListFacet => ({
  key,
  kind: "pick",
  label,
  placeholder: `Все: ${label}`,
  addPlaceholder: `Добавить: ${label}`,
  searchPlaceholder: "",
  searchLabel: "Найти",
  emptyLabel: "Ничего не найдено",
});
const PROJECT = pick("project", "Проект");
const KIND: ListFacet = {
  key: "kind",
  kind: "chips",
  label: "Вид",
  values: [
    { value: "lecture", label: "Лекция" },
    { value: "club", label: "Клуб" },
  ],
};
const SPECIALTY: ListFacet = {
  ...pick("specialty", "Специальность"),
  kind: "mode-or-list",
  modes: [
    { value: "mine", label: "Моя" },
    { value: "all", label: "Все" },
  ],
  defaultMode: "mine",
} as ListFacet;

const settingsOf = (facets: readonly ListFacet[]): SideListSettings => ({
  layout: "side",
  extent: "horizon",
  search: { label: "Поиск по названию", placeholder: "Например, программа" },
  facets,
  copy: {
    title: "Фильтры",
    sheetDescription: "Фильтры ленты",
    found: (total) => `Найдено: ${total}`,
    show: (total) => `Показать ${total}`,
  },
});
const OPTIONS = {
  project: [
    { value: "orto", label: "Ортобиология" },
    { value: "revma", label: "Ревматология" },
  ],
};

const read = (address: string): AppliedList => {
  const params = new URL(address, "https://x.test").searchParams;
  return {
    q: params.get("q") ?? "",
    facets: Object.fromEntries(
      ["project", "kind", "specialty"].map((key) => [key, params.getAll(key)]),
    ),
  };
};
/** The page's own address of a state: it keeps the tense and drops the horizon. */
const hrefOf = (next: AppliedList) => {
  const params = new URLSearchParams({ tense: "past" });
  for (const [key, values] of Object.entries(next.facets))
    for (const value of values) params.append(key, value);
  if (next.q) params.set("q", next.q);
  return `/events?${params}`;
};

let url = "";
let slow: Promise<void> | null = null;

function Page({
  facets,
  sheet = false,
  more,
}: {
  facets: readonly ListFacet[];
  sheet?: boolean;
  more?: { href: string; label: string } | null;
}) {
  const [address, setAddress] = useState(url);
  const go = (href: string) => {
    url = href;
    setAddress(href);
  };
  nav.push.mockImplementation(go);
  nav.replace.mockImplementation(go);
  return (
    <ListNavigationScope>
      <Reading address={address} />
      <Panel address={address} facets={facets} sheet={sheet} />
      {more === undefined ? null : (
        <HorizonMore
          more={address === start ? more : null}
          shown={2}
          testId="more"
          recordAt={(index) =>
            document.querySelectorAll<HTMLElement>("[data-record]")[index]
          }
        />
      )}
    </ListNavigationScope>
  );
}
/** What the server draws from the address; a slow one keeps the old screen. */
function Reading({ address }: { address: string }) {
  const { pending } = useListNavigation();
  if (slow && address !== start) use(slow);
  return (
    <div aria-busy={pending} data-testid="records">
      <a data-record="" href="/1">
        1
      </a>
      <a data-record="" href="/2">
        2
      </a>
      <a data-record="" href="/3">
        3
      </a>
    </div>
  );
}
let start = "";
function Panel({
  address,
  facets,
  sheet,
}: {
  address: string;
  facets: readonly ListFacet[];
  sheet: boolean;
}) {
  const props: ListPanelProps = {
    settings: settingsOf(facets),
    options: OPTIONS,
    applied: read(address),
    hrefOf,
    total: 7,
  };
  return sheet ? (
    <ListPanelSheet {...props} testIdPrefix="filter" />
  ) : (
    <ListPanel {...props} />
  );
}

const open = (
  at: string,
  facets: readonly ListFacet[] = [PROJECT],
  props: {
    sheet?: boolean;
    more?: { href: string; label: string } | null;
  } = {},
) => {
  url = start = at;
  slow = null;
  return render(<Page facets={facets} {...props} />);
};
const search = () =>
  screen.getByRole("searchbox", { name: "Поиск по названию" });

beforeEach(() => vi.clearAllMocks());

describe("050 the side panel", () => {
  it("050 EARS-1, EARS-23: the search stands under the header and above the facets, each under its visible label", () => {
    open("/events", [PROJECT, KIND]);
    const panel = screen.getByRole("region", { name: "Фильтры" });
    const fields = [...panel.lastElementChild!.children];
    expect(fields[0]).toContainElement(search());
    expect(fields[1]).toBe(screen.getByRole("group", { name: "Проект" }));
    expect(fields[2]).toBe(screen.getByRole("group", { name: "Вид" }));
    expect(search()).toHaveAttribute("placeholder", "Например, программа");
    expect(search()).toHaveAttribute("maxlength", "160");
  });

  it("050 EARS-3: the header counts the search and every picked value, the chips stand under their field, and nothing is stated while nothing is applied", async () => {
    open("/events?project=orto&project=revma&kind=club&q=тест", [
      PROJECT,
      KIND,
    ]);
    expect(screen.getByText("Применено: 4")).toBeInTheDocument();
    const group = within(screen.getByRole("group", { name: "Проект" }));
    await userEvent.click(
      group.getByRole("button", { name: "Убрать: Ортобиология" }),
    );
    expect(url).toBe(hrefOf(read("/events?project=revma&kind=club&q=тест")));
    await userEvent.click(screen.getByRole("link", { name: "Сбросить" }));
    expect(url).toBe("/events?tense=past");
    expect(screen.queryByText(/Применено/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Сбросить" })).toBeNull();
    expect(search()).toHaveValue("");
    // The reset left the screen; the focus stays in the panel.
    expect(screen.getByRole("region", { name: "Фильтры" })).toHaveFocus();
  });

  it("050 EARS-4: a closed set and a mode with a list are drawn without options of the read, a field without options is not", () => {
    open("/events", [pick("city", "Город"), KIND, SPECIALTY]);
    expect(screen.queryByRole("group", { name: "Город" })).toBeNull();
    expect(screen.getByRole("group", { name: "Вид" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Моя" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("050 EARS-2, EARS-3: a scope other than the default counts once and the default is not written", async () => {
    open("/events", [SPECIALTY]);
    await userEvent.click(screen.getByRole("button", { name: "Все" }));
    expect(url).toBe("/events?tense=past&specialty=all");
    expect(screen.getByText("Применено: 1")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Моя" }));
    expect(url).toBe("/events?tense=past");
  });

  it("050 EARS-9: the text replaces the history step 400 ms after the last character, Enter applies it at once, a facet pushes", () => {
    vi.useFakeTimers();
    try {
      open("/events", [KIND]);
      fireEvent.change(search(), { target: { value: "про" } });
      act(() => vi.advanceTimersByTime(399));
      expect(nav.replace).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(1));
      expect(nav.replace).toHaveBeenCalledWith(
        `/events?${new URLSearchParams({ tense: "past", q: "про" })}`,
        { scroll: false },
      );
      fireEvent.change(search(), { target: { value: " прод " } });
      fireEvent.keyDown(search(), { key: "Enter" });
      expect(nav.replace).toHaveBeenCalledTimes(2);
      expect(nav.push).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Клуб" }));
      expect(nav.push).toHaveBeenCalledTimes(1);
      expect(url).toContain(`q=${encodeURIComponent("прод")}`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("050 EARS-9: a reset inside the typing pause drops the typed text for good", () => {
    vi.useFakeTimers();
    try {
      open("/events?kind=club", [KIND]);
      fireEvent.change(search(), { target: { value: "про" } });
      act(() => vi.advanceTimersByTime(200));
      fireEvent.click(screen.getByRole("link", { name: "Сбросить" }));
      act(() => vi.advanceTimersByTime(1000));
      expect(url).toBe("/events?tense=past");
      expect(nav.replace).not.toHaveBeenCalled();
      expect(search()).toHaveValue("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("050 EARS-5: spaces alone are no search and are not counted", () => {
    open("/events");
    fireEvent.change(search(), { target: { value: "   " } });
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(nav.replace).not.toHaveBeenCalled();
    expect(screen.queryByText(/Применено/)).toBeNull();
  });

  it("050 EARS-16: while a change is read the records stay and are marked busy, and the next change builds on it", async () => {
    let arrive = () => {};
    open("/events", [KIND]);
    slow = new Promise<void>((resolve) => (arrive = resolve));
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Клуб" })),
    );
    expect(screen.getByTestId("records")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Применено: 1")).toBeInTheDocument();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Лекция" })),
    );
    expect(nav.push).toHaveBeenLastCalledWith(
      "/events?tense=past&kind=club&kind=lecture",
      { scroll: false },
    );
    slow = null;
    await act(async () => arrive());
    expect(screen.getByTestId("records")).toHaveAttribute("aria-busy", "false");
  });

  it("050 EARS-17: the sheet holds the search and the facets, its button counts both, and «Показать N» states the live total", async () => {
    open("/events?kind=club&q=тест", [KIND], { sheet: true });
    const button = screen.getByTestId("filter-open");
    expect(button).toHaveTextContent("Фильтры (2)");
    await userEvent.click(button);
    const sheet = within(screen.getByTestId("filter-sheet"));
    expect(
      sheet.getByRole("searchbox", { name: "Поиск по названию" }),
    ).toHaveValue("тест");
    expect(sheet.getByRole("group", { name: "Вид" })).toBeInTheDocument();
    expect(screen.getByTestId("filter-show")).toHaveTextContent("Показать 7");
    await userEvent.click(sheet.getByRole("link", { name: "Сбросить" }));
    expect(url).toBe("/events?tense=past");
    expect(
      sheet.getByRole("searchbox", { name: "Поиск по названию" }),
    ).toHaveValue("");
  });

  it("050 EARS-18: the number found is announced once something is applied", async () => {
    open("/events", [KIND]);
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    await userEvent.click(screen.getByRole("button", { name: "Клуб" }));
    expect(status).toHaveTextContent("Найдено: 7");
  });
});

describe("050 the horizon length", () => {
  const more = { href: "/events?count=20", label: "Показать ещё 10" };

  it("050 EARS-12, EARS-23: «Показать ещё» is a link to the wider extent and pushes it without scrolling; past the last event it is not drawn", async () => {
    open("/events", [], { more });
    const link = screen.getByRole("link", { name: more.label });
    expect(link).toHaveAttribute("href", more.href);
    await userEvent.click(link);
    expect(nav.push).toHaveBeenCalledWith(more.href, { scroll: false });
    expect(screen.queryByTestId("more")).toBeNull();
    // The step brought the third record; the focus is on it (EARS-18).
    expect(screen.getByRole("link", { name: "3" })).toHaveFocus();
  });

  it("050 EARS-16: a press while another reading is on its way does not take the visitor back", async () => {
    open("/events", [KIND], { more });
    slow = new Promise<void>(() => {});
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Клуб" })),
    );
    await act(async () => fireEvent.click(screen.getByTestId("more")));
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(nav.push).toHaveBeenCalledWith("/events?tense=past&kind=club", {
      scroll: false,
    });
  });
});
