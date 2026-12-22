"use client";

import { useState } from "react";
import { useCustom } from "@refinedev/core";
import { useTranslations } from "next-intl";
import { Alert, Badge, Button, Switch, SaveRefusal } from "@ds/design-system";
import type {
  EventPartnerAdminDetail,
  EventPartnerAdminList,
  OrganisationAdminDetail,
  ProjectAdminDetail,
  ProjectPartnerAdminDetail,
  ProjectPartnerAdminList,
} from "@ds/schemas";
import { LifecycleImpactDialog } from "@/components/lifecycle-impact-dialog";
import { ProjectOrganisationDialog } from "@/components/project-organisation-dialog";
import { investorShownOnProjectPage } from "@/lib/investor-visibility";
import {
  relationshipRowActionState,
  retryRelationshipOccupancy,
} from "@/lib/relationship-authoring-state";
import {
  taxonomyErrorKey,
  type TaxonomyErrorContext,
} from "@/lib/taxonomy-errors";
import { useRelationshipOccupancy } from "@/lib/use-relationship-occupancy";
import {
  eventPartnersUrl,
  organisationsUrl,
  projectPartnersUrl,
  projectsUrl,
} from "@/providers/data-provider";

type PartnerLink = ProjectPartnerAdminDetail | EventPartnerAdminDetail;
type PanelMode = "project" | "partner" | "event";

/** The list URL of one owner's links (project or event) or one organisation's project links. */
function linksUrl(
  mode: PanelMode,
  entityId: string,
  query: {
    isPrimary?: boolean;
    status?: "active" | "retired";
    includeRetired?: boolean;
    pageSize?: number;
  },
): string {
  if (mode === "event") return eventPartnersUrl.list({ eventId: entityId, ...query });
  return projectPartnersUrl.list({
    ...(mode === "project" ? { projectId: entityId } : { partnerId: entityId }),
    ...query,
  });
}

/**
 * The project↔organisation relationship editor (012 EARS-10, 012-design
 * §5.1/§7; 030 EARS-4 «Организации», `project-organisations` of 030-design
 * §Admin and the states list on #3504).
 *
 * ONE component serves BOTH directions, like the sibling panels: on the project
 * detail and the organisation detail it AUTHORS through the same relationship
 * command. The endpoint page only decides which side is fixed and which side is
 * selected.
 *
 * A row reads the organisation (or project), the 032 ROLE it plays in this
 * project, the note when set, and the «Инвестор проекта» mark. Adding and
 * editing go through `ProjectOrganisationDialog`: the role is chosen from the
 * organisation's own active roles, and every refusal lands on its field.
 *
 * `isPrimary` («Инвестор проекта») IS AN ATTRIBUTE, NOT A COMMAND. At most one
 * ACTIVE row per project may carry it (partial unique index), and nothing here
 * silently demotes the incumbent: the operator takes the mark off the current
 * investor and sets it on the successor as two visible, audited edits. A
 * request that would make a second investor is refused with 409 and the dialog
 * names the current investor.
 *
 * NO DELETE (EARS-14). Retire/restore move the SAME row through the §3.1
 * impact preview (#4656). A retired row KEEPS its mark (the partial unique
 * excludes retired rows), so restoring one while another organisation is the
 * investor is refused — the row says so instead of letting the operator meet
 * the 409.
 *
 * The SAME panel is an EVENT's partner editor (`mode="event"`, ADR-0016 design
 * §2.17, #4609): the event is the fixed endpoint, organisations come from
 * «Организации», each link carries a role, a partnership level, a note and the
 * «Основной партнёр» mark; its copy is read from `eventPartners`.
 */
