"use client";

import * as React from "react";

import { cn } from "../lib/utils";
import { Link } from "../primitives/link";
import {
  ChipFacet,
  ComboFacet,
  type ComboFacetLabels,
  type ComboFacetPaging,
  type ComboFacetSharedLabels,
  type FacetOption,
  ModeOrListFacet,
  SearchFacet,
  SwitchFacet,
  useSearchDraft,
} from "./facet-fields";

/**
 * `<EventsFilter>` (019 EARS-7 / EARS-13 as amended 2026-10-05, source
 * `design-source/events-facets.dc.html`) — the ONE shared facet panel of the
 * events feed on both storefronts. No screen owns a private copy (ADR-0013
 * A1: one canonical core, thin host projections; 019 LD-11 / EARS-18).
 *
 * THE FACET SET IS THE HOST'S, NOT THE PANEL'S. 019 «Differences between
 * storefronts» names the `filterSet` as one of the three permitted per-host
 * parameters, so `host` selects which facets render — never a fork:
 *   • `doctor`  — «Поиск по названию» (Input), «Специальность» (two scope
 *                 chips + a searchable Combobox + removable chips), «Формат»
 *                 and «Вид события» (multi-select FilterChips), «Город»
 *                 (Combobox + removable chips, offline-only hint),
 *                 «Направление» (Combobox + removable chips) and the «Только с
 *                 НМО» Switch. No free-by-Pul facet.
 *   • `academy` — «Проект», «Эксперт», «Тема»: three Combobox groups, each
 *                 with removable chips.
 * «Направление» is in the spec's doctor `filterSet` but not drawn on the
 * canvas; it takes the canvas's own Combobox + removable-chip pattern.
 *
 * The header states «Фильтры», and — only while something is applied — the
 * applied count and «Сбросить». `showHeader={false}` renders the bare body the
 * mobile sheet hosts under its own header (EARS-13 as amended).
 *
 * PRESENTATIONAL BY CONTRACT. Values in, the next `AppliedFacets` out. The
 * panel writes no URL and parses none; `resetHref` is how a URL-driven
 * consumer keeps its reset a real link (LD-1). The panel declares no width,
 * border or padding: the desktop sticky column or the mobile sheet places it.
 * A facet whose label or options the consumer omits is dropped entirely, so a
 * consumer mounting fewer facets breaks neither the panel nor the host grid.
 * All copy is app-supplied (no i18n in the package). The fields themselves are
 * `facet-fields.tsx`, shared with the list module (050 D2).
 */

export type EventsFilterHost = "doctor" | "academy";

export interface SpecialtyRef {
  id: string;
  label: string;
}

/** The two specialty scopes the panel offers beside a picked list. */
export type SpecialtyScopeMode = "mine-and-adjacent" | "all";

/**
 * Every facet value both hosts can carry, mirrored one-to-one into the URL by
 * the consumer. A host reads and counts only its own keys
 * (`countAppliedFacets`); the others stay at their defaults.
 */
export interface AppliedFacets {
  /** Doctor: name search (committed trimmed). */
  query: string;
  /** Doctor: default `mine-and-adjacent`; a picked list replaces the scope. */
  specialtyScope: SpecialtyScopeMode | SpecialtyRef[];
  /** Doctor: format ids (online / offline / hybrid) — repeatable. */
  format: string[];
  /** Doctor: event-kind dictionary slugs (012 LD-12) — repeatable. */
  kind: string[];
  /** Doctor: city ids — offline events only. */
  city: string[];
  /** Doctor: «Только с НМО». */
  nmoOnly: boolean;
  /** Doctor: direction ids — repeatable. */
  direction: string[];
  /** Academy: project ids — repeatable. */
  project: string[];
  /** Academy: expert ids — repeatable. */
  expert: string[];
  /** Academy: topic ids — repeatable. */
  topic: string[];
}

/** The default scope — the value «Сбросить» returns to. */
export function defaultAppliedFacets(): AppliedFacets {
  return {
    query: "",
    specialtyScope: "mine-and-adjacent",
    format: [],
    kind: [],
    city: [],
    nmoOnly: false,
    direction: [],
    project: [],
    expert: [],
    topic: [],
  };
}

/**
 * The applied count of one host's facet set — the «Применено: N» of the
 * header and the N of the mobile «Фильтры (N)» control, from ONE rule.
 * «Все специальности» counts once; each picked specialty counts once. The
 * visitor's default specialty scope is never counted — «Моя и смежные», or
 * «Все специальности» when that is the host's default for this visitor.
 */
export function countAppliedFacets(
  applied: AppliedFacets,
  host: EventsFilterHost,
  { defaultSpecialtyScope = "mine-and-adjacent" }: AppliedCountOptions = {},
): number {
  if (host === "academy") {
    return (
      applied.project.length + applied.expert.length + applied.topic.length
    );
  }
  const scope = applied.specialtyScope;
  return (
    applied.format.length +
    applied.kind.length +
    applied.city.length +
    applied.direction.length +
    (Array.isArray(scope)
      ? scope.length
      : scope === defaultSpecialtyScope
        ? 0
        : 1) +
    (applied.nmoOnly ? 1 : 0) +
    (applied.query.trim().length > 0 ? 1 : 0)
  );
}

