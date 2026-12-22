"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { useCustom, useCustomMutation, useOne } from "@refinedev/core";
import { useTranslations } from "next-intl";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  NativeSelect,
  Textarea,
  SaveRefusal,
} from "@ds/design-system";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@ds/design-system/form";
import { Combobox } from "@ds/design-system/blocks";
import {
  PROJECT_ORGANISATION_NOTE_MAX,
  type CreateEventPartnerRequest,
  type CreateProjectPartnerRequest,
  type EventPartnerAdminDetail,
  type OrganisationAdminDetail,
  type PartnershipLevelList,
  type ProjectPartnerAdminDetail,
  type UpdateEventPartnerRequest,
  type UpdateProjectPartnerRequest,
} from "@ds/schemas";
import { RelationshipEndpointPicker } from "@/components/relationship-endpoint-picker";
import {
  projectOrganisationRefusal,
  type ProjectOrganisationField,
} from "@/lib/project-organisation-refusal";
import { useRelationshipCombobox } from "@/lib/use-relationship-combobox";
import { useRelationshipOccupancy } from "@/lib/use-relationship-occupancy";
import {
  eventPartnersUrl,
  partnershipLevelsUrl,
  projectPartnersUrl,
} from "@/providers/data-provider";

interface Values {
  /** The endpoint chosen on an add: the organisation (project page) or the project (organisation page). */
  endpointId: string;
  roleId: string;
  /** The partnership level — event links only (ADR-0016 design §2.17); "" = none. */
  levelId: string;
  note: string;
  isPrimary: boolean;
}

/** The form field each refusal lands on. */
const FIELD_OF: Record<ProjectOrganisationField, keyof Values> = {
  organisation: "endpointId",
  role: "roleId",
  level: "levelId",
  note: "note",
  investor: "isPrimary",
};

/**
 * The add / edit dialog of a project's organisation (030 EARS-4,
 * `project-organisations` of 030-design §Admin; states list on #3504).
 *
 * One dialog for both acts and both endpoints. On an add the operator picks
 * the other endpoint (a registry `Combobox` of non-retired organisations on the
 * project page; the shared project picker on the organisation page), then a
 * role from THAT organisation's active 032 roles — the role select stays
 * disabled until an organisation is known, because the roles are the
 * organisation's, not a global list. On an edit the endpoints are facts (a
 * link's ends are not patchable); role, note and the «Инвестор проекта» mark
 * change under the row's `If-Match`. A link whose role predates the per-project
 * role (every absorbed link got «Инвестор») is re-roled here; a role the
 * organisation no longer holds stays selectable as the CURRENT value only.
 *
 * Every refusal the operator can fix is shown on its field (see
 * `projectOrganisationRefusal`); a stale edit is the one dialog-level notice,
 * and it offers a reload instead of a retry.
 *
 * The SAME dialog adds and edits an EVENT's partners (`mode="event"`, ADR-0016
 * design §2.17, #4609): the event is the fixed endpoint, the organisation is
 * picked from «Организации» exactly as on the project page, and the link also
 * carries a partnership level. Its copy is read from `eventPartners`.
 */
