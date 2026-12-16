"use client";

import { useState } from "react";
import { useCustom, useCustomMutation } from "@refinedev/core";
import { useTranslations } from "next-intl";
import { Alert, Badge, Button, Switch, SaveRefusal } from "@ds/design-system";
import { Combobox } from "@ds/design-system/blocks";
import type {
  CreateEventProjectRequest,
  EventProjectAdminDetail,
  EventProjectAdminList,
} from "@ds/schemas";
import { RelationshipEndpointPicker } from "@/components/relationship-endpoint-picker";
import { taxonomyErrorKey } from "@/lib/taxonomy-errors";
import { eventProjectsUrl } from "@/providers/data-provider";
import { LifecycleImpactDialog } from "@/components/lifecycle-impact-dialog";
import { useRelationshipCombobox } from "@/lib/use-relationship-combobox";

/**
 * The event↔project relationship editor (012 EARS-6, 012-design §5.1/§7; #1288).
 *
 * ONE component serves BOTH directions because §5.1 serves both from one filtered
 * route and AUTHORS through that same command from both endpoint details. The
 * only difference is which endpoint is fixed and which one the operator selects.
 *
 * NO DELETE (EARS-14). Retire/restore move the SAME row through the §3.1
 * confirmation gate; a retired link stays listed behind its toggle, exactly as a
 * retired recording does.
 */
export function EventProjectsPanel({
  mode,
  entityId,
}: {
  /** Which endpoint the operator is standing on — it decides the list filter. */
  mode: "event" | "project";
  entityId: string;
}) {
  const t = useTranslations();
  const [showRetired, setShowRetired] = useState(false);
  // An object, so a repeated refusal of the same kind is a new one (#4753).
  const [refusal, setRefusal] = useState<{ messageKey: string } | null>(null);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);

  const listUrl = eventProjectsUrl.list({
    ...(mode === "event" ? { eventId: entityId } : { projectId: entityId }),
    includeRetired: true,
  });
  const { query } = useCustom<EventProjectAdminList>({
    url: listUrl,
    method: "get",
  });

  function reread() {
    void query.refetch();
  }

  function announce(toastKey: string) {
    setRefusal(null);
    setNoticeKey(toastKey);
    reread();
  }

  function fail(error: unknown, fallbackKey: string) {
    setNoticeKey(null);
    setRefusal({ messageKey: taxonomyErrorKey(error, fallbackKey) });
  }

  if (query.isLoading) {
    return (
      <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
    );
  }

  // The QUERY is the source of presence, not `result`: Refine's `result.data`
  // substitutes a frozen `{}` when the query has no answer, so a check against it
  // reads "loaded" for a failed read and then trips over `list.data`.
  const list = query.data?.data;
  if (!list) {
    return (
      <Alert variant="danger" data-testid="event-projects-error">
        {t("eventProjects.errors.loadFailed")}
      </Alert>
    );
  }

  const active = list.data.filter((row) => row.status === "active");
  const retired = list.data.filter((row) => row.status === "retired");

  return (
    <div className="flex flex-col gap-6" data-testid="event-projects-panel">
      <p className="text-sm text-muted-foreground">
        {t(`eventProjects.description.${mode}`)}
      </p>

      {refusal ? (
        <SaveRefusal
          attempt={refusal}
          data-testid="event-projects-command-error"
        >
          {t(refusal.messageKey)}
        </SaveRefusal>
      ) : noticeKey ? (
        <Alert variant="success" data-testid="event-projects-notice">
          {t(noticeKey)}
        </Alert>
      ) : null}

      {mode === "event" ? (
        <LinkForm
          eventId={entityId}
          linkedProjectIds={list.data.map((row) => row.projectId)}
          onLinked={() => announce("eventProjects.toast.linked")}
          onError={(error) => fail(error, "eventProjects.errors.linkFailed")}
        />
      ) : (
        <ReverseLinkForm
          projectId={entityId}
          linkedEventIds={list.data.map((row) => row.eventId)}
          onLinked={() => announce("eventProjects.toast.linked")}
          onError={(error) => fail(error, "eventProjects.errors.linkFailed")}
        />
      )}

      <section className="flex flex-col gap-3">
        <h3 className="text-base font-extrabold text-foreground">
          {t(`eventProjects.activeTitle.${mode}`)}
        </h3>
        {active.length === 0 ? (
          <p
            className="text-sm text-muted-foreground"
            data-testid="event-projects-empty"
          >
            {t(`eventProjects.empty.${mode}`)}
          </p>
        ) : (
          active.map((row) => (
            <LinkRow
              key={row.id}
              row={row}
              mode={mode}
              onDone={announce}
              onError={fail}
              onReread={reread}
            />
          ))
        )}
      </section>

      <div className="flex flex-col gap-3 border-t-2 border-border pt-6">
        {/* The DS Switch wraps its own <label>, so the visible text is its child —
            a sibling <label htmlFor> would name the control twice. */}
        <Switch
          id="event-projects-show-retired"
          data-testid="event-projects-show-retired"
          checked={showRetired}
          onChange={(event) => setShowRetired(event.target.checked)}
        >
          {t("eventProjects.showRetired")}
        </Switch>
        {showRetired ? (
          <div
            className="flex flex-col gap-3"
            data-testid="event-projects-retired"
          >
            {retired.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("eventProjects.retiredEmpty")}
              </p>
            ) : (
              retired.map((row) => (
                <LinkRow
                  key={row.id}
                  row={row}
                  mode={mode}
                  onDone={announce}
                  onError={fail}
                  onReread={reread}
                />
              ))
            )}
          </div>
        ) : null}
      </div>

      <p className="text-sm text-muted-foreground">
        {t("eventProjects.noDeleteNote")}
      </p>
    </div>
  );
}