/** How the applied count reads the specialty scope. */
export interface AppliedCountOptions {
  /** The scope the visitor reads with nothing applied. Default «Моя и смежные». */
  defaultSpecialtyScope?: SpecialtyScopeMode | undefined;
}

/** The D-1 panel state the unit declares to its host. */
export interface FacetPanelState {
  host: EventsFilterHost;
  appliedCount: number;
  resetHref?: string;
}

export type EventsFilterOption = FacetOption;

export interface EventsFilterOptions {
  format?: EventsFilterOption[];
  kind?: EventsFilterOption[];
  /** Named specialties the specialty combobox offers. */
  specialty?: EventsFilterOption[];
  city?: EventsFilterOption[];
  direction?: EventsFilterOption[];
  project?: EventsFilterOption[];
  expert?: EventsFilterOption[];
  topic?: EventsFilterOption[];
  /**
   * Names of applied «Формат» / «Вид события» values the facet does not offer
   * in this reading (a kind with no event under the current tense or scope).
   * Such a value stays a selected chip under this name (019 EARS-7); the host
   * names every value it applies, so the value itself is only a last resort.
   */
  appliedNames?: { format?: EventsFilterOption[]; kind?: EventsFilterOption[] };
}

/** The facets realised as a Combobox + removable chips. */
export type EventsFilterComboFacet =
  "specialty" | "city" | "direction" | "project" | "expert" | "topic";

export type EventsFilterComboLabels = ComboFacetLabels;
export type EventsFilterComboPaging = ComboFacetPaging;

export interface EventsFilterLabels {
  /** Accessible name of the panel region. */
  panel: string;
  /** The header title («Фильтры»). */
  title: string;
  /** The stated applied count («Применено: N») — the app owns its pluralization. */
  appliedCount: (count: number) => string;
  reset: string;
  /** Verb prefix of a removable chip's accessible name («Убрать» → «Убрать: Казань»). */
  removeFacet: string;
  /** Strings every Combobox facet shares. */
  combobox: ComboFacetSharedLabels;
  /** Doctor facets — omit a label to drop the facet. */
  query?: { label: string; placeholder?: string };
  specialty?: EventsFilterComboLabels & { mine: string; all: string };
  format?: string;
  kind?: string;
  city?: EventsFilterComboLabels;
  nmoOnly?: string;
  direction?: EventsFilterComboLabels;
  /** Academy facets. */
  project?: EventsFilterComboLabels;
  expert?: EventsFilterComboLabels;
  topic?: EventsFilterComboLabels;
}

export interface EventsFilterProps {
  /** Which storefront's facet set renders (019 `filterSet`). */
  host: EventsFilterHost;
  applied: AppliedFacets;
  options: EventsFilterOptions;
  labels: EventsFilterLabels;
  /** The next applied set. Every facet emits the WHOLE set, so facets combine. */
  onChange: (next: AppliedFacets) => void;
  /** Reset as a link (URL-driven consumer, LD-1). Takes precedence over `onReset`. */
  resetHref?: string;
  /** Reset as an action (state-driven consumer). */
  onReset?: () => void;
  /**
   * The specialty scope this visitor reads with nothing applied: it renders
   * selected but is not counted, so it neither states «Применено» nor offers
   * «Сбросить». Default «Моя и смежные».
   */
  defaultSpecialtyScope?: SpecialtyScopeMode;
  /** Render the «Фильтры» header. `false` for the mobile sheet body. Default `true`. */
  showHeader?: boolean;
  /** Server-search / paging bridge per Combobox facet (the city book is paged). */
  paging?: Partial<Record<EventsFilterComboFacet, EventsFilterComboPaging>>;
  /** Debounce window for the name search. Default 400ms (NN/g inactivity timeout). */
  queryDebounceMs?: number;
  className?: string;
}

function toggle(values: string[], id: string): string[] {
  return values.includes(id)
    ? values.filter((value) => value !== id)
    : [...values, id];
}

