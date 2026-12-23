"use client";

import { type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, Label, NativeSelect, Switch } from "@ds/design-system";
import {
  DataTable,
  FilterBar,
  type AppliedFilter,
  type FilterBarMoreFilters,
  type DataTableColumn,
  type DataTableRecordColumn,
  type DataTableSort,
  type DataTableSortAction,
  type DataTableSortSelect,
} from "@ds/design-system/blocks";
import {
  ADMIN_LIST_PAGE_SIZE_DEFAULT,
  TAXONOMY_STATUSES,
  type TaxonomyStatus,
} from "@ds/schemas";
import { adminListPager, type AdminListCursor } from "@/lib/admin-list-pager";

/**
 * The BLOCK-TIER admin list composition (017-design §9.1–§9.3, EARS-16/17) — the
 * thin app glue that mounts `DataTable` + `FilterBar` + `Pagination` + `EmptyState`
 * over this app's server query state. It owns no table, no toolbar and no chip of
 * its own: everything visible here is a `@ds/design-system` block (#1578).
 *
 * It is the ONLY admin list composition (#1297, EARS-23). The submit-driven
 * `admin-list-shell.tsx` that preceded it — «Применить», a hand-assembled table,
 * a per-row «Редактировать» button — is deleted, and every list route (projects,
 * experts, partners, directions, specialties and the two relationship books)
 * mounts this one. `lib/server-combobox-adoption.test.ts` guards that at the
 * source level, because "there is only one" is exactly the claim that rots.
 *
 * What this composition does that the deleted shell did not, by spec and not by
 * preference:
 *   • filters apply INSTANTLY — the text field debounces inside `FilterBar`
 *     (≈400ms) and every facet fires on change; there is no submit control;
 *   • the applied set renders as removable chips with «Сбросить всё»;
 *   • the whole ROW opens the record where the caller passes `rowHref` (or an
 *     in-page record through `onRowClick`), so such a
 *     list needs no «Действия» column; a caller with a per-row COMMAND SET and no
 *     record route (the 014 recordings history) renders that set as a column
 *     instead — both shapes are supported, the row link is not a requirement;
 *   • below `md` the rows become record cards, so a phone never scrolls sideways;
 *   • a list that passes `query.sort` gets the server-sort headers of `DataTable`
 *     (044 EARS-22): its columns opt in by `sortKey`, a sort change goes through
 *     `onQueryChange` with the page reset to 1, and below `md` `sortSelect`
 *     offers the same sort as a «Сортировка» select; with `defaultSort` a third
 *     header click returns to the list's own order. A list without `sort` is
 *     unchanged.
 */

export interface AdminDataListQueryState<
  Status extends string = TaxonomyStatus,
> {
  q: string;
  status: Status | "";
  includeRetired: boolean;
  page: number;
  pageSize: number;
  /**
   * The one active server sort — present only on a list that sorts (044
   * EARS-22). Where it lives (component state, the address) is the route's call.
   */
  sort?: DataTableSort;
}

/** Typed at `never` so one constant seeds any status vocabulary (`never | ""` is `""`). */
export const ADMIN_DATA_LIST_INITIAL_QUERY: AdminDataListQueryState<never> = {
  q: "",
  status: "",
  includeRetired: false,
  page: 1,
  pageSize: ADMIN_LIST_PAGE_SIZE_DEFAULT,
};

