import { type PluralNoun, formatEventCount } from "../model/event-count";
import { EVENT_FORMAT_WORDS } from "./listing-copy";

/** The texts of a field whose list has its own search. */
export interface PickCopy {
  readonly label: string;
  readonly placeholder: string;
  readonly addPlaceholder: string;
  readonly searchPlaceholder: string;
  /** A line under the caption. */
  readonly hint?: string;
}

/** The texts of one host's panel; a facet without one is not drawn. */
export interface FilterLabels {
  readonly query: { readonly label: string; readonly placeholder: string };
  readonly specialty?: PickCopy & {
    readonly mine: string;
    readonly all: string;
  };
  readonly format?: string;
  readonly kind?: string;
  readonly city?: PickCopy;
  readonly nmoOnly?: string;
  readonly project?: PickCopy;
  readonly expert?: PickCopy;
  readonly topic?: PickCopy;
}

/**
 * The facet panel's copy — one module for both storefronts (wave-2 entry gate
 * rows 58–60, 050 EARS-23, the canvas `design-source/events-feed.dc.html`). A
 * host states only its `filterSet`; the labels of both sets live here.
 */
export const FILTER_COPY = {
  doctor: {
    query: { label: "Поиск по названию", placeholder: "Например, PRP" },
    specialty: {
      label: "Специальность",
      mine: "Моя и смежные",
      all: "Все специальности",
      placeholder: "Выбрать специальность",
      addPlaceholder: "Добавить специальность",
      searchPlaceholder: "Например, кардиология",
    },
    format: "Формат",
    kind: "Вид события",
    city: {
      label: "Город",
      hint: "Только для очных событий",
      placeholder: "Любой город",
      addPlaceholder: "Добавить город",
      searchPlaceholder: "Начните вводить город",
    },
  } satisfies FilterLabels,
  academy: {
    query: { label: "Поиск по названию", placeholder: "Например, программа" },
    project: {
      label: "Проект",
      placeholder: "Все проекты",
      addPlaceholder: "Добавить проект",
      searchPlaceholder: "Например, школа продюсеров",
    },
    expert: {
      label: "Эксперт",
      placeholder: "Все эксперты",
      addPlaceholder: "Добавить эксперта",
      searchPlaceholder: "Фамилия или имя",
    },
    topic: {
      label: "Тема",
      placeholder: "Все темы",
      addPlaceholder: "Добавить тему",
      searchPlaceholder: "Например, метрики",
    },
  } satisfies FilterLabels,
  title: "Фильтры",
  /** The search inside an opened list. */
  searchLabel: "Найти",
  emptyLabel: "Ничего не найдено",
  /** 019 EARS-2 — the same words as the card's format mark. */
  format: EVENT_FORMAT_WORDS,
  /** The doctor «Только с НМО» switch — rendered only when the read distinguishes НМО. */
  nmoOnly: "Только с НМО",
  sheetDescription: "Фасеты ленты событий",
  /** Read out when the applied set changes: «Найдено: 12 событий». */
  found: (count: number, noun: PluralNoun) =>
    `Найдено: ${formatEventCount(count, noun)}`,
  /** The sheet's close action, stating the live count: «Показать 12 событий». */
  showN: (count: number, noun: PluralNoun) =>
    `Показать ${formatEventCount(count, noun)}`,
} as const;
