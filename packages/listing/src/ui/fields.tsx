"use client";

import {
  ChipFacet,
  ComboFacet,
  ModeOrListFacet,
  SearchFacet,
  SwitchFacet,
} from "@ds/design-system/facet-fields";
import { PUBLIC_LIST_QUERY_MAX } from "@ds/schemas";

import type { DrawnFacet } from "../model/facets";
import type { ListChoice, ListSearch } from "../model/settings";
import { useListScope } from "./list-scope";

/** The search of a list, in either bar (050 EARS-9, EARS-19). */
export function SearchField(settings: ListSearch) {
  const { search } = useListScope();
  return (
    <SearchFacet
      {...settings}
      draft={search.draft}
      onDraft={search.change}
      onEnter={search.commitNow}
      maxLength={PUBLIC_LIST_QUERY_MAX}
    />
  );
}

const asOptions = (choices: readonly ListChoice[]) =>
  choices.map(({ value, label }) => ({ id: value, label }));

export const isMode = (facet: DrawnFacet, value: string) =>
  facet.kind === "mode-or-list" &&
  facet.modes.some((mode) => mode.value === value);

/** One facet as its kind draws it (050 EARS-2). */
export function FacetField({
  facet,
  showPicked,
  remove,
}: {
  facet: DrawnFacet;
  /** The chips under the field: `false` where the bar shows them in one row. */
  showPicked: boolean;
  /** What a chip under the field says before its value («Убрать»). */
  remove: string;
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
      countLabel: (shown: number, total: number) => {
        if (facet.totalLabel === undefined)
          return `Найдено ${shown} из ${total}`;
        return shown === total
          ? `${facet.totalLabel}: ${total}`
          : `Подходит ${shown} из ${total}`;
      },
    },
    options,
    picked: picked.map((id) => ({
      id,
      label: options.find((option) => option.id === id)?.label ?? id,
      onRemove: () => set(picked.filter((value) => value !== id)),
    })),
    onPick: (id: string) => set([...picked, id]),
    removeFacet: remove,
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