export function ProjectOrganisationDialog({
  mode,
  fixedId,
  row,
  linkedIds = [],
  onSaved,
  onReload,
}: {
  /** Which endpoint the page stands on. */
  mode: "project" | "partner" | "event";
  /** The id of that fixed endpoint (the project, the organisation or the event). */
  fixedId: string;
  /** Present → edit this link; absent → add a new one. */
  row?: ProjectPartnerAdminDetail | EventPartnerAdminDetail;
  /** Endpoints already linked (any state): an add does not offer them again. */
  linkedIds?: string[];
  onSaved: (toastKey: string) => void;
  /** Re-read the panel — the stale-edit notice's «Обновить». */
  onReload: () => void;
}) {
  const t = useTranslations();
  const isEvent = mode === "event";
  const ns = isEvent ? "eventPartners" : "projectPartners";
  const [open, setOpen] = useState(false);
  const [banner, setBanner] = useState<{ key: string; stale: boolean } | null>(
    null,
  );
  const { mutate, mutation } = useCustomMutation();

  const form = useForm<Values>({
    defaultValues: {
      endpointId: "",
      roleId: row?.roleId ?? "",
      levelId: levelOf(row),
      note: row?.note ?? "",
      isPrimary: row?.isPrimary ?? false,
    },
  });
  const endpointId = form.watch("endpointId");
  const roleId = form.watch("roleId");
  const levelId = form.watch("levelId");
  const note = form.watch("note");
  const isPrimary = form.watch("isPrimary");

  // The owning endpoint (project or event) whose single primary mark is checked.
  const ownerId =
    mode === "partner" ? (row ? ownerIdOf(row) : endpointId) : fixedId;
  const organisationId =
    mode === "partner" ? fixedId : (row?.partnerId ?? endpointId);

  // The role select reads the CHOSEN organisation's 032 detail — its roles are
  // the only valid values (030 EARS-4); nothing is asked before one is chosen.
  const { result: organisation, query: organisationQuery } =
    useOne<OrganisationAdminDetail>({
      resource: "organisations",
      id: organisationId,
      queryOptions: { enabled: open && organisationId.length > 0 },
    });
  const activeRoles = (organisation?.roles ?? []).filter(
    (role) => role.status === "active",
  );
  const keptRole =
    row && !activeRoles.some((role) => role.id === row.roleId)
      ? { id: row.roleId, title: row.roleTitle }
      : null;

  // Who holds the primary mark on the project (event) now — at most one active row.
  const occupancy = useRelationshipOccupancy<
    ProjectPartnerAdminDetail | EventPartnerAdminDetail
  >(
    isEvent
      ? eventPartnersUrl.list({
          eventId: ownerId,
          isPrimary: true,
          status: "active",
          pageSize: 1,
        })
      : projectPartnersUrl.list({
          projectId: ownerId,
          isPrimary: true,
          status: "active",
          pageSize: 1,
        }),
    open && ownerId.length > 0,
  );
  // The partnership levels (event links only), in their book order.
  const { query: levelsQuery } = useCustom<PartnershipLevelList>({
    url: partnershipLevelsUrl.list(),
    method: "get",
    queryOptions: { enabled: open && isEvent },
    errorNotification: false,
  });
  const levels = levelsQuery.data?.data.data ?? [];
  const keptLevel =
    row && "partnershipLevelId" in row && row.partnershipLevelId
      ? levels.some((level) => level.id === row.partnershipLevelId)
        ? null
        : { id: row.partnershipLevelId, title: row.partnershipLevelTitle ?? "" }
      : null;
  const investor =
    occupancy.incumbent && occupancy.incumbent.id !== row?.id
      ? occupancy.incumbent
      : null;

  const prefix = isEvent ? "event-organisation" : "project-organisation";
  const testId = row ? `${prefix}-edit-${row.id}` : `${prefix}-add`;
  const rolesReady =
    organisationId.length > 0 &&
    !organisationQuery.isLoading &&
    !organisationQuery.isError;

  function reset() {
    form.reset({
      endpointId: "",
      roleId: row?.roleId ?? "",
      levelId: levelOf(row),
      note: row?.note ?? "",
      isPrimary: row?.isPrimary ?? false,
    });
    setBanner(null);
  }

  async function refuse(error: unknown, askedInvestor: boolean) {
    const refusal = projectOrganisationRefusal(error, {
      action: row ? "edit" : "create",
      askedInvestor,
      namespace: ns,
    });
    if (refusal.field === null) {
      setBanner({ key: refusal.key, stale: refusal.stale });
      return;
    }
    // On the organisation page the chosen endpoint is a PROJECT: a 404 there is
    // not «организация снята», so it stays a dialog-level sentence.
    if (refusal.field === "organisation" && mode === "partner") {
      setBanner({ key: `${ns}.errors.notFound`, stale: false });
      return;
    }
    let message = t(refusal.key);
    if (refusal.field === "investor") {
      // The refusal names the project's CURRENT investor, read afresh: the one
      // on screen when the dialog opened may not be the one that won.
      const fresh = await occupancy.refetch();
      const holder = fresh.data?.data.data[0];
      message = holder
        ? t(`${ns}.errors.investorTaken`, {
            name: holder.partnerTitle,
          })
        : t(`${ns}.errors.investorTakenUnnamed`);
    }
    form.setError(FIELD_OF[refusal.field], { type: "server", message });
  }

  function submit(values: Values) {
    setBanner(null);
    form.clearErrors();
    const trimmedNote = values.note.trim();
    const nextLevel = values.levelId.length > 0 ? values.levelId : null;
    if (!row && isEvent) {
      const body: CreateEventPartnerRequest = {
        eventId: fixedId,
        partnerId: values.endpointId,
        roleId: values.roleId,
        partnershipLevelId: nextLevel,
        note: trimmedNote.length > 0 ? trimmedNote : null,
        isPrimary: values.isPrimary,
      };
      mutate(
        { url: eventPartnersUrl.collection(), method: "post", values: body },
        {
          onSuccess: () => {
            setOpen(false);
            reset();
            onSaved(`${ns}.toast.linked`);
          },
          onError: (error) => void refuse(error, values.isPrimary),
        },
      );
      return;
    }
    if (!row) {
      const body: CreateProjectPartnerRequest = {
        projectId: mode === "project" ? fixedId : values.endpointId,
        partnerId: mode === "partner" ? fixedId : values.endpointId,
        roleId: values.roleId,
        note: trimmedNote.length > 0 ? trimmedNote : null,
        isPrimary: values.isPrimary,
      };
      mutate(
        { url: projectPartnersUrl.collection(), method: "post", values: body },
        {
          onSuccess: () => {
            setOpen(false);
            reset();
            onSaved("projectPartners.toast.linked");
          },
          onError: (error) => void refuse(error, values.isPrimary),
        },
      );
      return;
    }
    const nextNote = trimmedNote.length > 0 ? trimmedNote : null;
    const body: UpdateProjectPartnerRequest | UpdateEventPartnerRequest = {
      ...(values.roleId !== row.roleId ? { roleId: values.roleId } : {}),
      ...(isEvent && nextLevel !== (levelOf(row) || null)
        ? { partnershipLevelId: nextLevel }
        : {}),
      ...(nextNote !== row.note ? { note: nextNote } : {}),
      ...(values.isPrimary !== row.isPrimary
        ? { isPrimary: values.isPrimary }
        : {}),
    };
    mutate(
      {
        url: (isEvent ? eventPartnersUrl : projectPartnersUrl).row(row.id),
        method: "patch",
        values: body,
        meta: { version: row.version },
      },
      {
        onSuccess: () => {
          setOpen(false);
          onSaved(`${ns}.toast.edited`);
        },
        onError: (error) =>
          void refuse(error, values.isPrimary && !row.isPrimary),
      },
    );
  }

  const unchanged =
    row !== undefined &&
    roleId === row.roleId &&
    levelId === levelOf(row) &&
    (note.trim() || null) === row.note &&
    isPrimary === row.isPrimary;
  const submitDisabled =
    (!row && endpointId.length === 0) || roleId.length === 0 || unchanged;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (mutation.isPending) return;
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant={row ? "outline" : "default"}
          data-testid={testId}
        >
          {row
            ? t(`${ns}.action.edit`)
            : t(`${ns}.action.add.${mode}`)}
        </Button>
      </DialogTrigger>
      <DialogContent data-testid={`${testId}-dialog`}>
        <DialogHeader>
          <DialogTitle>
            {row
              ? t(`${ns}.dialog.editTitle`)
              : t(`${ns}.dialog.addTitle.${mode}`)}
          </DialogTitle>
          <DialogDescription>
            {row
              ? t(`${ns}.dialog.editDescription.${mode}`, {
                  name: mode === "partner" ? ownerTitleOf(row) : row.partnerTitle,
                })
              : t(`${ns}.dialog.addDescription.${mode}`)}
          </DialogDescription>
        </DialogHeader>

        {banner ? (
          <SaveRefusal data-testid={`${testId}-error`}>
            <div className="flex flex-col gap-2">
              <span>{t(banner.key)}</span>
              {banner.stale ? (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid={`${testId}-reload`}
                    onClick={() => {
                      setOpen(false);
                      reset();
                      onReload();
                    }}
                  >
                    {t(`${ns}.action.reload`)}
                  </Button>
                </div>
              ) : null}
            </div>
          </SaveRefusal>
        ) : null}

        <Form {...form}>
          <form
            className="flex flex-col gap-4"
            data-testid={`${testId}-form`}
            noValidate
            onSubmit={form.handleSubmit(submit)}
          >
            {row ? null : mode !== "partner" ? (
              <FormField
                control={form.control}
                name="endpointId"
                render={({ field }) => (
                  <OrganisationField
                    ns={ns}
                    prefix={prefix}
                    value={field.value}
                    excludedIds={linkedIds}
                    onChange={(next) => {
                      field.onChange(next);
                      // The roles belong to the organisation: a new choice
                      // invalidates the role picked for the previous one.
                      form.setValue("roleId", "");
                      form.clearErrors();
                    }}
                  />
                )}
              />
            ) : (
              <FormField
                control={form.control}
                name="endpointId"
                render={({ field }) => (
                  <FormItem>
                    <RelationshipEndpointPicker
                      endpoint="project"
                      excludedIds={linkedIds}
                      value={field.value}
                      onChange={(next) => {
                        field.onChange(next);
                        form.setValue("isPrimary", false);
                        form.clearErrors();
                      }}
                      testIdPrefix="project-organisation-project"
                      copy={{
                        search: t("projectPartners.fields.projectSearch"),
                        searchPlaceholder: t(
                          "projectPartners.fields.projectSearchPlaceholder",
                        ),
                        select: t("projectPartners.fields.project"),
                        selectPlaceholder: t(
                          "projectPartners.fields.projectPlaceholder",
                        ),
                        noOptions: t("projectPartners.fields.noProjectOptions"),
                      }}
                    />
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={form.control}
              name="roleId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor={`${testId}-role`}>
                    {t(`${ns}.fields.role`)}
                  </FormLabel>
                  <FormControl>
                    <NativeSelect
                      id={`${testId}-role`}
                      data-testid={`${testId}-role`}
                      disabled={!rolesReady}
                      {...field}
                    >
                      <option value="">
                        {t(`${ns}.fields.rolePlaceholder`)}
                      </option>
                      {keptRole ? (
                        <option value={keptRole.id}>
                          {t(`${ns}.fields.roleKept`, {
                            title: keptRole.title,
                          })}
                        </option>
                      ) : null}
                      {activeRoles.map((role) => (
                        <option key={role.id} value={role.id}>
                          {role.title}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormControl>
                  <FormMessage data-testid={`${testId}-role-hint`}>
                    {organisationId.length === 0
                      ? t(`${ns}.fields.roleNeedsOrganisation`)
                      : organisationQuery.isLoading
                        ? t("common.loading")
                        : organisationQuery.isError
                          ? t(`${ns}.errors.rolesLoadFailed`)
                          : activeRoles.length === 0
                            ? t(`${ns}.fields.noRoles`)
                            : t(`${ns}.fields.roleHint`)}
                  </FormMessage>
                </FormItem>
              )}
            />

            {isEvent ? (
              <FormField
                control={form.control}
                name="levelId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel htmlFor={`${testId}-level`}>
                      {t(`${ns}.fields.level`)}
                    </FormLabel>
                    <FormControl>
                      <NativeSelect
                        id={`${testId}-level`}
                        data-testid={`${testId}-level`}
                        disabled={levelsQuery.isLoading || levelsQuery.isError}
                        {...field}
                      >
                        <option value="">{t(`${ns}.fields.levelNone`)}</option>
                        {keptLevel ? (
                          <option value={keptLevel.id}>
                            {t(`${ns}.fields.levelKept`, {
                              title: keptLevel.title,
                            })}
                          </option>
                        ) : null}
                        {levels.map((level) => (
                          <option key={level.id} value={level.id}>
                            {level.title}
                          </option>
                        ))}
                      </NativeSelect>
                    </FormControl>
                    <FormMessage data-testid={`${testId}-level-hint`}>
                      {levelsQuery.isError
                        ? t(`${ns}.errors.levelsLoadFailed`)
                        : t(`${ns}.fields.levelHint`)}
                    </FormMessage>
                  </FormItem>
                )}
              />
            ) : null}

            <FormField
              control={form.control}
              name="note"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor={`${testId}-note`}>
                    {t(`${ns}.fields.note`)}
                  </FormLabel>
                  <FormControl>
                    <Textarea
                      id={`${testId}-note`}
                      data-testid={`${testId}-note`}
                      showCounter
                      maxLength={PROJECT_ORGANISATION_NOTE_MAX}
                      formatCounter={(remaining) =>
                        remaining < 0
                          ? t(`${ns}.fields.noteCounterOver`, {
                              count: Math.abs(remaining),
                            })
                          : t(`${ns}.fields.noteCounter`, {
                              count: remaining,
                            })
                      }
                      {...field}
                    />
                  </FormControl>
                  <FormMessage data-testid={`${testId}-note-hint`}>
                    {t(`${ns}.fields.noteHint`)}
                  </FormMessage>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="isPrimary"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Checkbox
                      data-testid={`${testId}-investor`}
                      name={field.name}
                      ref={field.ref}
                      checked={field.value}
                      onBlur={field.onBlur}
                      onChange={(event) => field.onChange(event.target.checked)}
                      // A held mark can only come back 409, so it is not
                      // offered — unless this row is already asking for it, so
                      // the operator can still take the tick off.
                      disabled={
                        ownerId.length === 0 ||
                        occupancy.isFetching ||
                        (investor !== null && !field.value)
                      }
                    >
                      {t(`${ns}.fields.isPrimary`)}
                    </Checkbox>
                  </FormControl>
                  <FormMessage data-testid={`${testId}-investor-hint`}>
                    {investor
                      ? t(`${ns}.fields.investorHeldBy`, {
                          name: investor.partnerTitle,
                        })
                      : occupancy.isError
                        ? t(`${ns}.errors.investorCheckFailed`)
                        : t(`${ns}.fields.investorHint`)}
                  </FormMessage>
                </FormItem>
              )}
            />

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  reset();
                }}
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="submit"
                loading={mutation.isPending}
                disabled={submitDisabled}
                data-testid={`${testId}-submit`}
              >
                {row
                  ? t("common.save")
                  : t(`${ns}.action.add.${mode}`)}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** The registry `Combobox` of non-retired organisations (project page add). */