export function AdminDataList<Row, Status extends string = TaxonomyStatus>({
  title,
  headingLevel = 1,
  description,
  notice,
  createHref,
  createLabel,
  statusLabels = {} as Record<Status, string>,
  statuses,
  searchable = true,
  searchLabel,
  searchPlaceholder,
  searchDebounceMs,
  filterable = true,
  statusFilterLabel,
  statusAnyLabel,
  extraFilters,
  extraApplied = [],
  onResetExtra,
  moreFilters,
  includeRetiredLabel,
  retainsRetired = true,
  caption,
  record,
  columns,
  rows,
  getRowKey,
  total,
  cursor,
  isLoading,
  error,
  query,
  onQueryChange,
  onPageChange,
  rowHref,
  onRowClick,
  actions,
  actionsHeader,
  sortSelect,
  defaultSort,
  sortActionLabel,
  emptyTitle,
  emptyDescription,
  noResults,
  rowAlign,
  testId,
}: {
  title: string;
  /**
   * The heading rank the list's own title takes. A LIST ROUTE owns its page and
   * keeps the default `1`; a list mounted inside a surface that already has an
   * `<h1>` — the recordings history in the «Записи» tab of the event detail —
   * passes `2`, so the document keeps one top-level heading and the outline does
   * not skip a rank. It is a rank, not a size: the visual scale is the same.
   */
  headingLevel?: 1 | 2;
  description: string;
  /** A standing fact about the surface (e.g. «справочник только для чтения»). */
  notice?: ReactNode;
  createHref?: string;
  createLabel?: string;
  /**
   * RU label per lifecycle state — this composition renders no domain vocabulary.
   * Omitted only by a surface with no lifecycle at all (`filterable={false}`).
   */
  statusLabels?: Record<Status, string>;
  /** The lifecycle this resource actually has; defaults to the 012 taxonomy triple. */
  statuses?: readonly Status[];
  /** Whether the list route accepts free-text `q`. */
  searchable?: boolean;
  searchLabel?: string;
  searchPlaceholder?: string;
  /** For a list searched in the browser, where the 400ms server pause is not due. */
  searchDebounceMs?: number;
  /** Whether the resource has a lifecycle to filter by at all. */
  filterable?: boolean;
  /**
   * The state facet's label and its «any» option, for a resource whose screens
   * name that column otherwise than the shared default.
   */
  statusFilterLabel?: string;
  statusAnyLabel?: string;
  /** Resource-specific facet controls, rendered inside the same bar. */
  extraFilters?: ReactNode;
  /** Chips for the resource-specific facets — the bar cannot know their labels. */
  extraApplied?: AppliedFilter[];
  /**
   * Clears every resource-specific facet in ONE step on «Сбросить всё». Needed
   * where the facets share one store the chips' own removals each rewrite (the
   * roster's address): removing them one by one would let the last write win.
   * Without it, the chips are removed one by one.
   */
  onResetExtra?: () => void;
  /** The `FilterBar` «Все фильтры» panel, for a list with more facets than one row holds. */
  moreFilters?: FilterBarMoreFilters;
  /**
   * The retained-rows toggle in the RESOURCE's own words. Defaults to the
   * taxonomy wording («снятые с публикации»); a recording is «отозвана», and a
   * toggle that named the wrong act would read as the unpublish command sitting
   * a few pixels away. Same reason `statusLabels` exists: the control is shared,
   * the vocabulary is the resource's.
   */
  includeRetiredLabel?: string;
  /**
   * Whether the resource RETAINS withdrawn rows at all. A material (048) is a
   * draft or published and nothing else — an unpublished one is a draft again —
   * so a «показывать снятые» switch would filter by a state that never exists.
   */
  retainsRetired?: boolean;
  caption: string;
  record: DataTableRecordColumn<Row>;
  columns: DataTableColumn<Row>[];
  rows: Row[];
  getRowKey: (row: Row) => string;
  /**
   * The server's count of matching rows; `null` for a cursor-paged list whose
   * API counts nothing (033 «Заявки») — the count readout is then omitted, never
   * guessed, and the caller passes `cursor`: the pager then offers only
   * previous / next and reads «Страница N», never an invented «из M».
   */
  total: number | null;
  /** Whether a page exists before / after the current one, for a list with `total: null`. */
  cursor?: AdminListCursor;
  isLoading: boolean;
  error?: string | null;
  query: AdminDataListQueryState<Status>;
  onQueryChange: (next: AdminDataListQueryState<Status>) => void;
  /**
   * The pager on its own, for a list that must tell it from a search for the same
   * text; without it a page change goes through `onQueryChange` like the rest.
   */
  onPageChange?: (page: number) => void;
  /**
   * Omitted by a list whose records have no detail route — the Минздрав book
   * (EARS-19) is read-only end to end, so its rows are inert by design rather
   * than by an unfinished surface. `DataTable` then renders plain rows.
   */
  rowHref?: (row: Row) => string;
  /**
   * The row opens an in-page record instead of a route — the 044 roster opens
   * its participant card in the side panel over the list (EARS-36).
   */
  onRowClick?: (row: Row) => void;
  /**
   * A trailing actions column — `DataTable` draws it ONLY for rows with ≥2
   * actions (048 «Источники»: «Изменить адрес» + «Выключить» / «Включить»).
   */
  actions?: (row: Row) => ReactNode;
  /** The (visually hidden) header of that actions column. */
  actionsHeader?: string;
  /** The below-`md` «Сортировка» select copy, for a list that passes `query.sort`. */
  sortSelect?: DataTableSortSelect;
  /** The list's own order — a descending header's next click returns to it. */
  defaultSort?: DataTableSort;
  /** A sort header's `title`: what its next click does. */
  sortActionLabel?: (action: DataTableSortAction) => string;
  emptyTitle: string;
  emptyDescription: string;
  /**
   * The page's own answer to «nothing matches»; without it the shared copy and
   * «Сбросить всё».
   */
  noResults?: { title: string; description: ReactNode; action?: ReactNode };
  /** `first-line` for a list whose record opens inside its row (051 EARS-3). */
  rowAlign?: "middle" | "first-line";
  testId: string;
}) {
  const t = useTranslations();
  const pager = adminListPager({
    page: query.page,
    pageSize: query.pageSize,
    total,
    cursor,
  });
  const countReadout =
    total === null ? undefined : (
      <span data-testid={`${testId}-total`}>
        {t("common.list.found", { total })}
      </span>
    );

  const applied: AppliedFilter[] = [
    ...(query.q
      ? [
          {
            id: "q",
            label: `${searchLabel ?? t("common.list.search")}: ${query.q}`,
            onRemove: () => onQueryChange({ ...query, q: "", page: 1 }),
          },
        ]
      : []),
    ...(query.status
      ? [
          {
            id: "status",
            label: statusLabels[query.status as Status],
            onRemove: () => onQueryChange({ ...query, status: "", page: 1 }),
          },
        ]
      : []),
    ...(query.includeRetired
      ? [
          {
            id: "includeRetired",
            label: includeRetiredLabel ?? t("common.list.includeRetired"),
            onRemove: () =>
              onQueryChange({ ...query, includeRetired: false, page: 1 }),
          },
        ]
      : []),
    ...extraApplied,
  ];

  const hasFilterControls =
    searchable || filterable || Boolean(extraFilters) || Boolean(moreFilters);

  const resetAll = () => {
    if (onResetExtra) onResetExtra();
    else extraApplied.forEach((filter) => filter.onRemove());
    onQueryChange({
      ...query,
      q: "",
      status: "",
      includeRetired: false,
      page: 1,
    });
  };

  return (
    <div>
      <div className="mb-6 flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Heading level={headingLevel}>{title}</Heading>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {createHref && createLabel ? (
          <Button asChild data-testid={`${testId}-create`}>
            <Link href={createHref}>{createLabel}</Link>
          </Button>
        ) : null}
      </div>

      {notice ? (
        <p
          className="mb-5 border-2 border-hairline bg-card p-4 text-sm text-muted-foreground"
          data-testid={`${testId}-notice`}
        >
          {notice}
        </p>
      ) : null}

      {/* A list with no search and no filter at all (a small book the API
          answers whole) shows only its count: an empty bordered filter box
          would offer nothing to set. */}
      {!hasFilterControls ? (
        <p
          role="status"
          aria-live="polite"
          className="mb-5 text-caption text-muted-foreground"
        >
          {countReadout}
        </p>
      ) : (
        /* `FilterBar` takes no arbitrary DOM props, so the e2e handle lives on the
          wrapper rather than being smuggled into the block. */
        <div className="mb-5" data-testid={`${testId}-filters`}>
          <FilterBar
            applyMode="instant"
            label={t("common.list.filtersLabel")}
            search={
              searchable
                ? {
                    value: query.q,
                    onCommit: (value: string) =>
                      onQueryChange({ ...query, q: value.trim(), page: 1 }),
                    label: searchLabel ?? t("common.list.search"),
                    placeholder:
                      searchPlaceholder ?? t("common.list.searchPlaceholder"),
                    debounceMs: searchDebounceMs,
                  }
                : undefined
            }
            applied={applied}
            appliedLabel={t("common.list.appliedLabel")}
            removeFilterLabel={t("common.list.removeFilter")}
            onResetAll={applied.length > 0 ? resetAll : undefined}
            resetLabel={t("common.list.resetAll")}
            isBusy={isLoading}
            busyLabel={t("common.list.busy")}
            moreFilters={moreFilters}
            resultCount={countReadout}
          >
            {extraFilters}
            {filterable ? (
              <>
                <div className="flex flex-col gap-1.5 sm:w-56">
                  <Label htmlFor={`${testId}-status`}>
                    {statusFilterLabel ?? t("common.list.status")}
                  </Label>
                  <NativeSelect
                    id={`${testId}-status`}
                    value={query.status}
                    data-testid={`${testId}-status`}
                    onChange={(event) =>
                      onQueryChange({
                        ...query,
                        status: event.target.value as Status | "",
                        page: 1,
                      })
                    }
                  >
                    <option value="">
                      {statusAnyLabel ?? t("common.list.statusAny")}
                    </option>
                    {(
                      statuses ??
                      (TAXONOMY_STATUSES as readonly string[] as readonly Status[])
                    ).map((status) => (
                      <option key={status} value={status}>
                        {statusLabels[status]}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                {/* The row aligns its children on `items-end`, so a bare switch
                  (26px tall) would sit on the BOTTOM edge of the 44px fields
                  beside it instead of on their centre line. Giving the wrapper
                  the shared control height (`h-11`, the `Input`/`NativeSelect`
                  box) puts the track on that centre line — the same fix, in the
                  same token, on both shells. */}
                {retainsRetired ? (
                  <div className="flex h-11 items-center">
                    <Switch
                      id={`${testId}-include-retired`}
                      checked={query.includeRetired}
                      data-testid={`${testId}-include-retired`}
                      onChange={(event) =>
                        onQueryChange({
                          ...query,
                          includeRetired: event.target.checked,
                          page: 1,
                        })
                      }
                    >
                      {includeRetiredLabel ?? t("common.list.includeRetired")}
                    </Switch>
                  </div>
                ) : null}
              </>
            ) : null}
          </FilterBar>
        </div>
      )}

      <div data-testid={`${testId}-table`}>
        <DataTable<Row>
          caption={caption}
          record={record}
          columns={columns}
          rows={rows}
          getRowKey={getRowKey}
          rowHref={rowHref}
          rowAlign={rowAlign}
          onRowClick={onRowClick}
          actions={actions}
          actionsHeader={actionsHeader}
          sort={query.sort}
          onSortChange={
            query.sort
              ? (sort) => onQueryChange({ ...query, sort, page: 1 })
              : undefined
          }
          sortSelect={sortSelect}
          defaultSort={defaultSort}
          sortActionLabel={sortActionLabel}
          isLoading={isLoading}
          error={
            error ? (
              <span
                className="text-sm text-destructive"
                data-testid={`${testId}-error`}
              >
                {error}
              </span>
            ) : undefined
          }
          isFiltered={applied.length > 0}
          emptyNoRecords={{
            title: emptyTitle,
            description: emptyDescription,
            action:
              createHref && createLabel ? (
                <Button asChild size="sm">
                  <Link href={createHref}>{createLabel}</Link>
                </Button>
              ) : undefined,
          }}
          emptyNoResults={
            noResults ?? {
              title: t("common.list.noResultsTitle"),
              description: t("common.list.noResultsDescription"),
              action: (
                <Button variant="outline" size="sm" onClick={resetAll}>
                  {t("common.list.resetAll")}
                </Button>
              ),
            }
          }
          pagination={{
            ...(pager.mode === "cursor"
              ? {
                  mode: "cursor" as const,
                  hasPrevious: pager.hasPrevious,
                  hasNext: pager.hasNext,
                }
              : { pageCount: pager.pageCount }),
            page: query.page,
            onPageChange:
              onPageChange ??
              ((page: number) => onQueryChange({ ...query, page })),
            navLabel: t("common.list.paginationNav"),
            previousLabel: t("common.list.previous"),
            nextLabel: t("common.list.next"),
            pageLabel: (page: number) => t("common.list.pageLabel", { page }),
            readout: (
              <span data-testid={`${testId}-page`}>
                {t(pager.readout.key, pager.readout.values)}
              </span>
            ),
            isLoading,
          }}
        />
      </div>
    </div>
  );
}

/** The list title at the rank its host surface leaves free (see `headingLevel`). */
function Heading({ level, children }: { level: 1 | 2; children: ReactNode }) {
  const className = "text-xl font-extrabold text-foreground";
  return level === 1 ? (
    <h1 className={className}>{children}</h1>
  ) : (
    <h2 className={className}>{children}</h2>
  );
}
