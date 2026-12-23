import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  type RawQueryRecord,
  createPublicListContract,
  rawQueryFromEntries,
} from "@ds/schemas";
import { use, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { ListFacet, ListSettings } from "../model/settings";
import { PagedSection } from "./paged-section";
import { type ListAnswer, ListSkeleton, PublicList } from "./public-list";

const nav = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

interface Person {
  slug: string;
  name: string;
}
const people = (count: number): Person[] =>
  Array.from({ length: count }, (_, i) => ({
    slug: `p${i}`,
    name: `Врач ${i}`,
  }));

const contract = createPublicListContract({
  item: z.object({ slug: z.string(), name: z.string() }),
  facets: {
    project: z.string().regex(/^[a-z-]+$/),
    stage: z.enum(["running", "soon", "done"]),
    nmo: z.enum(["true"]),
    specialty: z.string().regex(/^[a-z-]+$/),
  },
  first: 2,
});

const pick = {
  placeholder: "Все проекты",
  addPlaceholder: "Добавить проект",
  searchPlaceholder: "Название проекта",
  searchLabel: "Найти проект",
  totalLabel: "Всего проектов",
  emptyLabel: "Такого проекта нет",
};
const PROJECT: ListFacet = {
  key: "project",
  kind: "pick",
  label: "Проект",
  ...pick,
};
const STAGE: ListFacet = {
  key: "stage",
  kind: "chips",
  label: "Стадия",
  values: [
    { value: "running", label: "Проект идёт" },
    { value: "soon", label: "Скоро" },
    { value: "done", label: "Завершён" },
  ],
};
const NMO: ListFacet = { key: "nmo", kind: "switch", label: "Только с НМО" };
const SPECIALTY: ListFacet = {
  key: "specialty",
  kind: "mode-or-list",
  label: "Специальность",
  modes: [
    { value: "mine", label: "Моя и смежные" },
    { value: "all", label: "Все специальности" },
  ],
  defaultMode: "mine",
  ...pick,
};

const settingsOf = (facets: readonly ListFacet[]): ListSettings<Person> => ({
  path: "/experts",
  search: { label: "Имя", placeholder: "Поиск по имени" },
  facets,
  step: 2,
  layout: {
    className: "grid",
    skeletons: 3,
    renderSkeleton: () => <div data-testid="shape" />,
  },
  itemKey: (person) => person.slug,
  renderItem: (person) => <a href={`/experts/${person.slug}`}>{person.name}</a>,
  copy: {
    noun: { one: "эксперт", few: "эксперта", many: "экспертов" },
    noMatch: ({ q, picked }) => ({
      title: picked ? "Никого не нашли" : `Эксперта «${q}» в каталоге нет`,
      description: picked ? "Уберите часть фильтров." : "Проверьте написание.",
    }),
    failed: { title: "Не удалось загрузить экспертов" },
    loading: "Загружаем экспертов",
  },
});

const option = (value: string, label = value, count = 1) => ({
  value,
  label,
  count,
});
const OPTIONS = {
  project: [option("orto", "Ортобиология"), option("revma", "Ревматология", 0)],
  stage: [option("done"), option("running")],
  nmo: [option("true", "НМО")],
  specialty: [option("cardio", "Кардиология")],
};

let url = "";
let answer: (raw: RawQueryRecord) => Partial<ListAnswer<Person>> | null;

/** The page: the URL is its only input, as on the server. */
function Page({ facets }: { facets: readonly ListFacet[] }) {
  const [address, setAddress] = useState(url);
  const go = (href: string) => {
    url = href;
    setAddress(href);
  };
  nav.push.mockImplementation(go);
  nav.replace.mockImplementation(go);
  const raw = rawQueryFromEntries(
    new URL(address, "https://x.test").searchParams,
  );
  const state = contract.url.read(raw);
  const given = answer(raw);
  const total = given?.total ?? 5;
  return (
    <PublicList
      settings={settingsOf(facets)}
      raw={raw}
      state={state}
      read={
        given === null
          ? { ok: false }
          : {
              ok: true,
              value: {
                data: people(Math.min(total, state.count)),
                total,
                listTotal: 5,
                facets: OPTIONS,
                ...given,
              },
            }
      }
      first={contract.first}
      empty={<p>Каталог собирается</p>}
    />
  );
}

const open = (
  at: string,
  facets: readonly ListFacet[] = [PROJECT],
  give: typeof answer = () => ({}),
) => {
  url = at;
  answer = give;
  return render(<Page facets={facets} />);
};

/** A page whose changed readings do not arrive until `arrive` is called. */
const openSlow = (at: string, facets: readonly ListFacet[] = [STAGE]) => {
  let arrive = () => {};
  const reading = new Promise<void>((resolve) => (arrive = resolve));
  const start = rawQueryFromEntries(new URL(at, "https://x.test").searchParams);
  open(at, facets, (raw) => {
    if (JSON.stringify(raw) !== JSON.stringify(start)) use(reading);
    return {};
  });
  return () => act(async () => arrive());
};
/** An action during a read: React draws what was asked for once the event is over. */
const during = (action: () => void) => act(async () => action());
const press = (name: string) =>
  during(() => fireEvent.click(screen.getByRole("button", { name })));
const pressReset = () =>
  during(() =>
    fireEvent.click(screen.getByRole("link", { name: "Сбросить всё" })),
  );
const showMore = () =>
  during(() => fireEvent.click(screen.getByTestId("list-show-more")));
const enterText = (value: string) =>
  during(() => {
    const field = screen.getByLabelText("Имя");
    fireEvent.change(field, { target: { value } });
    fireEvent.keyDown(field, { key: "Enter" });
  });
const count = () => screen.getByTestId("list-count").textContent;

/** The drawn caption of a field; its combobox carries the same text unseen. */
const caption = (label: string) =>
  screen.getByText(label, { ignore: ".sr-only" });

beforeEach(() => vi.clearAllMocks());

describe("050 the bar", () => {
  it("050 EARS-1: the search and the facets stand under their own visible labels, above the records", () => {
    open("/experts");
    expect(screen.getByLabelText("Имя")).toHaveAttribute("type", "search");
    expect(caption("Проект")).toBeVisible();
    const bar = screen.getByTestId("list-bar");
    expect(
      bar.compareDocumentPosition(screen.getByTestId("list-region")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("050 EARS-2: a pick field adds values to those already picked", async () => {
    open("/experts?project=orto");
    await userEvent.click(screen.getByRole("combobox", { name: "Проект" }));
    expect(screen.getByText("Всего проектов: 1")).toBeVisible();
    await userEvent.click(screen.getByRole("option", { name: "Ревматология" }));
    expect(url).toBe("/experts?project=orto&project=revma");
  });

  it("050 EARS-2: several chips of a closed set may be on", () => {
    open("/experts", [STAGE]);
    fireEvent.click(screen.getByRole("button", { name: "Проект идёт" }));
    fireEvent.click(screen.getByRole("button", { name: "Завершён" }));
    expect(url).toBe("/experts?stage=running&stage=done");
    fireEvent.click(screen.getByRole("button", { name: "Проект идёт" }));
    expect(url).toBe("/experts?stage=done");
  });

  it("050 EARS-2: a switch writes its one value and takes it back", () => {
    open("/experts", [NMO]);
    fireEvent.click(screen.getByRole("switch", { name: "Только с НМО" }));
    expect(url).toBe("/experts?nmo=true");
    fireEvent.click(screen.getByRole("switch", { name: "Только с НМО" }));
    expect(url).toBe("/experts");
  });

  it("050 EARS-2: a mode with a list takes a scope or values; the default scope is not written", async () => {
    open("/experts", [SPECIALTY]);
    const mode = (name: string) => screen.getByRole("button", { name });
    expect(mode("Моя и смежные")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(mode("Все специальности"));
    expect(url).toBe("/experts?specialty=all");
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.click(screen.getByRole("option", { name: "Кардиология" }));
    expect(url).toBe("/experts?specialty=cardio");
    expect(mode("Все специальности")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(mode("Моя и смежные"));
    expect(url).toBe("/experts");
  });

  it("050 EARS-3: the typed text and each picked value are chips; one is removed alone, the reset returns the whole list", () => {
    open("/experts?project=orto&project=revma&q=петрова&count=4");
    fireEvent.click(
      screen.getByRole("button", { name: "Убрать фильтр: Ортобиология" }),
    );
    expect(decodeURI(url)).toBe("/experts?project=revma&q=петрова");
    expect(screen.getByText("Имя: петрова")).toBeVisible();
    fireEvent.click(screen.getByRole("link", { name: "Сбросить всё" }));
    expect(url).toBe("/experts");
    expect(screen.getByLabelText("Имя")).toHaveValue("");
    expect(screen.queryByText("Сбросить всё")).toBeNull();
  });

  it("050 EARS-4: a facet with no option is not drawn and returns with its first option", () => {
    const view = open("/experts", [PROJECT], () => ({
      facets: { ...OPTIONS, project: [] },
    }));
    expect(screen.queryAllByText("Проект")).toEqual([]);
    view.unmount();
    open("/experts");
    expect(caption("Проект")).toBeVisible();
  });

  it("050 EARS-4: a closed set keeps its declared order and draws only values some record has; a pick without a match stays removable", () => {
    open("/experts?project=revma", [STAGE, PROJECT]);
    const stage = screen.getByRole("group", { name: "Стадия" });
    expect(
      within(stage)
        .getAllByRole("button")
        .map((chip) => chip.textContent),
    ).toEqual(["Проект идёт", "Завершён"]);
    expect(
      screen.getByRole("button", { name: "Убрать фильтр: Ревматология" }),
    ).toBeVisible();
  });
});

describe("050 the count line", () => {
  it("050 EARS-7: it states the total, and how many are shown while only a part is", () => {
    const view = open("/experts");
    expect(count()).toBe("Всего: 5 экспертов · показаны первые 2");
    view.unmount();
    open("/experts?q=а", [PROJECT], () => ({ total: 2 }));
    expect(count()).toBe("Найдено: 2 эксперта");
  });
});

describe("050 the state in the link", () => {
  it("050 EARS-8: a change drops the length and keeps the page's other parameters", () => {
    open("/experts?count=4&tab=past", [STAGE]);
    fireEvent.click(screen.getByRole("button", { name: "Завершён" }));
    expect(url).toBe("/experts?stage=done&tab=past");
  });

  it("050 EARS-9: a facet, the reset and «Показать ещё» add a history step; the text replaces it 400 ms after the last character", () => {
    vi.useFakeTimers();
    try {
      open("/experts", [STAGE]);
      const field = screen.getByLabelText("Имя");
      fireEvent.change(field, { target: { value: "пет" } });
      act(() => void vi.advanceTimersByTime(399));
      fireEvent.change(field, { target: { value: " петрова " } });
      act(() => void vi.advanceTimersByTime(399));
      expect(nav.replace).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(1));
      expect(decodeURI(url)).toBe("/experts?q=петрова");
      expect(nav.replace).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: "Завершён" }));
      fireEvent.click(screen.getByTestId("list-show-more"));
      fireEvent.click(screen.getByRole("link", { name: "Сбросить всё" }));
      expect(nav.push).toHaveBeenCalledTimes(3);
      expect(nav.push).toHaveBeenLastCalledWith("/experts", { scroll: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it("050 EARS-9: Enter applies the text at once", async () => {
    open("/experts");
    await userEvent.type(screen.getByLabelText("Имя"), "анна{Enter}");
    expect(decodeURI(url)).toBe("/experts?q=анна");
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });

  it("050 EARS-10: an unknown value gives no chip and no count, and leaves the address with the next change", () => {
    open("/experts?project=gone&project=orto", [PROJECT, STAGE]);
    expect(screen.queryByText(/gone/)).toBeNull();
    expect(screen.getByTestId("list-filter-open")).toHaveTextContent(
      "Фильтры (1)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Завершён" }));
    expect(url).toBe("/experts?project=orto&stage=done");
  });
});

describe("050 the length and the states", () => {
  it("050 EARS-12: «Показать ещё» adds one step and is gone with the last record", () => {
    open("/experts?count=4");
    const more = screen.getByTestId("list-show-more");
    expect(more).toHaveAttribute("href", "/experts?count=6");
    fireEvent.click(more);
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.queryByTestId("list-show-more")).toBeNull();
  });

  it("050 EARS-12: at 1000 shown it is not drawn", () => {
    open("/experts?count=1000", [PROJECT], () => ({ total: 1200, data: [] }));
    expect(screen.queryByTestId("list-show-more")).toBeNull();
  });

  it("050 EARS-13: a list with no record shows the page's empty state alone, whatever the URL carries", () => {
    open("/experts?q=а&project=orto", [PROJECT], () => ({
      total: 0,
      listTotal: 0,
    }));
    expect(screen.getByText("Каталог собирается")).toBeVisible();
    expect(screen.queryByTestId("list-bar")).toBeNull();
  });

  it("050 EARS-14: no match keeps the bar, names the search and returns the whole list", () => {
    open("/experts?q=Иваноо", [PROJECT], (raw) => ({ total: raw.q ? 0 : 5 }));
    expect(screen.getByText("Эксперта «Иваноо» в каталоге нет")).toBeVisible();
    expect(screen.getByLabelText("Имя")).toHaveValue("Иваноо");
    expect(screen.queryByTestId("list-region")).toBeNull();
    fireEvent.click(screen.getAllByRole("link", { name: "Сбросить всё" })[1]!);
    expect(url).toBe("/experts");
    expect(screen.getByTestId("list-region")).toBeVisible();
  });

  it("050 EARS-14: with a picked facet the message says that the filters take part", () => {
    open("/experts?q=а&project=orto", [PROJECT], () => ({ total: 0 }));
    expect(screen.getByText("Уберите часть фильтров.")).toBeVisible();
  });

  it("050 EARS-15: a failed read shows only its message and «Повторить», and leaves the URL alone", () => {
    const at = "/experts?project=orto&q=a";
    open(at, [PROJECT], () => null);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не удалось загрузить экспертов",
    );
    expect(screen.queryByTestId("list-bar")).toBeNull();
    expect(screen.queryByText(/в каталоге нет/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(url).toBe(at);
  });

  it.each([
    [
      "the bar of the list it brought",
      {},
      () => screen.getByTestId("list-bar"),
    ],
    [
      "the place of a list that has no record",
      { listTotal: 0, total: 0 },
      () => screen.getByText("Каталог собирается").parentElement,
    ],
  ])(
    "050 EARS-15, EARS-18: «Повторить» hands focus to %s",
    async (_, brought, place) => {
      const page = open("/experts", [PROJECT], () => null);
      const retry = screen.getByRole("button", { name: "Повторить" });
      await userEvent.click(retry);
      page.rerender(<Page facets={[PROJECT]} />);
      expect(retry).toHaveFocus();
      await userEvent.click(retry);
      answer = () => brought;
      page.rerender(<Page facets={[PROJECT]} />);
      expect(retry).not.toBeInTheDocument();
      expect(place()).toHaveFocus();
    },
  );

  it("050 EARS-16: while a change is read the records stay, marked busy, and the next change builds on it", async () => {
    let arrive = () => {};
    const reading = new Promise<void>((resolve) => (arrive = resolve));
    let held: Promise<void> | null = null;
    open("/experts", [STAGE], (raw) => {
      if (raw.stage !== undefined && held !== null) use(held);
      return {};
    });
    held = reading;
    fireEvent.click(screen.getByRole("button", { name: "Завершён" }));
    expect(screen.getByTestId("list-region")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Проект идёт" }));
    expect(url).toBe("/experts?stage=done&stage=running");
    await act(async () => arrive());
    expect(screen.getByTestId("list-region")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    expect(screen.getByRole("button", { name: "Проект идёт" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("050 EARS-16: «Показать ещё» pressed while a facet is read keeps the facet and adds a step to its first length", async () => {
    const arrive = openSlow("/experts?count=4");
    await press("Завершён");
    expect(screen.getByTestId("list-show-more")).toHaveAttribute(
      "href",
      "/experts?stage=done&count=4",
    );
    await showMore();
    expect(url).toBe("/experts?stage=done&count=4");
    await arrive();
    expect(screen.getByRole("button", { name: "Завершён" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });

  it("050 EARS-16: «Показать ещё» pressed while a removed chip or a reset is read does not bring the filter back", async () => {
    openSlow("/experts?project=orto&project=revma", [PROJECT]);
    await press("Убрать фильтр: Ортобиология");
    await showMore();
    expect(url).toBe("/experts?project=revma&count=4");
    await pressReset();
    await showMore();
    expect(url).toBe("/experts?count=4");
  });

  it("050 EARS-16: a second «Показать ещё» adds its step to the one being read, and stops at the last record", async () => {
    openSlow("/experts");
    await showMore();
    expect(url).toBe("/experts?count=4");
    await showMore();
    expect(url).toBe("/experts?count=6");
    await showMore();
    expect(url).toBe("/experts?count=6");
    expect(nav.push).toHaveBeenCalledTimes(2);
  });

  it("050 EARS-16: the same text entered again while «Показать ещё» is read changes nothing", async () => {
    openSlow("/experts?q=а");
    await showMore();
    await enterText("а");
    expect(decodeURI(url)).toBe("/experts?q=а&count=4");
  });

  it.each([
    [
      "a facet",
      "/experts",
      () => press("Завершён"),
      "/experts?stage=done&q=пет",
    ],
    ["«Показать ещё»", "/experts", showMore, "/experts?q=пет"],
    ["a reset", "/experts?stage=done", pressReset, "/experts?q=пет"],
  ])(
    "050 EARS-9: a text applied while %s is read keeps its history step; the next text replaces it",
    async (_, at, change, then) => {
      const arrive = openSlow(at);
      await change();
      await enterText("пет");
      expect(decodeURI(url)).toBe(then);
      await enterText("петр");
      expect(nav.push).toHaveBeenCalledTimes(3);
      expect(nav.replace).not.toHaveBeenCalled();
      await arrive();
      await enterText("петров");
      expect(nav.push).toHaveBeenCalledTimes(3);
      expect(nav.replace).toHaveBeenCalledTimes(1);
    },
  );

  it("050 EARS-16: the first load draws the page's card shapes", () => {
    render(<ListSkeleton {...settingsOf([])} />);
    expect(screen.getByLabelText("Загружаем экспертов")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(screen.getAllByTestId("shape")).toHaveLength(3);
  });

  it("050 EARS-17: two facets stand behind «Фильтры (N)» with a reset and the live total; one facet stays in the page", async () => {
    const view = open("/experts?project=orto", [PROJECT, STAGE]);
    await userEvent.click(screen.getByTestId("list-filter-open"));
    const sheet = screen.getByTestId("list-filter-sheet");
    expect(within(sheet).getByTestId("list-filter-show")).toHaveTextContent(
      "Показать 5",
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "Завершён" }));
    expect(url).toBe("/experts?project=orto&stage=done");
    fireEvent.click(within(sheet).getByRole("link", { name: "Сбросить" }));
    expect(url).toBe("/experts");
    view.unmount();
    open("/experts", [PROJECT]);
    expect(screen.queryByTestId("list-filter-open")).toBeNull();
  });
});

describe("050 EARS-18: keyboard and screen reader", () => {
  it("050 EARS-18: a removed chip passes focus to the next chip, and the last one to its field", async () => {
    open("/experts?project=orto&project=revma");
    await userEvent.click(
      screen.getByRole("button", { name: "Убрать фильтр: Ортобиология" }),
    );
    const last = screen.getByRole("button", {
      name: "Убрать фильтр: Ревматология",
    });
    expect(last).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("combobox", { name: "Проект" })).toHaveFocus();
  });

  it("050 EARS-18: the removed search chip returns focus to the search field", async () => {
    open("/experts?q=анна");
    await userEvent.click(screen.getByText("Имя: анна"));
    expect(screen.getByLabelText("Имя")).toHaveFocus();
  });

  it("050 EARS-18: «Показать ещё» keeps focus, and hands it to the first added record when it disappears", async () => {
    open("/experts");
    await userEvent.click(screen.getByTestId("list-show-more"));
    expect(screen.getByTestId("list-show-more")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByTestId("list-show-more")).toBeNull();
    expect(screen.getByRole("link", { name: "Врач 4" })).toHaveFocus();
  });

  it("050 EARS-18: «Показать ещё» pressed while a facet is read hands focus to the bar when the new list has no place for it", async () => {
    for (const total of [2, 0]) {
      let arrive = () => {};
      const reading = new Promise<void>((resolve) => (arrive = resolve));
      const page = open("/experts", [STAGE], (raw) => {
        if (raw.stage === undefined) return {};
        use(reading);
        return { total };
      });
      await press("Завершён");
      screen.getByTestId("list-show-more").focus();
      await showMore();
      expect(screen.getByTestId("list-show-more")).toHaveFocus();
      await act(async () => arrive());
      expect(screen.queryByTestId("list-show-more")).toBeNull();
      expect(screen.getByTestId("list-bar")).toHaveFocus();
      page.unmount();
    }
  });

  // Safari gives a pressed link or button no focus: its nearest focusable
  // ancestor takes it, or nothing does.
  const pressInSafari = (control: HTMLElement) => {
    (document.activeElement as HTMLElement | null)?.blur();
    control.parentElement?.closest<HTMLElement>("[tabindex]")?.focus();
    fireEvent.click(control);
  };

  it("050 EARS-18: in a browser that does not focus what the mouse presses, focus still reaches the first added record and the bar", () => {
    open("/experts");
    pressInSafari(screen.getByTestId("list-show-more"));
    pressInSafari(screen.getByTestId("list-show-more"));
    expect(screen.queryByTestId("list-show-more")).toBeNull();
    expect(screen.getByRole("link", { name: "Врач 4" })).toHaveFocus();
  });

  it("050 EARS-15, EARS-18: there «Повторить» hands focus to the bar too, and the place of an empty list is focusable only while it has focus", () => {
    const page = open("/experts", [PROJECT], () => null);
    pressInSafari(screen.getByRole("button", { name: "Повторить" }));
    answer = () => ({});
    page.rerender(<Page facets={[PROJECT]} />);
    expect(screen.getByTestId("list-bar")).toHaveFocus();
    page.unmount();

    const empty = open("/experts", [PROJECT], () => null);
    pressInSafari(screen.getByRole("button", { name: "Повторить" }));
    answer = () => ({ listTotal: 0, total: 0 });
    empty.rerender(<Page facets={[PROJECT]} />);
    const place = screen.getByText("Каталог собирается").parentElement!;
    expect(place).toHaveFocus();
    act(() => place.blur());
    expect(place).not.toHaveAttribute("tabindex");
  });

  it("050 EARS-18: the count and the no-match text change inside live regions that were there before", () => {
    open("/experts", [STAGE], (raw) => ({ total: raw.stage ? 0 : 5 }));
    const regions = screen.getAllByRole("status");
    fireEvent.click(screen.getByRole("button", { name: "Завершён" }));
    expect(screen.getAllByRole("status")).toEqual(regions);
    expect(regions[1]).toHaveTextContent("Никого не нашли");
  });

  it("050 EARS-18: after the reset focus stays in the bar", async () => {
    open("/experts?project=orto");
    await userEvent.click(screen.getByRole("link", { name: "Сбросить всё" }));
    expect(screen.getByTestId("list-bar")).toHaveFocus();
  });
});

describe("050 EARS-21: paging alone", () => {
  it("050 EARS-21: a section pages its records with the URL state and no bar", () => {
    render(
      <PagedSection
        path="/experts/anna"
        raw={{ tab: "past", count: "5" }}
        count={5}
        step={10}
        total={12}
        className="grid"
        items={people(5).map((p) => ({ key: p.slug, card: p.name }))}
        note="Показаны 5 из 12"
      />,
    );
    expect(screen.queryByTestId("list-bar")).toBeNull();
    expect(screen.getByText("Показаны 5 из 12")).toBeVisible();
    fireEvent.click(screen.getByTestId("list-show-more"));
    expect(nav.push).toHaveBeenCalledWith("/experts/anna?count=15&tab=past", {
      scroll: false,
    });
  });

  it("050 EARS-21: a section with its own key leaves the lengths of the others as they are", () => {
    render(
      <PagedSection
        path="/partners/ortella"
        raw={{ projects: "18", experts: "20", tab: "past" }}
        name="projects"
        count={18}
        step={12}
        total={40}
        className="grid"
        items={[]}
      />,
    );
    fireEvent.click(screen.getByTestId("list-show-more"));
    expect(nav.push).toHaveBeenCalledWith(
      "/partners/ortella?projects=30&experts=20&tab=past",
      { scroll: false },
    );
  });

  it("050 EARS-16: a second press in a section adds its step to the one being read", async () => {
    const reading = new Promise<void>(() => {});
    function Section() {
      const [count, setCount] = useState(5);
      nav.push.mockImplementation((href: string) =>
        setCount(
          Number(new URL(href, "https://x.test").searchParams.get("count")),
        ),
      );
      if (count !== 5) use(reading);
      return (
        <PagedSection
          path="/experts/anna"
          raw={{}}
          count={count}
          step={10}
          total={40}
          className="grid"
          items={[]}
        />
      );
    }
    render(<Section />);
    await showMore();
    await showMore();
    expect(nav.push).toHaveBeenLastCalledWith("/experts/anna?count=25", {
      scroll: false,
    });
  });
});