export function EventsFilter({
  host,
  applied,
  options,
  labels,
  onChange,
  resetHref,
  onReset,
  defaultSpecialtyScope,
  showHeader = true,
  paging,
  queryDebounceMs,
  className,
}: EventsFilterProps) {
  const panelRef = React.useRef<HTMLElement | null>(null);
  // «Сбросить» lives in the header and unmounts with the applied state it
  // clears, so the focus target is resolved after that render.
  const resetReturn = React.useRef(false);

  const search = useSearchDraft({
    value: applied.query,
    onCommit: (query) => onChange({ ...applied, query }),
    debounceMs: queryDebounceMs,
  });

  React.useLayoutEffect(() => {
    if (!resetReturn.current) return;
    resetReturn.current = false;
    panelRef.current?.focus();
  });

  const appliedCount = countAppliedFacets(applied, host, {
    defaultSpecialtyScope,
  });
  const hasApplied = appliedCount > 0;

  const nameOf = (list: EventsFilterOption[] | undefined, id: string) =>
    list?.find((item) => item.id === id)?.label ?? id;

  /** A Combobox facet over one repeatable id list of the applied set. */
  const listFacet = (
    facet: "city" | "direction" | "project" | "expert" | "topic",
  ) => {
    const facetLabels = labels[facet];
    const list = options[facet];
    if (!facetLabels || !list || list.length === 0) return null;
    const values = applied[facet];
    return (
      <ComboFacet
        key={facet}
        facet={facet}
        labels={facetLabels}
        shared={labels.combobox}
        options={list}
        // A chip names its value by the host's option label; an applied id
        // the host gives no option for (a stale URL value) shows no chip
        // rather than a raw id — the host keeps picked values in `options`.
        picked={values.flatMap((id) => {
          const option = list.find((item) => item.id === id);
          return option
            ? [
                {
                  id,
                  label: option.label,
                  onRemove: () =>
                    onChange({
                      ...applied,
                      [facet]: values.filter((v) => v !== id),
                    }),
                },
              ]
            : [];
        })}
        onPick={(id) => onChange({ ...applied, [facet]: [...values, id] })}
        paging={paging?.[facet]}
        removeFacet={labels.removeFacet}
      />
    );
  };

  const chipFacet = (facet: "format" | "kind") => {
    const label = labels[facet];
    const list = options[facet] ?? [];
    const values = applied[facet];
    if (!label || (list.length === 0 && values.length === 0)) return null;
    return (
      <ChipFacet
        label={label}
        options={list}
        values={values}
        names={options.appliedNames?.[facet] ?? []}
        onToggle={(id) =>
          onChange({ ...applied, [facet]: toggle(applied[facet], id) })
        }
      />
    );
  };

  const specialtyFacet = () => {
    const specialty = labels.specialty;
    if (!specialty) return null;
    const scope = applied.specialtyScope;
    const picked = Array.isArray(scope) ? scope : [];
    const list = options.specialty ?? [];
    return (
      <ModeOrListFacet
        modes={[
          { id: "mine-and-adjacent", label: specialty.mine },
          { id: "all", label: specialty.all },
        ]}
        mode={Array.isArray(scope) ? null : scope}
        onMode={(id) =>
          onChange({ ...applied, specialtyScope: id as SpecialtyScopeMode })
        }
        facet="specialty"
        labels={specialty}
        shared={labels.combobox}
        options={list}
        picked={picked.map((ref) => ({
          id: ref.id,
          label: ref.label,
          onRemove: () => {
            const rest = picked.filter((item) => item.id !== ref.id);
            onChange({
              ...applied,
              specialtyScope:
                rest.length > 0
                  ? rest
                  : (defaultSpecialtyScope ?? "mine-and-adjacent"),
            });
          },
        }))}
        onPick={(id) =>
          onChange({
            ...applied,
            specialtyScope: [...picked, { id, label: nameOf(list, id) }],
          })
        }
        paging={paging?.specialty}
        removeFacet={labels.removeFacet}
      />
    );
  };

  const resetLabel = labels.reset;
  const header = showHeader ? (
    <div className="flex items-baseline justify-between gap-3">
      <div className="flex items-baseline gap-2.5">
        <h2 className="text-lg font-extrabold">{labels.title}</h2>
        {hasApplied ? (
          <span className="text-sm font-bold text-muted-foreground">
            {labels.appliedCount(appliedCount)}
          </span>
        ) : null}
      </div>
      {hasApplied ? (
        resetHref ? (
          <Link href={resetHref} size="sm" onClick={search.clear}>
            {resetLabel}
          </Link>
        ) : onReset ? (
          <Link asChild size="sm">
            <button
              type="button"
              onClick={() => {
                search.clear();
                resetReturn.current = true;
                onReset();
              }}
            >
              {resetLabel}
            </button>
          </Link>
        ) : null
      ) : null}
    </div>
  ) : null;

  return (
    <section
      ref={panelRef}
      aria-label={labels.panel}
      // Programmatic focus target only (never in the tab order): where focus
      // lands when «Сбросить» unmounts with the applied state it cleared.
      tabIndex={-1}
      data-host={host}
      className={cn(
        "flex flex-col gap-8 text-foreground focus:outline-none",
        className,
      )}
    >
      {header}
      {host === "doctor" ? (
        <div className="flex flex-col gap-8">
          {labels.query ? (
            <SearchFacet
              label={labels.query.label}
              placeholder={labels.query.placeholder}
              draft={search.draft}
              onDraft={search.change}
            />
          ) : null}
          {specialtyFacet()}
          {chipFacet("format")}
          {chipFacet("kind")}
          {listFacet("city")}
          {listFacet("direction")}
          {labels.nmoOnly ? (
            <SwitchFacet
              label={labels.nmoOnly}
              checked={applied.nmoOnly}
              onChange={(nmoOnly) => onChange({ ...applied, nmoOnly })}
            />
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {listFacet("project")}
          {listFacet("expert")}
          {listFacet("topic")}
        </div>
      )}
    </section>
  );
}
