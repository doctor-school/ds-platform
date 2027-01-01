"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  useParams,
  usePathname,
  useRouter,
  useSearchParams,
} from "next/navigation";
import { Authenticated, useCustom } from "@refinedev/core";
import { useTranslations } from "next-intl";
import { Badge, Label, NativeSelect } from "@ds/design-system";
import type { DataTableColumn, DataTableSort } from "@ds/design-system/blocks";
import type { CongressRosterList, CongressRosterRow } from "@ds/schemas";
import { AppShell } from "@/components/app-shell";
import { AttendanceCell } from "@/components/attendance-cell";
import { BackToList } from "@/components/back-to-list";
import { DeskRegistrationForm } from "@/components/desk-registration-form";
import { ParticipantCardPanel } from "@/components/participant-card-panel";
import {
  ADMIN_DATA_LIST_INITIAL_QUERY,
  AdminDataList,
  type AdminDataListQueryState,
} from "@/components/admin-data-list";
import {
  ATTENDANCE_FILTER_INITIAL,
  attendanceFilterQuery,
  congressDayShortLabel,
  congressRosterCells,
  congressRosterRowNumber,
  isRosterSortDefault,
  rosterSortAddressIsStale,
  rosterSortFromAddress,
  rosterSortHref,
  rosterSortKeyOf,
  rosterSortQuery,
  ROSTER_SORT_DEFAULT,
  rosterFiltersAppliedCount,
  rosterFiltersFromAddress,
  rosterFiltersHref,
  rosterFiltersQuery,
  rosterRegisteredRange,
  ROSTER_FILTERS_EMPTY,
  type AttendanceFilter,
  type CongressRosterCells,
  type RosterColumnFilters,
  type RosterFilterKey,
} from "@/lib/congress-roster";
import { RosterFiltersPanel } from "@/components/roster-filters-panel";
import {
  PARTICIPANT_CARD_PARAM,
  participantCardHref,
  participantCardNeighbour,
  pendingCardAnchor,
  queueCardRequest,
  settlePendingCards,
} from "@/lib/participant-card";
import { canAccessResource } from "@/lib/admin-access";
import {
  ADMIN_SESSION_QUERY_KEY,
  adminQueryClient,
} from "@/lib/admin-session-cache";
import { formatAdminEventTime } from "@/lib/event-time";
import { useAdminAccess } from "@/lib/use-admin-access";
import { congressRosterUrl } from "@/providers/data-provider";

/**
 * 044 EARS-21 — the congress roster: one event's registrations on the
 * `AdminDataList` composition of the owner-approved admin baseline
 * (012-requirements EARS-23), with its instant search and pager unchanged.
 *
 * The roster is SERVER-paged and server-searched (`GET /v1/admin/events/:id/roster`,
 * #2311): `q`, `page` and `pageSize` go to the route and `total` comes back from
 * it, so nothing is sliced here. The query lives in component state exactly as
 * on the baseline lists (specialties, directions) — no address-bar sync — except
 * the sort, below.
 *
 * No create button, no row link, no row action (EARS-24), and no lifecycle
 * facet — a registration has no «опубликовано / снято» state to filter by. One
 * write on this screen is the registrar's desk entry (EARS-35), a side panel
 * opened from the page's own toolbar row: it is not a resource create (the entry goes
 * through the congress intake, not a CRUD route), so it is not the list's
 * `createHref`. A `?q=` in the address seeds the search. Columns follow EARS-37
 * (№, ФИО, специальность, город, телефон, дата регистрации, присутствие); the
 * table's record column (always first in `DataTable`) is the № counter, so ФИО
 * is the first declared column and the order reads №, ФИО, … exactly. Print
 * (EARS-26) is its own handler.
 *
 * EARS-23 — the per-column filters (owner layout F1, #2316): the `FilterBar`
 * «Все фильтры» panel inside the same bar, every filter in the address under
 * the route's own param names (`lib/congress-roster.ts`), composing with the
 * search, the presence filter and the sort; each applied filter is a chip, and
 * any change returns to page 1.
 *
 * EARS-22/EARS-37 — the server sort (owner Stage-A pick S1, #2316). Every
 * visible column but № is a sort header of `DataTable`; «Присутствие» sorts by
 * the chosen event day's mark, so it is a sort header only while a day is
 * chosen. One sort is always active — registration date ascending until the
 * operator picks another — and it lives in the address (`?sort=&dir=`), so a
 * sorted roster is linkable; any sort change returns to page 1. A header cycles
 * ascending → descending → the default order (owner Stage-B, #2757), which takes
 * the sort out of the address; the header's title says what the next click does. Below `md` the
 * same sort is the «Сортировка» select over the record cards.
 *
 * EARS-36 — a row click (or Enter on the row's focused control) opens the
 * participant card in the side panel over the roster; ↑/↓ in the panel walk the
 * rows of the current page, Esc closes it and returns focus to the row. The
 * open card is in the address as `?registration=<id>` (written with
 * `router.replace`, the rest of the query kept), so a record can be linked — the
 * desk's «Открыть запись» for an already-registered participant lands on it.
 *
 * EARS-34 — the other write on this screen: the «Присутствие» column carries a
 * box per event day (`AttendanceCell`), and the server-side presence filter
 * (day + «Присутствовал» / «Не отмечен») sits in the same filter bar, composing
 * with search, paging and the sort — whose «Присутствие» header orders by the
 * chosen day's mark.
 */