function OrganisationField({
  ns,
  prefix,
  value,
  excludedIds,
  onChange,
}: {
  ns: "projectPartners" | "eventPartners";
  prefix: string;
  value: string;
  excludedIds: string[];
  onChange: (next: string) => void;
}) {
  const t = useTranslations();
  // The picker keeps its shipped id on the project page; the event page's twin.
  const comboboxId =
    ns === "eventPartners"
      ? "event-partner-link-combobox"
      : "project-partner-link-combobox";
  const picker = useRelationshipCombobox({
    resource: "organisations",
    excludedIds,
    value,
  });
  return (
    <FormItem>
      <FormLabel htmlFor={comboboxId}>
        {t(`${ns}.fields.partner`)}
      </FormLabel>
      <Combobox
        id={comboboxId}
        options={picker.options}
        value={value || null}
        onValueChange={(next) => {
          picker.select(next);
          onChange(next);
        }}
        onSearchChange={picker.search}
        onLoadMore={picker.loadMore}
        hasMore={picker.hasMore}
        loadingMore={picker.loadingMore}
        loadMoreError={picker.loadMoreError}
        loadMoreLabel={t("relationshipEndpointPicker.loadMore")}
        loadingMoreLabel={t("relationshipEndpointPicker.loadingMore")}
        loadMoreErrorLabel={t("relationshipEndpointPicker.retryLoadMore")}
        placeholder={t(`${ns}.fields.partnerPlaceholder`)}
        searchLabel={t(`${ns}.fields.search`)}
        searchPlaceholder={t(`${ns}.fields.searchPlaceholder`)}
        emptyLabel={
          picker.isLoading
            ? t("common.loading")
            : picker.isError
              ? t("relationshipEndpointPicker.loadFailed")
              : t(`${ns}.fields.noOptions`)
        }
        showSearch
        aria-label={t(`${ns}.fields.partner`)}
      />
      <FormMessage data-testid={`${prefix}-add-organisation-hint`} />
    </FormItem>
  );
}

/** The link's partnership level as a select value ("" = none; project links have none). */
function levelOf(
  row: ProjectPartnerAdminDetail | EventPartnerAdminDetail | undefined,
): string {
  return row && "partnershipLevelId" in row
    ? (row.partnershipLevelId ?? "")
    : "";
}

/** The owning endpoint of a link: its project, or its event. */
function ownerIdOf(row: ProjectPartnerAdminDetail | EventPartnerAdminDetail) {
  return "projectId" in row ? row.projectId : row.eventId;
}

function ownerTitleOf(
  row: ProjectPartnerAdminDetail | EventPartnerAdminDetail,
) {
  return "projectTitle" in row ? row.projectTitle : row.eventTitle;
}
