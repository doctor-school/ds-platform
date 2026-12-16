"use client";

import { useRef } from "react";
import {
  AppliedChip,
  ChipFacet,
  ComboFacet,
  ModeOrListFacet,
  SearchFacet,
  SwitchFacet,
  useChipFocusReturn,
} from "@ds/design-system/facet-fields";
import { linkVariants } from "@ds/design-system/link";
import { PUBLIC_LIST_QUERY_MAX } from "@ds/schemas";

import { type DrawnFacet, countPicked, isNarrowed } from "../model/facets";
import type { ListChoice } from "../model/settings";
import { FilterSheet, openFiltersLabel } from "./filter-sheet";
import { useListScope } from "./list-scope";
import { ListLink } from "./navigation";

const SEARCH_CHIP = "q";
const REMOVE = "Убрать фильтр";
/** A field of the bar: 440 px at most, as the canvas draws it, and wrapping. */
const FIELD = "min-w-0 sm:min-w-64 sm:max-w-search sm:flex-1";

const asOptions = (choices: readonly ListChoice[]) =>
  choices.map(({ value, label }) => ({ id: value, label }));

const isMode = (facet: DrawnFacet, value: string) =>
  facet.kind === "mode-or-list" &&
  facet.modes.some((mode) => mode.value === value);

/** One facet as its kind draws it (050 EARS-2). */
function FacetField({
  facet,
  showPicked,
}: {
  facet: DrawnFacet;
  /** The chips under the field: in the sheet, whose page row is out of sight. */
  showPicked: boolean;
}) {
  const { applied, setFacet } = useListScope();
  const values = applied.facets[facet.key] ?? [];
  const set = (next: readonly string[]) => setFacet(facet.key, next);
  const options = asOptions(facet.options);

  if (facet.kind === "chips") {
    return (
      <ChipFacet
        label={facet.label}
        options={options}
        values={values}
        onToggle={(id) =>
          set(
            values.includes(id)
              ? values.filter((value) => value !== id)
              : [...values, id],
          )
        }
      />
    );
  }
  if (facet.kind === "switch") {
    const on = facet.options[0]!.value;
    return (
      <SwitchFacet
        label={facet.label}
        checked={values.includes(on)}
        onChange={(checked) => set(checked ? [on] : [])}
      />
    );
  }

  const picked = values.filter((value) => !isMode(facet, value));
  const combo = {
    facet: facet.key,
    labels: facet,
    shared: {
      emptyLabel: facet.emptyLabel,
      searchLabel: facet.searchLabel,
      countLabel: (shown: number, total: number) =>
        shown === total
          ? `${facet.totalLabel}: ${total}`
          : `Подходит ${shown} из ${total}`,
    },
    options,
    picked: picked.map((id) => ({
      id,
      label: options.find((option) => option.id === id)?.label ?? id,
      onRemove: () => set(picked.filter((value) => value !== id)),
    })),
    onPick: (id: string) => set([...picked, id]),
    removeFacet: REMOVE,
    showPicked,
    comboboxName: facet.label,
  };
  if (facet.kind === "pick") return <ComboFacet {...combo} />;
  return (
    <ModeOrListFacet
      {...combo}
      modes={asOptions(facet.modes)}
      mode={picked.length > 0 ? null : (values[0] ?? facet.defaultMode)}
      onMode={(mode) => set(mode === facet.defaultMode ? [] : [mode])}
    />
  );
}

/** The search text and every value picked in a field, removable, in one row. */
function useChips(
  facets: readonly DrawnFacet[],
  searchLabel: string | undefined,
) {
  const { applied, search, setSearch, setFacet } = useListScope();
  const chips = facets.flatMap((facet) => {
    if (facet.kind === "chips" || facet.kind === "switch") return [];
    const values = applied.facets[facet.key] ?? [];
    return values.flatMap((value) => {
      const option = facet.options.find((entry) => entry.value === value);
      if (option === undefined || isMode(facet, value)) return [];
      return [
        {
          id: `${facet.key}:${value}`,
          label: option.label,
          remove: () =>
            setFacet(
              facet.key,
              values.filter((entry) => entry !== value),
            ),
        },
      ];
    });
  });
  if (searchLabel !== undefined && applied.q !== "") {
    chips.unshift({
      id: SEARCH_CHIP,
      label: `${searchLabel}: ${applied.q}`,
      remove: () => {
        search.clear();
        setSearch("");
      },
    });
  }
  return chips;
}