export function ProjectPartnersPanel({
  mode,
  entityId,
}: {
  /** Which endpoint the operator is standing on — it decides the list filter. */
  mode: PanelMode;
  entityId: string;
}) {
  const t = useTranslations();
  const ns = mode === "event" ? "eventPartners" : "projectPartners";
  const p = mode === "event" ? "event-partner" : "project-partner";
  // Standing on the owning endpoint (project or event): its single primary mark is read here.
  const onOwner = mode !== "partner";
  const [showRetired, setShowRetired] = useState(false);
  // An object, so a repeated refusal of the same kind is a new one (#4753).
  const [refusal, setRefusal] = useState<{ messageKey: string } | null>(null);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);

  const listUrl = linksUrl(mode, entityId, { includeRetired: true });
  const { query } = useCustom<ProjectPartnerAdminList | EventPartnerAdminList>({
    url: listUrl,
    method: "get",
  });
  const primaryOccupancy = useRelationshipOccupancy<PartnerLink>(
    linksUrl(mode, entityId, {
      isPrimary: true,
      status: "active",
      pageSize: 1,
    }),
    onOwner,
  );

  function reload() {
    void query.refetch();
    if (onOwner) void primaryOccupancy.refetch();
  }

  function announce(toastKey: string) {
    setRefusal(null);
    setNoticeKey(toastKey);
    reload();
  }

  function fail(
    error: unknown,
    fallbackKey: string,
    context?: TaxonomyErrorContext,
  ) {
    setNoticeKey(null);
    setRefusal({ messageKey: taxonomyErrorKey(error, fallbackKey, context) });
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
      <Alert variant="danger" data-testid={`${p}s-error`}>
        {t(`${ns}.errors.loadFailed`)}
      </Alert>
    );
  }

  const rows: PartnerLink[] = list.data;
  const active = rows.filter((row) => row.status === "active");
  const retired = rows.filter((row) => row.status === "retired");
  const primary = primaryOccupancy.incumbent;
  const linkedIds = rows.map((row) =>
    onOwner ? row.partnerId : (row as ProjectPartnerAdminDetail).projectId,
  );
  const addDialog = (
    <ProjectOrganisationDialog
      mode={mode}
      fixedId={entityId}
      linkedIds={linkedIds}
      onSaved={announce}
      onReload={reload}
    />
  );

  return (
    <div className="flex flex-col gap-6" data-testid={`${p}s-panel`}>
      <p className="text-sm text-muted-foreground">
        {t(`${ns}.description.${mode}`)}
      </p>

      {refusal ? (
        <SaveRefusal
          attempt={refusal}
          data-testid={`${p}s-command-error`}
        >
          {t(refusal.messageKey)}
        </SaveRefusal>
      ) : noticeKey ? (
        <Alert variant="success" data-testid={`${p}s-notice`}>
          {t(noticeKey)}
        </Alert>
      ) : null}

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-extrabold text-foreground">
            {t(`${ns}.activeTitle.${mode}`)}
          </h3>
          {active.length > 0 ? addDialog : null}
        </div>
        {active.length === 0 ? (
          <div
            className="flex flex-col items-start gap-3 border-2 border-dashed border-border p-4"
            data-testid={`${p}s-empty`}
          >
            <p className="text-sm text-muted-foreground">
              {t(`${ns}.empty.${mode}`)}
            </p>
            {addDialog}
          </div>
        ) : (
          active.map((row) => (
            <LinkRow
              key={`${row.id}:${row.version}`}
              row={row}
              mode={mode}
              fixedId={entityId}
              incumbentId={onOwner ? (primary?.id ?? null) : null}
              occupancyLoading={onOwner && primaryOccupancy.isFetching}
              occupancyError={onOwner && primaryOccupancy.isError}
              onDone={announce}
              onError={fail}
              onReload={reload}
            />
          ))
        )}
      </section>

      <div className="flex flex-col gap-3 border-t-2 border-border pt-6">
        {/* The DS Switch wraps its own <label>, so the visible text is its child —
            a sibling <label htmlFor> would name the control twice. */}
        <Switch
          id={`${p}s-show-retired`}
          data-testid={`${p}s-show-retired`}
          checked={showRetired}
          onChange={(event) => setShowRetired(event.target.checked)}
        >
          {t(`${ns}.showRetired`)}
        </Switch>
        {showRetired ? (
          <div
            className="flex flex-col gap-3"
            data-testid={`${p}s-retired`}
          >
            {retired.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t(`${ns}.retiredEmpty`)}
              </p>
            ) : (
              retired.map((row) => (
                <LinkRow
                  key={`${row.id}:${row.version}`}
                  row={row}
                  mode={mode}
                  fixedId={entityId}
                  incumbentId={onOwner ? (primary?.id ?? null) : null}
                  occupancyLoading={onOwner && primaryOccupancy.isFetching}
                  occupancyError={onOwner && primaryOccupancy.isError}
                  onDone={announce}
                  onError={fail}
                  onReload={reload}
                />
              ))
            )}
          </div>
        ) : null}
      </div>

      <p className="text-sm text-muted-foreground">
        {t(`${ns}.noDeleteNote`)}
      </p>
    </div>
  );
}

