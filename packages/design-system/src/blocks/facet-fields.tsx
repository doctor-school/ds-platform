"use client";

import * as React from "react";

import { cn } from "../lib/utils";
import { FilterChip, filterChipVariants } from "../primitives/filter-chip";
import { Input } from "../primitives/input";
import { Switch } from "../primitives/switch";
import { Combobox, type ComboboxOption } from "./combobox";

/**
 * The fields a list is searched and filtered with (050 EARS-2): a searchable
 * value list, a closed set of chips, a switch, a mode with a list, and the
 * search text. `EventsFilter` and the list module (`@ds/listing`) compose the
 * same fields, so a facet looks and behaves one way on every list.
 *
 * PRESENTATIONAL BY CONTRACT: values in, the next value out. No field knows a
 * URL, a list or an event, and every string is app-supplied.
 */

/** One value a facet offers. */
export interface FacetOption {
  /** The value written into the applied set (and, by the consumer, the URL). */
  id: string;
  /** Human-readable RU label — never a slug. */
  label: string;
}

/** Copy of one Combobox facet group. */
export interface ComboFacetLabels {
  /** The group caption («Город»). */
  label: string;
  /** The combobox copy while nothing is picked («Любой город»). */
  placeholder: string;
  /** The combobox copy once something is picked («Добавить город»). */
  addPlaceholder: string;
  searchPlaceholder?: string;
  /** A line under the caption («Только для офлайн-событий»). */
  hint?: string;
}

/** Strings every Combobox facet of one bar shares. */
export interface ComboFacetSharedLabels {
  emptyLabel: string;
  searchLabel?: string;
  countLabel?: (shown: number, total: number) => string;
  loadMoreLabel?: string;
  loadingMoreLabel?: string;
  loadMoreErrorLabel?: string;
}

/** The host's server-search / paging bridge for one Combobox facet. */
export interface ComboFacetPaging {
  onSearchChange?: (query: string) => void;
  hasMore?: boolean;
  onLoadMore?: () => void | Promise<void>;
  loadingMore?: boolean;
  loadMoreError?: boolean;
}

/** A picked value shown as a removable chip. */
export interface PickedChip {
  id: string;
  label: string;
  onRemove: () => void;
}

const FACET_CAPTION = "text-sm font-extrabold uppercase tracking-micro";

/** The canvas facet caption: sm, 800, uppercase, `micro` tracking. */
function FacetCaption({ children }: { children: React.ReactNode }) {
  return <span className={FACET_CAPTION}>{children}</span>;
}

/**
 * Where focus goes once a removed chip has left the screen: the next chip of
 * `rootRef`, the last one when it was the last in the row, else the field
 * `fallback` names — never the document. The removal may land renders later (a
 * URL-driven consumer), so the return waits for the chip to be gone, and it
 * never takes focus from an element the visitor has moved to meanwhile.
 */
export function useChipFocusReturn(
  rootRef: React.RefObject<HTMLElement | null>,
  fallback: (removedId: string) => HTMLElement | null | undefined,
): (index: number, id: string) => void {
  const removed = React.useRef<{ index: number; id: string } | null>(null);
  React.useLayoutEffect(() => {
    const pending = removed.current;
    const root = rootRef.current;
    if (pending === null || root === null) return;
    const chips = Array.from(
      root.querySelectorAll<HTMLElement>("[data-facet-chip]"),
    );
    if (chips.some((chip) => chip.dataset.facetChip === pending.id)) return;
    removed.current = null;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const next = chips[Math.min(pending.index, chips.length - 1)];
    (next ?? fallback(pending.id))?.focus();
  });
  return (index, id) => {
    removed.current = { index, id };
  };
}

/**
 * A Combobox facet group: caption (+ hint), the Combobox offering only the
 * values not yet picked, and the picked values as removable chips. Removing a
 * chip moves focus to the next chip, else to the group's combobox.
 */