/** Reverse authoring fixes the project endpoint and selects an existing event. */
function ReverseLinkForm({
  projectId,
  linkedEventIds,
  onLinked,
  onError,
}: {
  projectId: string;
  linkedEventIds: string[];
  onLinked: () => void;
  onError: (error: unknown) => void;
}) {
  const t = useTranslations();
  const [eventId, setEventId] = useState("");
  const { mutate, mutation } = useCustomMutation();

  return (
    <section
      className="flex flex-col gap-3 border-2 border-border p-4"
      data-testid="event-project-link-form"
    >
      <h3 className="text-base font-extrabold text-foreground">
        {t("eventProjects.linkEventTitle")}
      </h3>
      <RelationshipEndpointPicker
        endpoint="event"
        excludedIds={linkedEventIds}
        value={eventId}
        onChange={setEventId}
        testIdPrefix="event-project-link"
        copy={{
          search: t("eventProjects.fields.eventSearch"),
          searchPlaceholder: t("eventProjects.fields.eventSearchPlaceholder"),
          select: t("eventProjects.fields.event"),
          selectPlaceholder: t("eventProjects.fields.eventPlaceholder"),
          noOptions: t("eventProjects.fields.noEventOptions"),
        }}
      />
      <div>
        <Button
          type="button"
          size="sm"
          data-testid="event-project-link-submit"
          loading={mutation.isPending}
          disabled={eventId.length === 0}
          onClick={() => {
            const body: CreateEventProjectRequest = { eventId, projectId };
            mutate(
              {
                url: eventProjectsUrl.collection(),
                method: "post",
                values: body,
              },
              {
                onSuccess: () => {
                  setEventId("");
                  onLinked();
                },
                onError,
              },
            );
          }}
        >
          {t("eventProjects.action.link")}
        </Button>
      </div>
    </section>
  );
}

type DoneHandler = (toastKey: string) => void;
type ErrorHandler = (error: unknown, fallbackKey: string) => void;