type DoneHandler = (toastKey: string) => void;
type ErrorHandler = (
  error: unknown,
  fallbackKey: string,
  context?: TaxonomyErrorContext,
) => void;

/** One relationship — the opposite endpoint, its role, note and mark, its transitions. */
function LinkRow({
  row,
  mode,
  fixedId,
  incumbentId,
  occupancyLoading,
  occupancyError,
  onDone,
  onError,
  onReload,
}: {
  row: PartnerLink;
  mode: PanelMode;
  fixedId: string;
  incumbentId: string | null;
  occupancyLoading: boolean;
  occupancyError: boolean;
  onDone: DoneHandler;
  onError: ErrorHandler;
  onReload: () => void;
}) {
  const t = useTranslations();
  const ns = mode === "event" ? "eventPartners" : "projectPartners";
  const p = mode === "event" ? "event-partner" : "project-partner";
  const urls = mode === "event" ? eventPartnersUrl : projectPartnersUrl;
  // Only a RETIRED row that keeps its mark can collide on restore; on the
  // organisation page that row's project is read here, on the project page the
  // panel already holds it.
  const restoresMark = row.status === "retired" && row.isPrimary;
  const rowOccupancy = useRelationshipOccupancy<ProjectPartnerAdminDetail>(
    projectPartnersUrl.list({
      projectId: "projectId" in row ? row.projectId : "",
      isPrimary: true,
      status: "active",
      pageSize: 1,
    }),
    mode === "partner" && restoresMark,
  );
  const effectiveIncumbentId =
    mode === "partner" ? rowOccupancy.incumbent?.id : incumbentId;
  const effectiveLoading =
    mode === "partner" ? rowOccupancy.isFetching : occupancyLoading;
  const effectiveError =
    mode === "partner" ? rowOccupancy.isError : occupancyError;
  const rowActionState = relationshipRowActionState({
    isLoading: effectiveLoading,
    isError: effectiveError,
    incumbentRelationId: effectiveIncumbentId ?? null,
    candidateRelationId: row.id,
  });
  const rowConstraintId = `${p}-row-occupancy-${row.id}`;
  // The operator is standing on one endpoint, so the row names the OTHER one.
  const title =
    mode === "partner"
      ? (row as ProjectPartnerAdminDetail).projectTitle
      : row.partnerTitle;
  const levelTitle =
    "partnershipLevelTitle" in row ? row.partnershipLevelTitle : null;
  const transition = row.status === "active" ? "retire" : "restore";

  return (
    <div
      className="flex flex-col gap-2 border-2 border-border p-3"
      data-testid={`${p}-row-${row.id}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          className="text-sm font-bold text-foreground"
          data-testid={`${p}-title-${row.id}`}
        >
          {title}
        </span>
        <span
          className="text-sm text-muted-foreground"
          data-testid={`${p}-role-${row.id}`}
        >
          {row.roleTitle}
        </span>
        {levelTitle ? (
          <span
            className="text-sm text-muted-foreground"
            data-testid={`${p}-level-${row.id}`}
          >
            {levelTitle}
          </span>
        ) : null}
        {row.isPrimary ? (
          <Badge
            variant="label"
            data-testid={`${p}-primary-${row.id}`}
          >
            {t(`${ns}.primaryBadge`)}
          </Badge>
        ) : null}
        <Badge variant="label" data-testid={`${p}-status-${row.id}`}>
          {t(`${ns}.statuses.${row.status}`)}
        </Badge>
      </div>

      {row.note ? (
        <p
          className="text-sm text-foreground"
          data-testid={`${p}-note-${row.id}`}
        >
          {row.note}
        </p>
      ) : null}

      {restoresMark && rowActionState.kind === "loading" ? (
        <p
          id={rowConstraintId}
          className="text-sm text-muted-foreground"
          data-testid={`${p}-row-occupancy-loading-${row.id}`}
        >
          {t(`${ns}.fields.rowOccupancyLoading`)}
        </p>
      ) : restoresMark && rowActionState.kind === "error" ? (
        <Alert
          id={rowConstraintId}
          variant="danger"
          data-testid={`${p}-row-occupancy-error-${row.id}`}
        >
          <div className="flex flex-col gap-2">
            <span>{t(`${ns}.fields.rowOccupancyError`)}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid={`${p}-row-occupancy-retry-${row.id}`}
              onClick={() =>
                retryRelationshipOccupancy(
                  mode === "partner" ? rowOccupancy.refetch : onReload,
                )
              }
            >
              {t("common.retry")}
            </Button>
          </div>
        </Alert>
      ) : restoresMark && rowActionState.kind === "occupied" ? (
        <p
          id={rowConstraintId}
          className="text-sm text-muted-foreground"
          data-testid={`${p}-row-primary-taken-${row.id}`}
        >
          {t(`${ns}.fields.primaryTakenHint`)}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {row.status === "active" ? (
          <ProjectOrganisationDialog
            mode={mode}
            fixedId={fixedId}
            row={row}
            onSaved={onDone}
            onReload={onReload}
          />
        ) : null}

        {/* 030 EARS-4 → 012 EARS-13/14: the link move is previewed and confirmed
            against the signed envelope, like every other impact-gated join. */}
        <LifecycleImpactDialog
          transition={transition}
          namespace={ns}
          impactUrl={urls.impact(row.id, transition)}
          confirmUrl={urls.transition(row.id, transition)}
          triggerLabel={t(`${ns}.action.${transition}`)}
          triggerVariant="secondary"
          publicNotice={
            transition === "retire" && row.isPrimary && "projectId" in row ? (
              <InvestorShownNotice row={row} />
            ) : undefined
          }
          testId={`${p}-${transition}-${row.id}`}
          triggerDescribedBy={
            restoresMark && rowActionState.kind !== "available"
              ? rowConstraintId
              : undefined
          }
          triggerDisabled={restoresMark && rowActionState.actionDisabled}
          onConfirmed={onDone}
          onError={(error, fallbackKey) =>
            onError(
              error,
              fallbackKey,
              restoresMark ? { action: "restore-primary" } : undefined,
            )
          }
          onReread={onReload}
        />
      </div>
    </div>
  );
}

/**
 * Whether the public project page shows this organisation as the investor, said
 * on retiring the investor link (#4705). It depends on the organisation's name
 * rule and the project's results, which the link row does not carry, so both
 * admin details are read while the dialog is open.
 *
 * Both sentences share one place that is taken from the start, and the true one
 * turns visible: the operator never waits for these reads, and the buttons do
 * not move under the pointer. The place is a polite live region from the start,
 * busy while the reads run, so the sentence is also announced. A failed read
 * makes no claim.
 */
function InvestorShownNotice({ row }: { row: ProjectPartnerAdminDetail }) {
  const t = useTranslations();
  const { query: project } = useCustom<ProjectAdminDetail>({
    url: projectsUrl.detail(row.projectId),
    method: "get",
    queryOptions: { staleTime: 0 },
    errorNotification: false,
  });
  const { query: organisation } = useCustom<OrganisationAdminDetail>({
    url: organisationsUrl.detail(row.partnerId),
    method: "get",
    queryOptions: { staleTime: 0 },
    errorNotification: false,
  });
  const settled = [project, organisation].every(
    (read) => read.isSuccess && !read.isFetching,
  );
  const shown = investorShownOnProjectPage(
    project.data?.data,
    organisation.data?.data,
  );

  const sentence = (visible: boolean) =>
    `col-start-1 row-start-1 text-sm text-foreground${visible ? "" : " invisible"}`;

  return (
    <div
      className="grid"
      aria-live="polite"
      aria-busy={project.isFetching || organisation.isFetching}
      data-testid={`project-partner-investor-${row.id}`}
    >
      <p
        className={sentence(settled && shown)}
        data-testid={`project-partner-investor-shown-${row.id}`}
      >
        {t("projectPartners.confirm.investorShown")}
      </p>
      <p
        className={sentence(settled && !shown)}
        data-testid={`project-partner-investor-not-shown-${row.id}`}
      >
        {t("projectPartners.confirm.investorNotShown")}
      </p>
    </div>
  );
}