export default function CongressRosterPage() {
  const t = useTranslations();
  const params = useParams();
  const eventId = String(params.id);
  const access = useAdminAccess();
  const searchParams = useSearchParams();
  const addressQ = searchParams.get("q");
  const [query, setQuery] = useState<AdminDataListQueryState<never>>(() => ({
    ...ADMIN_DATA_LIST_INITIAL_QUERY,
    q: addressQ ?? ADMIN_DATA_LIST_INITIAL_QUERY.q,
  }));
  useEffect(() => {
    if (addressQ !== null) {
      setQuery((current) => ({ ...current, q: addressQ, page: 1 }));
    }
  }, [addressQ]);
  // 044 EARS-36 — the open participant card lives in the address.
  const router = useRouter();
  const pathname = usePathname();
  const openRegistration = searchParams.get(PARTICIPANT_CARD_PARAM);
  const lastOpened = useRef<string | null>(openRegistration);
  // Requests sent but not yet answered by the address (`router.replace` is
  // async): a held ↓ walks on from the newest one, not from a stale address.
  const pendingCards = useRef<(string | null)[]>([]);
  useEffect(() => {
    pendingCards.current = settlePendingCards(
      pendingCards.current,
      openRegistration,
    );
    if (openRegistration) lastOpened.current = openRegistration;
  }, [openRegistration]);
  const showCard = (registrationId: string | null) => {
    if (registrationId) lastOpened.current = registrationId;
    pendingCards.current = queueCardRequest(
      pendingCards.current,
      openRegistration,
      registrationId,
    );
    router.replace(
      participantCardHref(pathname, searchParams.toString(), registrationId),
      { scroll: false },
    );
  };
  // The panel takes the focus when it opens; a row picked while the non-modal
  // inspector (≥ lg) is already open would keep it on the row, outside the
  // panel that owns ↑/↓ — so the focus follows the card into the panel.
  const cardContent = useRef<HTMLDivElement>(null);
  const showCardFromRow = (registrationId: string) => {
    showCard(registrationId);
    cardContent.current?.focus({ preventScroll: true });
  };
  const [accepted, setAccepted] = useState<string | null>(null);
  // 044 EARS-35 / ADR-0001 A1: the desk route re-checks the grant live; a 403
  // there means it was withdrawn since this page loaded. The screen then says
  // what the shell says for a roster it may not open, and re-reads the session
  // so the navigation follows.
  const [grantWithdrawn, setGrantWithdrawn] = useState(false);
  const [attendanceFilter, setAttendanceFilter] = useState<AttendanceFilter>(
    ATTENDANCE_FILTER_INITIAL,
  );
  // 044 EARS-22 — the sort is read from the address on every render.
  const sort = rosterSortFromAddress(searchParams, attendanceFilter.day);
  const changeSort = (next: DataTableSort) => {
    setQuery({ ...query, page: 1 });
    router.replace(rosterSortHref(pathname, searchParams.toString(), next), {
      scroll: false,
    });
  };
  const changeAttendanceFilter = (next: AttendanceFilter) => {
    setAttendanceFilter(next);
    setQuery({ ...query, page: 1 });
  };
  // The presence sort is the chosen day's mark: with the day gone — cleared, or
  // dropped by a reload (the day is not in the address) — the address falls back
  // to the default too, never keeping a stale «presence» (or an unknown sort).
  useEffect(() => {
    if (rosterSortAddressIsStale(searchParams, attendanceFilter.day)) {
      router.replace(
        rosterSortHref(pathname, searchParams.toString(), ROSTER_SORT_DEFAULT),
        { scroll: false },
      );
    }
  }, [attendanceFilter.day, searchParams, pathname, router]);

  // 044 EARS-23 — the column filters are read from the address on every render;
  // any change returns to page 1. The address is the ONE source of truth, and a
  // change is applied to it as it stands at that moment (`window.location`, kept
  // current synchronously by `history.replaceState`, which Next.js syncs into
  // `useSearchParams`) — never to this render's copy, which a second change
  // landing before the re-render (two dates typed back to back) would overwrite.
  const filters = rosterFiltersFromAddress(searchParams);
  const filtersQuery = rosterFiltersQuery(filters);
  const changeFilters = (
    update: (current: RosterColumnFilters) => Partial<RosterColumnFilters>,
  ) => {
    const search = window.location.search;
    const current = rosterFiltersFromAddress(new URLSearchParams(search));
    const next = { ...current, ...update(current) };
    setQuery((state) => ({ ...state, page: 1 }));
    window.history.replaceState(
      null,
      "",
      rosterFiltersHref(pathname, search, next),
    );
  };
  const [specialtyLabel, setSpecialtyLabel] = useState<string | null>(null);

  const { query: request } = useCustom<CongressRosterList>({
    url: congressRosterUrl.list(eventId, {
      q: query.q,
      page: query.page,
      pageSize: query.pageSize,
      ...attendanceFilterQuery(attendanceFilter),
      ...rosterSortQuery(sort),
      ...filtersQuery,
    }),
    method: "get",
  });
  // The query's own response, not Refine's `result` (an empty object until the
  // first answer): undefined while loading or failed.
  const roster = request.isError ? undefined : request.data?.data;
  const items = roster?.items ?? [];
  const congressDays = roster?.congressDays ?? [];

  type Row = CongressRosterRow & { number: number; cells: CongressRosterCells };
  const rows: Row[] = items.map((row, index) => ({
    ...row,
    number: congressRosterRowNumber(query, index),
    cells: congressRosterCells(row),
  }));

  const column = (
    key: keyof CongressRosterCells,
    width: string,
    overflow?: DataTableColumn<Row>["overflow"],
  ): DataTableColumn<Row> => ({
    key,
    header: t(`congressRoster.columns.${key}`),
    width,
    overflow,
    sortKey: rosterSortKeyOf(key, attendanceFilter.day),
    render: (row) => (
      <span data-testid={`roster-cell-${key}`}>{row.cells[key]}</span>
    ),
    fullValue: (row) => row.cells[key],
  });

  // The shares are set so that at the desktop frame (≥ 1280) every header
  // title stays on one line beside its sort arrow (the day header's «день
  // ДД.ММ» is its intended second line) and the full registration date-time («28 сентября 2026 г., 00:00») fits
  // uncut. What gives is the ФИО cell: a long name wraps in full rather than
  // ellipsing (the date column never truncates).
  const columns: DataTableColumn<Row>[] = [
    {
      ...column("fullName", "19%", "wrap"),
      // 044 EARS-31 — the «возможный дубль» marker sits UNDER the ФИО (owner
      // Stage-A «Под ФИО», #2328): the same label badge and copy the
      // participant card shows, no column of its own, so only a marked row
      // grows. The same render serves the table and the narrow record card.
      render: (row) => (
        <span className="flex flex-col items-start gap-1">
          <span data-testid="roster-cell-fullName">{row.cells.fullName}</span>
          {row.possibleDuplicate ? (
            <Badge variant="label" data-testid="roster-row-duplicate">
              {t("congressRoster.participantCard.possibleDuplicate")}
            </Badge>
          ) : null}
        </span>
      ),
    },
    column("specialtyName", "14%"),
    column("city", "11%"),
    column("phone", "14%"),
    column("registeredAt", "18%"),
    {
      key: "attendance",
      header: t("congressRoster.columns.attendance"),
      // S1-3: with a day chosen the header gains a second, smaller line.
      headerDetail: attendanceFilter.day
        ? t("congressRoster.columns.attendanceDayDetail", {
            day: congressDayShortLabel(attendanceFilter.day),
          })
        : undefined,
      width: "20%",
      sortKey: rosterSortKeyOf("attendance", attendanceFilter.day),
      render: (row) => (
        // Above the row's stretched activation overlay (`DataTable`), so a
        // box is its own click target and never opens the card.
        <div className="relative z-10">
          <AttendanceCell
            eventId={eventId}
            registrationId={row.registrationId}
            days={congressDays}
            attendance={row.attendance}
            // Every mark re-reads the list: the table and the phone-card render
            // of the row share the server truth, and a filtered list loses or
            // gains the row.
            onMarked={() => void request.refetch()}
            // The grant is gone: re-read the list, whose own refusal replaces
            // the roster — the mark itself is never retried.
            onForbidden={() => void request.refetch()}
          />
        </div>
      ),
    },
  ];

  const refetchRoster = request.refetch;
  const rosterStale = useCallback(() => void refetchRoster(), [refetchRoster]);
  const rowIds = rows.map((row) => row.registrationId);
  const navigateCard = (direction: "prev" | "next") => {
    const anchor = pendingCardAnchor(pendingCards.current, openRegistration);
    if (!anchor) return;
    const next = participantCardNeighbour(rowIds, anchor, direction);
    if (next) showCard(next);
  };
  // Esc / × return focus to the row whose card was open last — the visible
  // render of it (the table ≥ md, the record card below).
  const returnFocusToRow = (event: Event) => {
    const id = lastOpened.current;
    if (!id) return;
    const control = Array.from(
      document.querySelectorAll<HTMLElement>(
        `[data-testid="roster-row-${CSS.escape(id)}"]`,
      ),
    )
      .map((title) => title.closest("button"))
      .find((button) => button !== null && button.offsetParent !== null);
    if (!control) return;
    event.preventDefault();
    control.focus();
  };

  const presenceLabel = (presence: "marked" | "unmarked") =>
    t(`congressRoster.filters.presence.${presence}`);
  const attendanceFilters =
    congressDays.length > 0 ? (
      <>
        <div className="flex flex-col gap-1.5 sm:w-48">
          <Label htmlFor="roster-attendance-day">
            {t("congressRoster.filters.attendanceDay")}
          </Label>
          <NativeSelect
            id="roster-attendance-day"
            value={attendanceFilter.day}
            data-testid="roster-attendance-day"
            onChange={(event) =>
              changeAttendanceFilter({
                day: event.target.value,
                presence: event.target.value ? attendanceFilter.presence : "",
              })
            }
          >
            <option value="">
              {t("congressRoster.filters.attendanceDayAny")}
            </option>
            {congressDays.map((day) => (
              <option key={day} value={day}>
                {congressDayShortLabel(day)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5 sm:w-48">
          <Label htmlFor="roster-attendance-presence">
            {t("congressRoster.filters.presence.label")}
          </Label>
          <NativeSelect
            id="roster-attendance-presence"
            value={attendanceFilter.presence}
            disabled={!attendanceFilter.day}
            data-testid="roster-attendance-presence"
            onChange={(event) =>
              changeAttendanceFilter({
                ...attendanceFilter,
                presence: event.target.value as AttendanceFilter["presence"],
              })
            }
          >
            <option value="">{t("congressRoster.filters.presence.any")}</option>
            <option value="marked">{presenceLabel("marked")}</option>
            <option value="unmarked">{presenceLabel("unmarked")}</option>
          </NativeSelect>
        </div>
      </>
    ) : null;
  const attendanceApplied = attendanceFilter.day
    ? [
        {
          id: "attendance",
          label: attendanceFilter.presence
            ? `${congressDayShortLabel(attendanceFilter.day)} · ${presenceLabel(attendanceFilter.presence)}`
            : congressDayShortLabel(attendanceFilter.day),
          onRemove: () => changeAttendanceFilter(ATTENDANCE_FILTER_INITIAL),
        },
      ]
    : [];
  const filterChip = (field: string, value: string) =>
    t("congressRoster.filters.chip", {
      // The «возможный дубль» filter is named by the marker's own copy.
      field:
        field === "possibleDuplicate"
          ? t("congressRoster.participantCard.possibleDuplicate")
          : t(`congressRoster.filters.columns.${field}`),
      value,
    });
  const filterValueLabel = (key: RosterFilterKey, value: string): string => {
    switch (key) {
      case "specialtyId":
        return specialtyLabel ?? "…";
      case "mailStatus":
        return t(`congressRoster.filters.mailStatus.${value}`);
      case "possibleDuplicate":
        return t(`congressRoster.filters.possibleDuplicate.chip.${value}`);
      default:
        return value;
    }
  };
  const registeredRange = rosterRegisteredRange(filters);
  const filtersApplied = [
    ...(Object.entries(filtersQuery) as [RosterFilterKey, string][])
      .filter(([key]) => key !== "registeredFrom" && key !== "registeredTo")
      .map(([key, value]) => ({
        id: `filter-${key}`,
        // A switch has no «field: value» — its chip is the switch's own label.
        label:
          key === "hideStaff"
            ? t("congressRoster.filters.hideStaff")
            : filterChip(
                key === "specialtyId" ? "specialty" : key,
                filterValueLabel(key, value),
              ),
        onRemove: () => changeFilters(() => ({ [key]: "" })),
      })),
    ...(registeredRange
      ? [
          {
            id: "filter-registered",
            label: filterChip(
              "registered",
              registeredRange.from && registeredRange.to
                ? t("congressRoster.filters.rangeBoth", registeredRange)
                : registeredRange.from
                  ? t("congressRoster.filters.rangeFrom", registeredRange)
                  : t("congressRoster.filters.rangeTo", registeredRange),
            ),
            onRemove: () =>
              changeFilters(() => ({ registeredFrom: "", registeredTo: "" })),
          },
        ]
      : []),
  ];
  const mayEnter = access
    ? canAccessResource(access, "congress-roster", { id: eventId })
    : false;

  if (grantWithdrawn) {
    return (
      <Authenticated key="congress-roster" redirectOnFail="/login">
        <AppShell>
          <p
            className="text-sm text-muted-foreground"
            data-testid="access-refused"
          >
            {t("shell.sectionForbidden")}
          </p>
        </AppShell>
      </Authenticated>
    );
  }

  return (
    <Authenticated key="congress-roster" redirectOnFail="/login">
      <AppShell>
        <div className="flex flex-col gap-6">
          <div
            className={
              access?.full
                ? "flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between"
                : "flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-end"
            }
          >
            {/* 044 EARS-20: the way back to the event detail exists only for a
                principal who may open that detail — a congress registrar may
                not, and its admin offers no event link at all. */}
            {access?.full ? (
              <BackToList
                href={`/events/${eventId}`}
                label={t("congressRoster.backToEvent")}
              />
            ) : null}
            {mayEnter ? (
              <DeskRegistrationForm
                eventId={eventId}
                onAccepted={(name) => {
                  setAccepted(name);
                  void request.refetch();
                }}
                onGrantWithdrawn={() => {
                  setGrantWithdrawn(true);
                  void adminQueryClient.invalidateQueries({
                    queryKey: ADMIN_SESSION_QUERY_KEY,
                  });
                }}
              />
            ) : null}
          </div>
          {accepted ? (
            <p
              className="text-sm text-muted-foreground"
              data-testid="desk-entry-accepted"
              role="status"
            >
              {t("congressRoster.deskEntry.accepted", { name: accepted })}
            </p>
          ) : null}
          <AdminDataList<Row, never>
            title={t("congressRoster.listTitle")}
            description={
              roster
                ? t("congressRoster.listDescription", {
                    title: roster.event.title,
                    date: formatAdminEventTime({
                      ...roster.event,
                      participationFormat: roster.event.format,
                    }),
                  })
                : t("congressRoster.loadingDescription")
            }
            searchable
            searchLabel={t("congressRoster.filters.search")}
            searchPlaceholder={t("congressRoster.filters.searchPlaceholder")}
            // A registration has no lifecycle to filter by. The presence filter
            // (EARS-34) rides `extraFilters`; the column filters (EARS-23) the
            // `moreFilters` panel. Both clear in one step on «Сбросить всё».
            filterable={false}
            extraFilters={attendanceFilters}
            extraApplied={[...attendanceApplied, ...filtersApplied]}
            onResetExtra={() => {
              setAttendanceFilter(ATTENDANCE_FILTER_INITIAL);
              changeFilters(() => ROSTER_FILTERS_EMPTY);
            }}
            moreFilters={{
              label: t("congressRoster.filters.more.toggle"),
              appliedCount: rosterFiltersAppliedCount(filters),
              appliedCountLabel: (count) =>
                t("congressRoster.filters.more.appliedCount", { count }),
              heading: t("congressRoster.filters.more.heading"),
              hint: t("congressRoster.filters.more.hint"),
              children: (
                <RosterFiltersPanel
                  filters={filters}
                  onChange={changeFilters}
                  onSpecialtyLabel={setSpecialtyLabel}
                />
              ),
            }}
            caption={t("congressRoster.tableCaption")}
            record={{
              header: t("congressRoster.columns.number"),
              width: "4%",
              title: (row) => (
                <span data-testid={`roster-row-${row.registrationId}`}>
                  {row.number}
                </span>
              ),
              label: (row) =>
                t("congressRoster.rowLabel", {
                  number: row.number,
                  name: row.cells.fullName,
                }),
            }}
            columns={columns}
            rows={rows}
            getRowKey={(row) => row.registrationId}
            onRowClick={(row) => showCardFromRow(row.registrationId)}
            total={roster?.total ?? 0}
            isLoading={request.isLoading}
            error={
              request.isError ? t("congressRoster.errors.listFailed") : null
            }
            query={{ ...query, sort }}
            onQueryChange={({ sort: nextSort, ...next }) => {
              if (
                nextSort &&
                (nextSort.key !== sort.key ||
                  nextSort.direction !== sort.direction)
              ) {
                changeSort(nextSort);
              } else {
                setQuery(next);
              }
            }}
            sortSelect={{
              label: t("congressRoster.sort.label"),
              optionLabel: (column, direction) =>
                t(
                  isRosterSortDefault({ key: column.key, direction })
                    ? "congressRoster.sort.defaultOption"
                    : "congressRoster.sort.option",
                  {
                    column: column.header,
                    order: t(
                      `congressRoster.sort.order.${sortOrderKind(column.key)}.${direction}`,
                    ),
                  },
                ),
            }}
            defaultSort={ROSTER_SORT_DEFAULT}
            sortActionLabel={(action) =>
              t(`congressRoster.sort.action.${action}`)
            }
            emptyTitle={t("congressRoster.empty")}
            emptyDescription={t("congressRoster.emptyDescription")}
            testId="roster"
          />
          <ParticipantCardPanel
            eventId={eventId}
            registrationId={openRegistration}
            onClose={() => showCard(null)}
            onNavigate={navigateCard}
            onRosterStale={rosterStale}
            onCloseAutoFocus={returnFocusToRow}
            contentRef={cardContent}
          />
        </div>
      </AppShell>
    </Authenticated>
  );
}

/** Which «order» wording a sort key reads in — «от А до Я», «новые сверху», … */
function sortOrderKind(key: string): "text" | "number" | "date" | "presence" {
  if (key === "registeredAt") return "date";
  if (key === "phone") return "number";
  if (key === "presence") return "presence";
  return "text";
}