/** One relationship — the opposite endpoint, its state, and its §3.1 transition. */
function LinkRow({
  row,
  mode,
  onDone,
  onError,
  onReread,
}: {
  row: EventProjectAdminDetail;
  mode: "event" | "project";
  onDone: DoneHandler;
  onError: ErrorHandler;
  onReread: () => void;
}) {
  const t = useTranslations();
  // The operator is standing on one endpoint, so the row names the OTHER one:
  // repeating the event's own title on the event detail would carry no
  // information and push the useful half off a narrow viewport.
  const title = mode === "event" ? row.projectTitle : row.eventTitle;
  const slug = mode === "event" ? row.projectSlug : row.eventSlug;
  const transition = row.status === "active" ? "retire" : "restore";

  return (
    <div
      className="flex flex-wrap items-center gap-3 border-2 border-border p-3"
      data-testid={`event-project-row-${row.id}`}
    >
      <span
        className="text-sm font-bold text-foreground"
        data-testid={`event-project-title-${row.id}`}
      >
        {title}
      </span>
      <span className="text-sm text-muted-foreground">{slug}</span>
      <Badge variant="label" data-testid={`event-project-status-${row.id}`}>
        {t(`eventProjects.statuses.${row.status}`)}
      </Badge>
      <LifecycleImpactDialog
        // `useCustom` inside the dialog caches per URL, and a confirmed
        // transition changes what the NEXT preview would say. Keying on the row
        // version remounts the dialog after every transition, so the second
        // opening can never render the first one's affected list.
        key={`${row.id}:${row.version}`}
        transition={transition}
        impactUrl={eventProjectsUrl.impact(row.id, transition)}
        confirmUrl={eventProjectsUrl.transition(row.id, transition)}
        triggerLabel={t(`eventProjects.action.${transition}`)}
        testId={`event-project-${transition}-${row.id}`}
        namespace="eventProjects"
        onConfirmed={onDone}
        onError={onError}
        onReread={onReread}
      />
    </div>
  );
}

/**
 * The add-link control (§7): a searchable project selector, never a free-text id.
 *
 * The picker is the shared list-shell search plus a native select narrowed
 * SERVER-SIDE by `?q=` — the same selector ruling #1289 landed on. The admin
 * project list already excludes retired rows by default, so a retired project is
 * simply not offerable (§7); an already-linked one is filtered out here, because
 * a choice that can only ever come back 409 is not a choice.
 */
function LinkForm({
  eventId,
  linkedProjectIds,
  onLinked,
  onError,
}: {
  eventId: string;
  linkedProjectIds: string[];
  onLinked: () => void;
  onError: (error: unknown) => void;
}) {
  const t = useTranslations();
  const [projectId, setProjectId] = useState("");
  const { mutate, mutation } = useCustomMutation();
  const picker = useRelationshipCombobox({
    resource: "projects",
    excludedIds: linkedProjectIds,
    value: projectId,
  });

  return (
    <section
      className="flex flex-col gap-3 border-2 border-border p-4"
      data-testid="event-project-link-form"
    >
      <h3 className="text-base font-extrabold text-foreground">
        {t("eventProjects.linkTitle")}
      </h3>

      <div className="flex flex-col gap-2">
        <label
          className="text-sm text-foreground"
          htmlFor="event-project-link-combobox"
        >
          {t("eventProjects.fields.project")}
        </label>
        <Combobox
          id="event-project-link-combobox"
          options={picker.options}
          value={projectId || null}
          onValueChange={(next) => {
            picker.select(next);
            setProjectId(next);
          }}
          onSearchChange={picker.search}
          onLoadMore={picker.loadMore}
          hasMore={picker.hasMore}
          loadingMore={picker.loadingMore}
          loadMoreError={picker.loadMoreError}
          loadMoreLabel={t("relationshipEndpointPicker.loadMore")}
          loadingMoreLabel={t("relationshipEndpointPicker.loadingMore")}
          loadMoreErrorLabel={t("relationshipEndpointPicker.retryLoadMore")}
          placeholder={t("eventProjects.fields.projectPlaceholder")}
          searchLabel={t("eventProjects.fields.search")}
          searchPlaceholder={t("eventProjects.fields.searchPlaceholder")}
          emptyLabel={
            picker.isLoading
              ? t("common.loading")
              : picker.isError
                ? t("relationshipEndpointPicker.loadFailed")
                : t("eventProjects.fields.noOptions")
          }
          showSearch
          aria-label={t("eventProjects.fields.project")}
        />
      </div>

      <div>
        <Button
          type="button"
          size="sm"
          data-testid="event-project-link-submit"
          loading={mutation.isPending}
          disabled={projectId.length === 0}
          onClick={() => {
            const body: CreateEventProjectRequest = { eventId, projectId };
            mutate(
              {
                url: eventProjectsUrl.collection(),
                method: "post",
                values: body,
              },
              {
                onSuccess: () => {
                  setProjectId("");
                  onLinked();
                },
                onError: (error) => onError(error),
              },
            );
          }}
        >
          {t("eventProjects.action.link")}
        </Button>
      </div>
    </section>
  );
}
