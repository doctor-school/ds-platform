"use client";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Authenticated } from "@refinedev/core";
import { useTranslations } from "next-intl";
import type {
  PublicCapabilities,
  PublicCapability,
  ShownState,
} from "@ds/capabilities";
import { createCapabilitySearch } from "@ds/capabilities/search";
import {
  Alert,
  Badge,
  Button,
  DisclosureSummary,
  Label,
  Link as DsLink,
  NativeSelect,
} from "@ds/design-system";
import type { AppliedFilter, DataTableColumn } from "@ds/design-system/blocks";
import { AdminDataList } from "@/components/admin-data-list";
import { AppShell } from "@/components/app-shell";
import {
  CAPABILITIES_PAGE_SIZE,
  type CapabilitiesView,
  type CapabilitiesVocabulary,
  capabilitiesHref,
  capabilitiesViewFromAddress,
  narrowCapabilities,
  relatedView,
  searchCapabilities,
  showCapabilities,
  withoutFilters,
} from "@/lib/capability-map";

/** The search runs in the browser, so it waits for a pause in typing, not for a server. */
const SEARCH_DEBOUNCE_MS = 150;

export interface CapabilityMapProps {
  map: PublicCapabilities;
  /** The five states in the order of the «Статус» filter. */
  states: readonly { id: ShownState; label: string }[];
}

/**
 * 051 — «Что умеет платформа» on the one admin list composition
 * (`AdminDataList`). Client side it imports only types and the search subpath of
 * `@ds/capabilities`: its root holds the sources of the records (EARS-3).
 */
export function CapabilityMap(props: CapabilityMapProps) {
  return (
    <Authenticated key="capabilities" redirectOnFail="/login">
      <AppShell>
        <CapabilityList {...props} />
      </AppShell>
    </Authenticated>
  );
}