export function ComboFacet({
  facet,
  labels,
  shared,
  options,
  picked,
  onPick,
  paging,
  removeFacet,
  showPicked = true,
  comboboxName,
  children,
}: {
  facet: string;
  labels: ComboFacetLabels;
  shared: ComboFacetSharedLabels;
  options: readonly FacetOption[];
  picked: readonly PickedChip[];
  onPick: (id: string) => void;
  paging?: ComboFacetPaging | undefined;
  removeFacet: string;
  /** `false` where the bar shows the picked values of every field in one row. */
  showPicked?: boolean;
  /** Accessible name of the combobox; without it, its placeholder names it. */
  comboboxName?: string;
  /** Extra controls between the caption and the combobox (the mode chips). */
  children?: React.ReactNode;
}) {
  const groupRef = React.useRef<HTMLDivElement | null>(null);
  const hintId = React.useId();
  const returnFocus = useChipFocusReturn(groupRef, () =>
    groupRef.current?.querySelector<HTMLElement>("[role='combobox']"),
  );

  const pickedIds = new Set(picked.map((chip) => chip.id));
  const offered: ComboboxOption[] = options
    .filter((option) => !pickedIds.has(option.id))
    .map((option) => ({ value: option.id, label: option.label }));

  return (
    <div
      ref={groupRef}
      role="group"
      aria-label={labels.label}
      data-facet={facet}
      className="flex flex-col gap-3"
    >
      {labels.hint ? (
        <div className="flex flex-col gap-1">
          <FacetCaption>{labels.label}</FacetCaption>
          <span id={hintId} className="text-sm text-muted-foreground">
            {labels.hint}
          </span>
        </div>
      ) : (
        <FacetCaption>{labels.label}</FacetCaption>
      )}
      {children}
      <Combobox
        options={offered}
        value={null}
        onValueChange={onPick}
        placeholder={
          picked.length > 0 ? labels.addPlaceholder : labels.placeholder
        }
        showSearch
        emptyLabel={shared.emptyLabel}
        {...(comboboxName ? { "aria-label": comboboxName } : {})}
        {...(labels.hint ? { "aria-describedby": hintId } : {})}
        {...(labels.searchPlaceholder
          ? { searchPlaceholder: labels.searchPlaceholder }
          : {})}
        {...(shared.searchLabel ? { searchLabel: shared.searchLabel } : {})}
        {...(shared.countLabel ? { countLabel: shared.countLabel } : {})}
        {...(shared.loadMoreLabel
          ? { loadMoreLabel: shared.loadMoreLabel }
          : {})}
        {...(shared.loadingMoreLabel
          ? { loadingMoreLabel: shared.loadingMoreLabel }
          : {})}
        {...(shared.loadMoreErrorLabel
          ? { loadMoreErrorLabel: shared.loadMoreErrorLabel }
          : {})}
        {...(paging ?? {})}
      />
      {showPicked && picked.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {picked.map((chip, index) => (
            // A remove action, not a toggle: the selected chip's look (the
            // canvas draws a selected FilterChip) without `aria-pressed`, so
            // a screen reader hears «Убрать: X», never «X, pressed».
            <button
              key={chip.id}
              type="button"
              data-facet-chip={chip.id}
              className={filterChipVariants({ selected: true })}
              aria-label={`${removeFacet}: ${chip.label}`}
              onClick={() => {
                returnFocus(index, chip.id);
                chip.onRemove();
              }}
            >
              {/* The canvas sets the cross off the label («label  ✕»); in the
                  flex chip a text space collapses, so the gap is a token. */}
              <span className="inline-flex items-center gap-1.5">
                <span>{chip.label}</span>
                <span aria-hidden="true">✕</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** A multi-select chip facet («Формат», «Вид события»). */
export function ChipFacet({
  label,
  options,
  values,
  names = [],
  onToggle,
}: {
  label: string;
  options: readonly FacetOption[];
  values: readonly string[];
  /** Names of applied values `options` does not carry. */
  names?: readonly FacetOption[];
  onToggle: (id: string) => void;
}) {
  // An applied value the facet does not offer stays a selected chip after
  // the offered ones, so every applied value «Применено: N» counts is on
  // screen and removable (019 EARS-7).
  const unoffered = values.filter(
    (id) => !options.some((option) => option.id === id),
  );
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-3">
      <FacetCaption>{label}</FacetCaption>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <FilterChip
            key={option.id}
            selected={values.includes(option.id)}
            onClick={() => onToggle(option.id)}
          >
            {option.label}
          </FilterChip>
        ))}
        {unoffered.map((id) => (
          <FilterChip key={id} selected onClick={() => onToggle(id)}>
            {names.find((name) => name.id === id)?.label ?? id}
          </FilterChip>
        ))}
      </div>
    </div>
  );
}

/** A yes / no facet («Только с НМО»). */
export function SwitchFacet({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Switch
      className="font-bold"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    >
      {label}
    </Switch>
  );
}

/**
 * A mode with a list (050 EARS-2): one chip per named scope («Моя и смежные»,
 * «Все специальности») above a {@link ComboFacet}; a picked value replaces the
 * scope, so no mode is selected while any value is picked.
 */
export function ModeOrListFacet({
  modes,
  mode,
  onMode,
  ...combo
}: Omit<React.ComponentProps<typeof ComboFacet>, "children"> & {
  modes: readonly FacetOption[];
  /** The applied scope; `null` while values are picked. */
  mode: string | null;
  onMode: (id: string) => void;
}) {
  return (
    <ComboFacet {...combo}>
      <div className="flex flex-wrap gap-2">
        {modes.map((option) => (
          <FilterChip
            key={option.id}
            selected={mode === option.id}
            onClick={() => onMode(option.id)}
          >
            {option.label}
          </FilterChip>
        ))}
      </div>
    </ComboFacet>
  );
}

const trimmed = (text: string) => text.trim();

/**
 * The search text between the keystrokes and the consumer: the field owns the
 * draft, the consumer receives ONE commit per typing pause. The timer calls the
 * callback of the LATEST render — the consumer rebuilds it around its current
 * applied set, so a facet toggled inside the window is not rolled back by a
 * stale commit.
 */
export function useSearchDraft({
  value,
  onCommit,
  debounceMs = 400,
  normalize = trimmed,
}: {
  /** The applied text. */
  value: string;
  onCommit: (text: string) => void;
  /** Default 400ms (NN/g inactivity timeout). */
  debounceMs?: number | undefined;
  /**
   * The form a text is committed in. The default trims: a whitespace-only
   * field is no query at all, and « PRP » searches the same string as «PRP».
   */
  normalize?: (text: string) => string;
}) {
  const [draft, setDraft] = React.useState(value);
  const lastCommitted = React.useRef(value);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = React.useRef(onCommit);
  commitRef.current = onCommit;

  // Follow the consumer's committed value when it changes from OUTSIDE (a
  // reset, a URL restore) — never on our own echo, which would delete
  // in-flight typing.
  React.useEffect(() => {
    if (value === lastCommitted.current) return;
    lastCommitted.current = value;
    setDraft(value);
  }, [value]);

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  React.useEffect(() => stop, []);

  const commit = (text: string) => {
    stop();
    lastCommitted.current = normalize(text);
    commitRef.current(lastCommitted.current);
  };

  return {
    draft,
    change(text: string) {
      setDraft(text);
      stop();
      timer.current = setTimeout(() => commit(text), debounceMs);
    },
    /** Apply the typed text at once (Enter). */
    commitNow: () => commit(draft),
    /**
     * Empty the field and drop an uncommitted text: a reset's pending commit
     * would otherwise re-apply a just-typed query on top of it.
     */
    clear() {
      stop();
      lastCommitted.current = "";
      setDraft("");
    },
  };
}

/** The search field of a list under its own visible label. */
export function SearchFacet({
  label,
  placeholder,
  draft,
  onDraft,
  onEnter,
  maxLength,
}: {
  label: string;
  placeholder?: string | undefined;
  draft: string;
  onDraft: (text: string) => void;
  /** Enter applies the text without waiting for the typing pause. */
  onEnter?: () => void;
  maxLength?: number;
}) {
  const id = React.useId();
  return (
    <div className="flex flex-col gap-3">
      <label htmlFor={id} className={FACET_CAPTION}>
        {label}
      </label>
      <Input
        id={id}
        type="search"
        value={draft}
        onChange={(event) => onDraft(event.target.value)}
        {...(onEnter
          ? {
              onKeyDown: (event: React.KeyboardEvent) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  onEnter();
                }
              },
            }
          : {})}
        {...(maxLength === undefined ? {} : { maxLength })}
        {...(placeholder ? { placeholder } : {})}
      />
    </div>
  );
}

/**
 * One applied value in the row under a `top` bar
 * (`design-source/academy-experts.dc.html`): a tinted remove button whose long
 * label wraps inside its frame.
 */
export function AppliedChip({
  id,
  label,
  removeLabel,
  onRemove,
}: {
  id: string;
  label: string;
  /** The whole accessible name («Убрать фильтр: Ортобиология»). */
  removeLabel: string;
  onRemove: () => void;
}) {
  return (
    <button
      type="button"
      data-facet-chip={id}
      aria-label={removeLabel}
      onClick={onRemove}
      className={cn(
        "inline-flex max-w-full items-center gap-2 border-2 border-chip-border bg-tint px-3 py-2",
        "text-left text-caption font-bold text-tint-foreground transition-all",
        "hover:border-primary-action active:translate-x-0.5 active:translate-y-0.5",
        "focus-visible:outline-none focus-visible:shadow-focus",
      )}
    >
      <span className="min-w-0 wrap-anywhere">{label}</span>
      <span aria-hidden="true">✕</span>
    </button>
  );
}
