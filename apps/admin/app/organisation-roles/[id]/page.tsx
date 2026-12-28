"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Authenticated, useCustom, useCustomMutation } from "@refinedev/core";
import { useTranslations } from "next-intl";
import {
  Alert,
  Badge,
  Button,
  Link as DsLink,
  SaveRefusal,
} from "@ds/design-system";
import type {
  OrganisationRoleAdminDetail,
  OrganisationRoleAdminList,
  OrganisationRoleStatus,
} from "@ds/schemas";
import { AppShell } from "@/components/app-shell";
import { BackToList } from "@/components/back-to-list";
import { OrganisationRoleForm } from "@/components/organisation-role-form";
import {
  organisationRoleHolders,
  refusedFields,
  taxonomyErrorKey,
} from "@/lib/taxonomy-errors";
import { organisationRolesUrl } from "@/providers/data-provider";

/**
 * One role of the book (032 EARS-3, EARS-4): rename, retire, restore. The book
 * has no `GET :id` — its list is the whole book — so the page reads the role off
 * that list; every write carries the row's version as `If-Match`, and the book
 * is refetched afterwards so the next write asserts the version the server
 * holds. The id and slug never change: every organisation holding the role shows
 * a new title at once.
 *
 * Retire and restore are plain commands, as in the output-kind book. While a
 * draft or published organisation holds the role the API refuses with
 * `409 ORGANISATION_ROLE_IN_USE` and names those organisations — the page lists
 * them as links, so the operator can take the role off their cards and retry.
 */
export default function OrganisationRoleDetailPage() {
  const t = useTranslations();
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  const { result, query } = useCustom<OrganisationRoleAdminList>({
    url: organisationRolesUrl.collection(),
    method: "get",
  });
  // Until the book arrives Refine hands back an EMPTY `{}` as `result.data`,
  // so the rows array is read defensively, as the list page does.
  const role: OrganisationRoleAdminDetail | undefined = (
    result.data?.data ?? []
  ).find((row) => row.id === id);
  const { mutate, mutation } = useCustomMutation();
  const { mutate: transition, mutation: transitioning } = useCustomMutation();
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [refused, setRefused] = useState<string[]>([]);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);
  const [holders, setHolders] = useState<{ id: string; title: string }[]>([]);

  const statusLabels: Record<OrganisationRoleStatus, string> = {
    active: t("organisationRoles.statuses.active"),
    retired: t("organisationRoles.statuses.retired"),
  };

  function reset() {
    setErrorKey(null);
    setRefused([]);
    setNoticeKey(null);
    setHolders([]);
  }

  return (
    <Authenticated key="organisation-roles-detail" redirectOnFail="/login">
      <AppShell>
        <div className="mb-4">
          <BackToList
            href="/organisation-roles"
            label={t("organisationRoles.backToList")}
          />
        </div>

        {query.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : !role ? (
          <Alert variant="danger" data-testid="detail-error">
            {t("organisationRoles.errors.notFound")}
          </Alert>
        ) : (
          <>
            <div
              className="mb-6 flex flex-col items-start gap-3 sm:flex-row sm:items-center"
              data-testid="organisation-role-detail-header"
            >
              <h1
                className="min-w-0 break-words text-xl font-extrabold text-foreground"
                data-testid="organisation-role-heading"
              >
                {role.title}
              </h1>
              <Badge variant="label" data-testid="organisation-role-status">
                {statusLabels[role.status]}
              </Badge>
            </div>
            <p
              className="mb-4 text-sm text-muted-foreground"
              data-testid="organisation-role-holders"
            >
              {t("organisationRoles.holders", {
                count: role.organisationCount,
              })}
            </p>

            {errorKey ? (
              <SaveRefusal className="mb-4" data-testid="update-error">
                <p>{t(errorKey)}</p>
                {holders.length > 0 ? (
                  <ul
                    className="mt-2 flex list-disc flex-col gap-1 pl-5"
                    data-testid="organisation-role-refused-holders"
                  >
                    {holders.map((holder) => (
                      <li key={holder.id}>
                        <DsLink asChild variant="inline">
                          <Link href={`/organisations/${holder.id}`}>
                            {holder.title}
                          </Link>
                        </DsLink>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </SaveRefusal>
            ) : noticeKey ? (
              <Alert
                variant="success"
                className="mb-4"
                data-testid="update-saved"
              >
                {t(noticeKey)}
              </Alert>
            ) : null}

            <OrganisationRoleForm
              key={role.version}
              detail={role}
              submitLabel={t("common.save")}
              submitting={mutation.isPending}
              refused={refused}
              onSubmit={(values) => {
                reset();
                mutate(
                  {
                    url: organisationRolesUrl.row(role.id),
                    method: "patch",
                    values,
                    meta: { version: role.version },
                  },
                  {
                    onSuccess: () => {
                      setNoticeKey("organisationRoles.savedNotice");
                      void query.refetch();
                    },
                    onError: (error) => {
                      const fields = refusedFields(error);
                      setRefused(fields);
                      setErrorKey(
                        fields.includes("title")
                          ? null
                          : taxonomyErrorKey(
                              error,
                              "organisationRoles.errors.updateFailed",
                            ),
                      );
                    },
                  },
                );
              }}
            />

            <section
              className="mt-6 flex flex-col gap-3 border-2 border-hairline bg-card p-6"
              data-testid="organisation-role-lifecycle"
            >
              <p className="text-sm text-muted-foreground">
                {role.status === "active"
                  ? t("organisationRoles.lifecycle.retireHint")
                  : t("organisationRoles.lifecycle.retiredNote")}
              </p>
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={transitioning.isPending}
                  loading={transitioning.isPending}
                  data-testid={
                    role.status === "active"
                      ? "organisation-role-retire"
                      : "organisation-role-restore"
                  }
                  onClick={() => {
                    const verb =
                      role.status === "active" ? "retire" : "restore";
                    reset();
                    transition(
                      {
                        url: organisationRolesUrl.transition(role.id, verb),
                        method: "post",
                        // An empty object: a command POST with a JSON
                        // content-type and NO body is refused by Fastify.
                        values: {},
                        meta: { version: role.version },
                      },
                      {
                        onSuccess: () => {
                          setNoticeKey(
                            verb === "retire"
                              ? "organisationRoles.lifecycle.retired"
                              : "organisationRoles.lifecycle.restored",
                          );
                          void query.refetch();
                        },
                        onError: (error) => {
                          setHolders(organisationRoleHolders(error));
                          setErrorKey(
                            // The one field a transition can be refused on: an
                            // active role has taken the title meanwhile.
                            refusedFields(error).includes("title")
                              ? "organisationRoles.errors.restoreTitleTaken"
                              : taxonomyErrorKey(
                                  error,
                                  verb === "retire"
                                    ? "organisationRoles.errors.retireFailed"
                                    : "organisationRoles.errors.restoreFailed",
                                ),
                          );
                        },
                      },
                    );
                  }}
                >
                  {role.status === "active"
                    ? t("organisationRoles.lifecycle.retire")
                    : t("organisationRoles.lifecycle.restore")}
                </Button>
              </div>
            </section>
          </>
        )}
      </AppShell>
    </Authenticated>
  );
}