function CapabilityList({ map, states }: CapabilityMapProps) {
  const t = useTranslations("capabilities");
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { records, sections, places } = map;

  const search = useMemo(() => createCapabilitySearch(records), [records]);
  const byId = useMemo(
    () => new Map(records.map((record) => [record.id, record])),
    [records],
  );
  const known = useMemo<CapabilitiesVocabulary>(
    () => ({
      status: new Set(states.map(({ id }) => id)),
      place: new Set(places.map(({ id }) => id)),
      topic: new Set(sections.flatMap((s) => s.topics.map(({ id }) => id))),
      record: new Set(records.map(({ id }) => id)),
    }),
    [records, sections, places, states],
  );
  const shown = useMemo(
    () =>
      showCapabilities(
        records,
        search,
        capabilitiesViewFromAddress(searchParams, known),
      ),
    [records, search, searchParams, known],
  );
  const { view } = shown;

  /** Written to the address as it stands now, never to this render's copy (EARS-7). */
  const changeView = (
    update: (current: CapabilitiesView) => CapabilitiesView,
  ) => {
    const current = capabilitiesViewFromAddress(
      new URLSearchParams(window.location.search),
      known,
    );
    const changed = update(current);
    if (changed === current) return;
    const next = showCapabilities(records, search, changed).view;
    window.history.replaceState(null, "", capabilitiesHref(pathname, next));
  };

  // Records the reader opened or closed by hand, for the list they did it in:
  // another list starts again from what the address says.
  const list = capabilitiesHref("", { ...view, record: "" });
  const [byHand, setByHand] = useState<{ list: string; ids: string[] } | null>(
    null,
  );
  // Dropped for good, or a return to the first list would open them again.
  if (byHand && byHand.list !== list) setByHand(null);
  const openIds =
    byHand?.list === list ? byHand.ids : shown.openId ? [shown.openId] : [];

  const toggle = (id: string) => {
    const closing = openIds.includes(id);
    setByHand({
      list,
      ids: closing ? openIds.filter((open) => open !== id) : [...openIds, id],
    });
    changeView((current) => ({
      ...current,
      page: view.page,
      record: closing ? (current.record === id ? "" : current.record) : id,
    }));
  };

  // The record a link or a related question names may stand far down the page.
  const root = useRef<HTMLDivElement>(null);
  const [goTo, setGoTo] = useState(
    view.record ? { id: view.record, focus: false } : null,
  );
  useEffect(() => {
    if (!goTo || shown.openId !== goTo.id) return;
    // The table and the phone cards are both in the page; one of them is shown.
    const target = [
      ...(root.current?.querySelectorAll<HTMLElement>(
        `[data-testid="capability-${goTo.id}"]`,
      ) ?? []),
    ].find((element) => element.offsetParent !== null);
    if (!target) return;
    target.scrollIntoView({ block: "center" });
    if (goTo.focus) target.focus({ preventScroll: true });
    setGoTo(null);
  }, [goTo, shown]);

  const openRelated = (id: string) => {
    setByHand(null);
    setGoTo({ id, focus: true });
    changeView((current) => ({ ...current, record: id }));
  };

  const stateLabel = (id: string) =>
    states.find((state) => state.id === id)?.label ?? "";
  const topics = sections.flatMap((section) => section.topics);
  const filters = [
    {
      key: "status",
      any: t("statusAny"),
      value: stateLabel(view.status),
      options: states.map(option),
    },
    {
      key: "place",
      any: t("placeAny"),
      value: places.find(({ id }) => id === view.place)?.label,
      options: places.map(option),
    },
    {
      key: "topic",
      any: t("topicAny"),
      value: topics.find(({ id }) => id === view.topic)?.title,
      options: sections.map((section) => (
        <optgroup key={section.id} label={section.title}>
          {section.topics.map(({ id, title }) => option({ id, label: title }))}
        </optgroup>
      )),
    },
  ] as const;
  const applied: AppliedFilter[] = filters.flatMap(({ key, value }) =>
    value
      ? [
          {
            id: key,
            label: t("chip", { filter: t(key), value }),
            onRemove: () =>
              changeView((current) =>
                narrowCapabilities(current, { [key]: "" }),
              ),
          },
        ]
      : [],
  );

  const columns: DataTableColumn<PublicCapability>[] = [
    {
      key: "state",
      header: t("status"),
      width: "18%",
      overflow: "wrap",
      render: (row) => (
        <div className="flex flex-col items-start gap-1.5">
          <Badge variant={row.state === "works" ? "success" : "label"}>
            {stateLabel(row.state)}
          </Badge>
          {row.outOfDate ? (
            <span className="text-caption text-destructive-text">
              {t("outOfDate")}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: "places",
      header: t("place"),
      width: "22%",
      overflow: "wrap",
      render: (row) => (
        <ul className="flex flex-col gap-1">
          {row.places.map((place) => (
            <li key={place.id}>
              {place.label}
              {place.host ? (
                <span className="block text-caption text-muted-foreground">
                  {place.host}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ),
    },
  ];

  return (
    <div ref={root}>
      <AdminDataList<PublicCapability>
        title={t("title")}
        description={t("description")}
        notice={
          <>
            <span className="block">{t("legend")}</span>
            {map.doctorSiteNote ? (
              <span className="mt-2 block">{map.doctorSiteNote}</span>
            ) : null}
            {map.statesUnknown ? (
              <span className="mt-2 block">{t("statesUnknown")}</span>
            ) : null}
          </>
        }
        searchLabel={t("search")}
        searchPlaceholder={t("searchPlaceholder")}
        searchDebounceMs={SEARCH_DEBOUNCE_MS}
        // The three facets of the section stand in their own order (EARS-2), so
        // the shared state facet is not used.
        filterable={false}
        extraFilters={filters.map(({ key, any, options }) => (
          <div key={key} className="flex flex-col gap-1.5 sm:w-56">
            <Label htmlFor={`capabilities-${key}`}>{t(key)}</Label>
            <NativeSelect
              id={`capabilities-${key}`}
              data-testid={`capabilities-${key}`}
              value={view[key]}
              onChange={(event) => {
                const { value } = event.target;
                changeView((current) =>
                  narrowCapabilities(current, { [key]: value }),
                );
              }}
            >
              <option value="">{any}</option>
              {options}
            </NativeSelect>
          </div>
        ))}
        extraApplied={applied}
        onResetExtra={() => changeView(withoutFilters)}
        caption={t("tableCaption")}
        record={{
          header: t("question"),
          width: "60%",
          title: (row) => (
            <details open={openIds.includes(row.id)}>
              <DisclosureSummary
                variant="text"
                data-testid={`capability-${row.id}`}
                onClick={(event) => {
                  // The address decides what is open, not the element.
                  event.preventDefault();
                  toggle(row.id);
                }}
              >
                {row.question}
              </DisclosureSummary>
              <CapabilityAnswer
                record={row}
                related={row.related.flatMap((id) => byId.get(id) ?? [])}
                hrefOf={(id) =>
                  capabilitiesHref(pathname, relatedView(shown, id))
                }
                onOpen={openRelated}
              />
            </details>
          ),
          label: (row) => row.question,
        }}
        rowAlign="first-line"
        columns={columns}
        rows={shown.rows}
        getRowKey={(row) => row.id}
        total={shown.total}
        isLoading={false}
        query={{
          q: view.q,
          status: "",
          includeRetired: false,
          page: view.page,
          pageSize: CAPABILITIES_PAGE_SIZE,
        }}
        onQueryChange={({ q }) =>
          changeView((current) => searchCapabilities(current, q))
        }
        onPageChange={(page) =>
          changeView((current) => ({ ...current, page, record: "" }))
        }
        emptyTitle={t("emptyTitle")}
        emptyDescription={t("emptyDescription")}
        noResults={
          shown.nothing === "no-answer"
            ? {
                title: t("noAnswerTitle"),
                description: (
                  <>
                    {t("noAnswerDescription")}
                    <span
                      className="mt-2 block select-all wrap-anywhere font-bold text-foreground"
                      data-testid="capabilities-asked"
                    >
                      {view.q}
                    </span>
                  </>
                ),
                action: <CopyQuestion key={view.q} question={view.q} />,
              }
            : shown.nothing === "hidden-by-filters"
              ? {
                  title: t("hiddenTitle"),
                  description: t("hiddenDescription", {
                    total: shown.answersTotal,
                  }),
                  action: (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => changeView(withoutFilters)}
                    >
                      {t("removeFilters")}
                    </Button>
                  ),
                }
              : undefined
        }
        testId="capabilities"
      />
    </div>
  );
}

function option({ id, label }: { id: string; label: string }) {
  return (
    <option key={id} value={id}>
      {label}
    </option>
  );
}

/** What an opened question shows (EARS-3); a part the record lacks is not drawn. */
function CapabilityAnswer({
  record,
  related,
  hrefOf,
  onOpen,
}: {
  record: PublicCapability;
  related: PublicCapability[];
  hrefOf: (id: string) => string;
  onOpen: (id: string) => void;
}) {
  const t = useTranslations("capabilities");
  return (
    <div
      className="flex flex-col gap-4 pb-2 pt-1 text-sm font-normal"
      data-testid={`capability-answer-${record.id}`}
    >
      <p>{record.answer}</p>
      {record.steps ? (
        <Part title={t("steps")}>
          <ol className="flex list-decimal flex-col gap-1 pl-5">
            {record.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </Part>
      ) : null}
      {record.warning ? (
        // Part of the answer, not an event to announce.
        <Alert variant="warn" role="note" aria-label={t("warning")}>
          {record.warning}
        </Alert>
      ) : null}
      {record.help ? (
        <p>
          <DsLink href={record.help} target="_blank" rel="noopener noreferrer">
            {t("help")}
            <span className="sr-only"> ({t("helpNewTab")})</span>
          </DsLink>
        </p>
      ) : null}
      {related.length ? (
        <Part title={t("related")}>
          <ul className="flex flex-col">
            {related.map(({ id, question }) => (
              <li key={id} className="flex min-h-11 items-center">
                <DsLink
                  href={hrefOf(id)}
                  data-testid={`capability-related-${id}`}
                  onClick={(event) => {
                    // A new tab or window stays the browser's.
                    if (event.ctrlKey || event.metaKey || event.shiftKey)
                      return;
                    event.preventDefault();
                    onOpen(id);
                  }}
                >
                  {question}
                </DsLink>
              </li>
            ))}
          </ul>
        </Part>
      ) : null}
    </div>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="font-bold">{title}</p>
      {children}
    </div>
  );
}

/** «Скопировать вопрос» (EARS-8): nothing is sent, the person posts it in the chat. */
function CopyQuestion({ question }: { question: string }) {
  const t = useTranslations("capabilities");
  const [result, setResult] = useState<"copied" | "copyFailed" | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(question);
      setResult("copied");
    } catch {
      setResult("copyFailed");
    }
  };
  return (
    <div className="flex flex-col items-center gap-2">
      <Button variant="outline" size="sm" onClick={() => void copy()}>
        {t("copy")}
      </Button>
      <p role="status" className="text-sm text-muted-foreground">
        {result ? t(result) : null}
      </p>
    </div>
  );
}
