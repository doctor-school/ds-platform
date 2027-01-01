import type { ReactNode } from "react";
import type { ComboFacetLabels } from "@ds/design-system/facet-fields";

import type { PluralNoun } from "./count";

interface PickLabels extends ComboFacetLabels {
  readonly searchPlaceholder: string;
  /** The name of the search inside the opened list («Найти проект»). */
  readonly searchLabel: string;
  /**
   * The size of the opened list, before its number («Всего проектов»). Without
   * it the list counts «Найдено 3 из 62».
   */
  readonly totalLabel?: string;
  /** What the opened list says when its search finds nothing. */
  readonly emptyLabel: string;
}

/** A named value of a closed set. */
export interface ListChoice {
  readonly value: string;
  readonly label: string;
}

/** One facet of a page (050 EARS-2). `key` is its name in the URL and the read. */
export type ListFacet =
  | ({ readonly key: string; readonly kind: "pick" } & PickLabels)
  | {
      readonly key: string;
      readonly kind: "chips";
      readonly label: string;
      /** The closed set, in the order it is drawn. */
      readonly values: readonly ListChoice[];
    }
  | { readonly key: string; readonly kind: "switch"; readonly label: string }
  | ({
      readonly key: string;
      readonly kind: "mode-or-list";
      readonly modes: readonly ListChoice[];
      /** The mode of a URL without the key; it is never written. */
      readonly defaultMode: string;
    } & PickLabels);

/** What was searched for and picked, as the no-match text needs it. */
export interface NoMatchInput {
  readonly q: string;
  /** Whether a facet takes part besides the search. */
  readonly picked: boolean;
}

export interface ListMessageCopy {
  readonly title: string;
  readonly description?: string;
}

/** The texts a page supplies; the shared ones are the module's. */
export interface ListCopy {
  readonly noun: PluralNoun;
  readonly noMatch: (applied: NoMatchInput) => ListMessageCopy;
  /** «Не удалось загрузить экспертов». */
  readonly failed: ListMessageCopy;
  /** Names the skeleton of the first load («Загружаем экспертов»). */
  readonly loading: string;
  /** Default «Показать ещё». */
  readonly showMore?: string;
}

/** How the page lays its cards out. */
export interface ListLayout {
  /** The grid or stack the cards stand in. */
  readonly className: string;
  /** How many card shapes the first load draws. */
  readonly skeletons: number;
  /** The shape of one card while the list loads. */
  readonly renderSkeleton: () => ReactNode;
}

/** The search field of a list. */
export interface ListSearch {
  readonly label: string;
  readonly placeholder: string;
}

/**
 * The settings of a list whose bar is a panel beside the records and whose
 * length is a horizon of dates (050 EARS-23, 019 LD-2): the events pages. Such a
 * page draws its records itself, in several blocks and views; the module draws
 * the panel (`ListPanel`, `ListPanelSheet`) and «Показать ещё» (`HorizonMore`).
 */
export interface SideListSettings {
  readonly layout: "side";
  readonly extent: "horizon";
  readonly search?: ListSearch;
  readonly facets: readonly ListFacet[];
  readonly copy: {
    /** The header of the panel and of the sheet. */
    readonly title: string;
    /** Read out with the sheet's title; never drawn. */
    readonly sheetDescription: string;
    /** «Найдено: 12 событий», read out when the applied set changes. */
    readonly found: (total: number) => string;
    /** The button that closes the sheet: «Показать 12 событий». */
    readonly show: (total: number) => string;
  };
}

/** Everything a page says about its list (050-design «What a page supplies»). */
export interface ListSettings<Item> {
  /** The page's route; the canonical address. */
  readonly path: string;
  readonly search?: ListSearch;
  readonly facets: readonly ListFacet[];
  /** How many records «Показать ещё» adds; the first size is the contract's. */
  readonly step: number;
  readonly layout: ListLayout;
  readonly itemKey: (item: Item) => string;
  readonly renderItem: (item: Item) => ReactNode;
  readonly copy: ListCopy;
}
