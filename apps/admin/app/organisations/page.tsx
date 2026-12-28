"use client";

import { useState } from "react";
import { Authenticated, useCustom, useList } from "@refinedev/core";
import { useTranslations } from "next-intl";
import { Label, NativeSelect } from "@ds/design-system";
import type { DataTableColumn } from "@ds/design-system/blocks";
import type {
  OrganisationAdminListItem,
  OrganisationRoleAdminList,
  OrganisationRoleRef,
  TaxonomyStatus,
} from "@ds/schemas";
import { AppShell } from "@/components/app-shell";
import {
  ADMIN_DATA_LIST_INITIAL_QUERY,
  AdminDataList,
  type AdminDataListQueryState,
} from "@/components/admin-data-list";
import { StatusChip } from "@/components/status-chip";
import { filterableRoles, rolesBookReady } from "@/lib/organisation-roles";
import { organisationRolesUrl } from "@/providers/data-provider";

/**
 * «Организации» (032 EARS-1, EARS-9, EARS-14; `org-list` of 032-design §UI composition)
 * — the 012 partner list on the same #1578 block tier (`AdminDataList`,
 * `admin-list-block-tier-v1`): instant search by name, the role and the status
 * facets as removable chips with one «Сбросить всё», an honest pager, the row as
 * the control that opens the full-page form.
 *
 * Columns are the spec's four: «Название», «Роли», «Статус», «Обновлено».
 */
export default function OrganisationsListPage() {
  const t = useTranslations();
  const [query, setQuery] = useState<AdminDataListQueryState>(
    ADMIN_DATA_LIST_INITIAL_QUERY,
  );
  const [roleId, setRoleId] = useState("");
  const pickRole = (next: string) => {
    setRoleId(next);
    setQuery((current) => ({ ...current, page: 1 }));
  };
  const { result: rolesResult, query: rolesQuery } =
    useCustom<OrganisationRoleAdminList>({
      url: organisationRolesUrl.collection(),
      method: "get",
    });
  const roleBook = rolesResult.data?.data ?? [];
  const pickedRole = roleBook.find((role) => role.id === roleId);
  const { result, query: request } = useList<OrganisationAdminListItem>({
    resource: "organisations",
    pagination: { currentPage: query.page, pageSize: query.pageSize },
    filters: [
      { field: "q", operator: "contains", value: query.q },
      { field: "status", operator: "eq", value: query.status },
      { field: "includeRetired", operator: "eq", value: query.includeRetired },
      { field: "roleId", operator: "eq", value: roleId },
    ],
  });

  const statusLabels: Record<TaxonomyStatus, string> = {
    draft: t("organisations.statuses.draft"),
    published: t("organisations.statuses.published"),
    retired: t("organisations.statuses.retired"),
  };

  const roleLabel = (role: OrganisationRoleRef) =>
    role.status === "retired"
      ? t("organisations.fields.roleRetired", { title: role.title })
      : role.title;

  const roleLine = (row: OrganisationAdminListItem) =>
    row.roles.length > 0
      ? row.roles.map((role) => role.title).join(", ")
      : t("organisations.noRoles");

  const columns: DataTableColumn<OrganisationAdminListItem>[] = [
    {
      key: "roles",
      header: t("organisations.columns.roles"),
      width: "30%",
      overflow: "wrap",
      fullValue: roleLine,
      render: (row) => (
        <span className="text-muted-foreground">{roleLine(row)}</span>
      ),
    },
    {
      key: "status",
      header: t("organisations.columns.status"),
      width: "18%",
      overflow: "wrap",
      render: (row) => (
        <StatusChip status={row.status} label={statusLabels[row.status]} />
      ),
    },
    {
      key: "updatedAt",
      header: t("organisations.columns.updatedAt"),
      width: "16%",
      fullValue: (row) => new Date(row.updatedAt).toLocaleDateString("ru-RU"),
      render: (row) => (
        <span className="text-muted-foreground">
          {new Date(row.updatedAt).toLocaleDateString("ru-RU")}
        </span>
      ),
    },
  ];

  return (
    <Authenticated key="organisations-list" redirectOnFail="/login">
      <AppShell>
        <AdminDataList<OrganisationAdminListItem>
          title={t("organisations.listTitle")}
          description={t("organisations.listDescription")}
          createHref="/organisations/create"
          createLabel={t("organisations.createButton")}
          statusLabels={statusLabels}
          caption={t("organisations.tableCaption")}
          extraFilters={
            <div className="flex flex-col gap-1.5 sm:w-56">
              <Label htmlFor="organisations-role">
                {t("organisations.filters.role")}
              </Label>
              <NativeSelect
                id="organisations-role"
                value={roleId}
                disabled={!rolesBookReady(rolesQuery)}
                data-testid="organisations-role-filter"
                onChange={(event) => pickRole(event.target.value)}
              >
                <option value="">{t("organisations.filters.roleAny")}</option>
                {filterableRoles(roleBook).map((role) => (
                  <option key={role.id} value={role.id}>
                    {roleLabel(role)}
                  </option>
                ))}
              </NativeSelect>
            </div>
          }
          extraApplied={
            pickedRole
              ? [
                  {
                    id: "roleId",
                    label: roleLabel(pickedRole),
                    onRemove: () => pickRole(""),
                  },
                ]
              : []
          }
          onResetExtra={() => setRoleId("")}
          record={{
            header: t("organisations.columns.title"),
            width: "36%",
            title: (row) => (
              <span data-testid={`row-${row.id}`}>{row.title}</span>
            ),
            context: (row) => row.websiteUrl ?? t("organisations.noWebsite"),
            label: (row) => row.title,
          }}
          columns={columns}
          rows={(result.data ?? []) as OrganisationAdminListItem[]}
          getRowKey={(row) => row.id}
          total={result.total ?? 0}
          isLoading={request.isLoading}
          error={request.isError ? t("organisations.errors.loadFailed") : null}
          query={query}
          onQueryChange={setQuery}
          rowHref={(row) => `/organisations/${row.id}`}
          emptyTitle={t("organisations.empty")}
          emptyDescription={t("organisations.emptyDescription")}
          testId="organisations"
        />
      </AppShell>
    </Authenticated>
  );
}
