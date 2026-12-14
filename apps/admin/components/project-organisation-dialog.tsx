"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { useCustomMutation, useOne } from "@refinedev/core";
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
  type CreateProjectPartnerRequest,
  type OrganisationAdminDetail,
  type ProjectPartnerAdminDetail,
  type UpdateProjectPartnerRequest,
} from "@ds/schemas";
import { RelationshipEndpointPicker } from "@/components/relationship-endpoint-picker";
import { SaveRefusal } from "@/components/save-refusal";
import {
  projectOrganisationRefusal,
  type ProjectOrganisationField,
} from "@/lib/project-organisation-refusal";
import { useRelationshipCombobox } from "@/lib/use-relationship-combobox";
import { useRelationshipOccupancy } from "@/lib/use-relationship-occupancy";
import { projectPartnersUrl } from "@/providers/data-provider";

interface Values {
  /** The endpoint chosen on an add: the organisation (project page) or the project (organisation page). */
  endpointId: string;
  roleId: string;
  note: string;
  isPrimary: boolean;
}

/** The form field each refusal lands on. */
const FIELD_OF: Record<ProjectOrganisationField, keyof Values> = {
  organisation: "endpointId",
  role: "roleId",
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
  mode: "project" | "partner";
  /** The id of that fixed endpoint (the project, or the organisation). */
  fixedId: string;
  /** Present → edit this link; absent → add a new one. */
  row?: ProjectPartnerAdminDetail;
  /** Endpoints already linked (any state): an add does not offer them again. */
  linkedIds?: string[];
  onSaved: (toastKey: string) => void;
  /** Re-read the panel — the stale-edit notice's «Обновить». */
  onReload: () => void;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [banner, setBanner] = useState<{ key: string; stale: boolean } | null>(
    null,
  );
  const { mutate, mutation } = useCustomMutation();

  const form = useForm<Values>({
    defaultValues: {
      endpointId: "",
      roleId: row?.roleId ?? "",
      note: row?.note ?? "",
      isPrimary: row?.isPrimary ?? false,
    },
  });
  const endpointId = form.watch("endpointId");
  const roleId = form.watch("roleId");
  const note = form.watch("note");
  const isPrimary = form.watch("isPrimary");

  const projectId =
    mode === "project" ? fixedId : (row?.projectId ?? endpointId);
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

  // Who holds «Инвестор проекта» on the project now — at most one active row.
  const occupancy = useRelationshipOccupancy<ProjectPartnerAdminDetail>(
    projectPartnersUrl.list({
      projectId,
      isPrimary: true,
      status: "active",
      pageSize: 1,
    }),
    open && projectId.length > 0,
  );
  const investor =
    occupancy.incumbent && occupancy.incumbent.id !== row?.id
      ? occupancy.incumbent
      : null;

  const testId = row
    ? `project-organisation-edit-${row.id}`
    : "project-organisation-add";
  const rolesReady =
    organisationId.length > 0 &&
    !organisationQuery.isLoading &&
    !organisationQuery.isError;

  function reset() {
    form.reset({
      endpointId: "",
      roleId: row?.roleId ?? "",
      note: row?.note ?? "",
      isPrimary: row?.isPrimary ?? false,
    });
    setBanner(null);
  }

  async function refuse(error: unknown, askedInvestor: boolean) {
    const refusal = projectOrganisationRefusal(error, {
      action: row ? "edit" : "create",
      askedInvestor,
    });
    if (refusal.field === null) {
      setBanner({ key: refusal.key, stale: refusal.stale });
      return;
    }
    // On the organisation page the chosen endpoint is a PROJECT: a 404 there is
    // not «организация снята», so it stays a dialog-level sentence.
    if (refusal.field === "organisation" && mode === "partner") {
      setBanner({ key: "projectPartners.errors.notFound", stale: false });
      return;
    }
    let message = t(refusal.key);
    if (refusal.field === "investor") {
      // The refusal names the project's CURRENT investor, read afresh: the one
      // on screen when the dialog opened may not be the one that won.
      const fresh = await occupancy.refetch();
      const holder = fresh.data?.data.data[0];
      message = holder
        ? t("projectPartners.errors.investorTaken", {
            name: holder.partnerTitle,
          })
        : t("projectPartners.errors.investorTakenUnnamed");
    }
    form.setError(FIELD_OF[refusal.field], { type: "server", message });
  }

  function submit(values: Values) {
    setBanner(null);
    form.clearErrors();
    const trimmedNote = values.note.trim();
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
    const body: UpdateProjectPartnerRequest = {
      ...(values.roleId !== row.roleId ? { roleId: values.roleId } : {}),
      ...(nextNote !== row.note ? { note: nextNote } : {}),
      ...(values.isPrimary !== row.isPrimary
        ? { isPrimary: values.isPrimary }
        : {}),
    };
    mutate(
      {
        url: projectPartnersUrl.row(row.id),
        method: "patch",
        values: body,
        meta: { version: row.version },
      },
      {
        onSuccess: () => {
          setOpen(false);
          onSaved("projectPartners.toast.edited");
        },
        onError: (error) =>
          void refuse(error, values.isPrimary && !row.isPrimary),
      },
    );
  }

  const unchanged =
    row !== undefined &&
    roleId === row.roleId &&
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
            ? t("projectPartners.action.edit")
            : t(`projectPartners.action.add.${mode}`)}
        </Button>
      </DialogTrigger>
      <DialogContent data-testid={`${testId}-dialog`}>
        <DialogHeader>
          <DialogTitle>
            {row
              ? t("projectPartners.dialog.editTitle")
              : t(`projectPartners.dialog.addTitle.${mode}`)}
          </DialogTitle>
          <DialogDescription>
            {row
              ? t(`projectPartners.dialog.editDescription.${mode}`, {
                  name:
                    mode === "project" ? row.partnerTitle : row.projectTitle,
                })
              : t(`projectPartners.dialog.addDescription.${mode}`)}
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
                    {t("projectPartners.action.reload")}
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
            {row ? null : mode === "project" ? (
              <FormField
                control={form.control}
                name="endpointId"
                render={({ field }) => (
                  <OrganisationField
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
                    {t("projectPartners.fields.role")}
                  </FormLabel>
                  <FormControl>
                    <NativeSelect
                      id={`${testId}-role`}
                      data-testid={`${testId}-role`}
                      disabled={!rolesReady}
                      {...field}
                    >
                      <option value="">
                        {t("projectPartners.fields.rolePlaceholder")}
                      </option>
                      {keptRole ? (
                        <option value={keptRole.id}>
                          {t("projectPartners.fields.roleKept", {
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
                      ? t("projectPartners.fields.roleNeedsOrganisation")
                      : organisationQuery.isLoading
                        ? t("common.loading")
                        : organisationQuery.isError
                          ? t("projectPartners.errors.rolesLoadFailed")
                          : activeRoles.length === 0
                            ? t("projectPartners.fields.noRoles")
                            : t("projectPartners.fields.roleHint")}
                  </FormMessage>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="note"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor={`${testId}-note`}>
                    {t("projectPartners.fields.note")}
                  </FormLabel>
                  <FormControl>
                    <Textarea
                      id={`${testId}-note`}
                      data-testid={`${testId}-note`}
                      showCounter
                      maxLength={PROJECT_ORGANISATION_NOTE_MAX}
                      formatCounter={(remaining) =>
                        remaining < 0
                          ? t("projectPartners.fields.noteCounterOver", {
                              count: Math.abs(remaining),
                            })
                          : t("projectPartners.fields.noteCounter", {
                              count: remaining,
                            })
                      }
                      {...field}
                    />
                  </FormControl>
                  <FormMessage data-testid={`${testId}-note-hint`}>
                    {t("projectPartners.fields.noteHint")}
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
                        projectId.length === 0 ||
                        occupancy.isFetching ||
                        (investor !== null && !field.value)
                      }
                    >
                      {t("projectPartners.fields.isPrimary")}
                    </Checkbox>
                  </FormControl>
                  <FormMessage data-testid={`${testId}-investor-hint`}>
                    {investor
                      ? t("projectPartners.fields.investorHeldBy", {
                          name: investor.partnerTitle,
                        })
                      : occupancy.isError
                        ? t("projectPartners.errors.investorCheckFailed")
                        : t("projectPartners.fields.investorHint")}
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
                  : t(`projectPartners.action.add.${mode}`)}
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
  value,
  excludedIds,
  onChange,
}: {
  value: string;
  excludedIds: string[];
  onChange: (next: string) => void;
}) {
  const t = useTranslations();
  const picker = useRelationshipCombobox({
    resource: "organisations",
    excludedIds,
    value,
  });
  return (
    <FormItem>
      <FormLabel htmlFor="project-partner-link-combobox">
        {t("projectPartners.fields.partner")}
      </FormLabel>
      <Combobox
        id="project-partner-link-combobox"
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
        placeholder={t("projectPartners.fields.partnerPlaceholder")}
        searchLabel={t("projectPartners.fields.search")}
        searchPlaceholder={t("projectPartners.fields.searchPlaceholder")}
        emptyLabel={
          picker.isLoading
            ? t("common.loading")
            : picker.isError
              ? t("relationshipEndpointPicker.loadFailed")
              : t("projectPartners.fields.noOptions")
        }
        showSearch
        aria-label={t("projectPartners.fields.partner")}
      />
      <FormMessage data-testid="project-organisation-add-organisation-hint" />
    </FormItem>
  );
}