/**
 * The bar above a list (050 EARS-1, the look of
 * `design-source/academy-experts.dc.html`): the search and the facets, what is
 * applied as removable chips with «Сбросить всё», and the count line. Below
 * 640 px two or more facets go into the sheet (EARS-17).
 */
export function ListBar({
  search: searchSettings,
  facets,
  total,
  countLine,
}: {
  search?: { label: string; placeholder: string } | undefined;
  facets: readonly DrawnFacet[];
  total: number;
  countLine: string;
}) {
  const { applied, search, resetHref, reset, barRef } = useListScope();
  const chipsRef = useRef<HTMLDivElement | null>(null);
  const chips = useChips(facets, searchSettings?.label);
  const returnFocus = useChipFocusReturn(chipsRef, (id) => {
    const bar = barRef.current;
    const field = bar?.querySelector<HTMLElement>(
      id === SEARCH_CHIP
        ? "input[type='search']"
        : `[data-facet="${id.slice(0, id.indexOf(":"))}"] [role='combobox']`,
    );
    field?.focus();
    // A field the narrow screen keeps in the sheet takes no focus; the bar does.
    return field && document.activeElement === field ? field : bar;
  });
  const inSheet = facets.length > 1;

  return (
    <section
      ref={barRef}
      aria-label="Поиск и фильтры"
      tabIndex={-1}
      className="mb-6 text-foreground focus:outline-none sm:mb-8"
      data-testid="list-bar"
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:flex-wrap">
        {searchSettings ? (
          <div className={FIELD}>
            <SearchFacet
              label={searchSettings.label}
              placeholder={searchSettings.placeholder}
              draft={search.draft}
              onDraft={search.change}
              onEnter={search.commitNow}
              maxLength={PUBLIC_LIST_QUERY_MAX}
            />
          </div>
        ) : null}
        {facets.map((facet) => (
          <div
            key={facet.key}
            className={inSheet ? `${FIELD} hidden sm:block` : FIELD}
          >
            <FacetField facet={facet} showPicked={false} />
          </div>
        ))}
        {inSheet ? (
          <div className="sm:hidden">
            <FilterSheet
              openLabel={openFiltersLabel(countPicked(applied))}
              title="Фильтры"
              description="Фильтры списка"
              testIdPrefix="list-filter"
              reset={
                <ListLink href={resetHref} onFollow={reset}>
                  Сбросить
                </ListLink>
              }
              showLabel={`Показать ${total}`}
            >
              <div className="flex flex-col gap-8">
                {facets.map((facet) => (
                  <FacetField key={facet.key} facet={facet} showPicked />
                ))}
              </div>
            </FilterSheet>
          </div>
        ) : null}
      </div>
      {/* Always mounted: the focus return looks for the next chip in it. */}
      <div ref={chipsRef}>
        {isNarrowed(applied) ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {chips.map((chip, index) => (
              <AppliedChip
                key={chip.id}
                id={chip.id}
                label={chip.label}
                removeLabel={`${REMOVE}: ${chip.label}`}
                onRemove={() => {
                  returnFocus(index, chip.id);
                  chip.remove();
                }}
              />
            ))}
            <ListLink
              href={resetHref}
              onFollow={reset}
              className={linkVariants({
                variant: "inline",
                size: "sm",
                className: "px-1 py-2",
              })}
            >
              Сбросить всё
            </ListLink>
          </div>
        ) : null}
      </div>
      <p
        role="status"
        className="mt-4 text-sm font-bold text-muted-foreground"
        data-testid="list-count"
      >
        {countLine}
      </p>
    </section>
  );
}
