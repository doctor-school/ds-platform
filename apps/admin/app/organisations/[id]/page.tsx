"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { Authenticated, useOne, useUpdate } from "@refinedev/core";
import { useTranslations } from "next-intl";
import {
  Alert,
  Badge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  SaveRefusal,
} from "@ds/design-system";
import type { OrganisationAdminDetail, TaxonomyStatus } from "@ds/schemas";
import { AppShell } from "@/components/app-shell";
import { BackToList } from "@/components/back-to-list";
import { OrganisationForm } from "@/components/organisation-form";
import { OrganisationLifecycleActions } from "@/components/organisation-lifecycle-actions";
import { ProjectPartnersPanel } from "@/components/project-partners-panel";
import { PublishAction } from "@/components/publish-action";
import {
  publishBlockers,
  refusedFields,
  taxonomyErrorKey,
} from "@/lib/taxonomy-errors";
import {
  organisationsUrl,
  type UpdateOrganisationVars,
} from "@/providers/data-provider";

/**
 * Organisation detail / edit (032 EARS-1, EARS-2; 012 EARS-4 before it) in the Stage-A composition-B tabbed layout
 * (#1282, owner pick 2026-08-17) — the same shell the expert and direction details
 * mount.
 *
 * Every save carries the row's `version` as `If-Match`, and the detail is
 * refetched afterwards, so the next edit asserts the version the server actually
 * holds rather than the one this page was first rendered from.
 *
 * An emptied website box is sent as an explicit `null` (not omitted): here the
 * operator IS making a decision — «у этой организации нет сайта» — and PATCH
 * omission means «unchanged», which would silently keep the old address. The
 * same holds for an emptied description, and the role set is always sent whole
 * (present replaces the set, EARS-2).
 *
 * «Публикация» (032 EARS-6, EARS-7, EARS-8): a publish refused for want of an
 * active role names it and opens the form at the roles, and a save that would
 * leave a published organisation without one is marked there too; retire and
 * restore go through the lifecycle-impact dialog.
 */
export default function OrganisationDetailPage() {
  const t = useTranslations();
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  const { result: detail, query } = useOne<OrganisationAdminDetail>({
    resource: "organisations",
    id,
  });
  const { mutate: update, mutation } = useUpdate();
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [refused, setRefused] = useState<string[]>([]);
  // 032 EARS-6 — the publish requirements the last refusal named.
  const [unmet, setUnmet] = useState<string[]>([]);
  // Controlled, so a refused publish can open the form on the missing roles.
  const [tab, setTab] = useState("main");
  // One outcome at a time on the tab: each half remounts when the other acts.
  const [publishEpoch, setPublishEpoch] = useState(0);
  const [lifecycleEpoch, setLifecycleEpoch] = useState(0);

  const statusLabels: Record<TaxonomyStatus, string> = {
    draft: t("organisations.statuses.draft"),
    published: t("organisations.statuses.published"),
    retired: t("organisations.statuses.retired"),
  };

  return (
    <Authenticated key="organisations-detail" redirectOnFail="/login">
      <AppShell>
        <div className="mb-4">
          <BackToList
            href="/organisations"
            label={t("organisations.backToList")}
          />
        </div>

        {query.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : !detail ? (
          <Alert variant="danger" data-testid="detail-error">
            {t("organisations.errors.loadFailed")}
          </Alert>
        ) : (
          <>
            {/* The heading and the status badge stack below `sm` so a long
                title and the badge never compete for the same line at a phone
                width (#1674, adopting the #1399/#1387 detail-header pattern). */}
            <div
              className="mb-6 flex flex-col items-start gap-3 sm:flex-row sm:items-center"
              data-testid="organisation-detail-header"
            >
              <h1
                className="min-w-0 break-words text-xl font-extrabold text-foreground"
                data-testid="organisation-heading"
              >
                {detail.title}
              </h1>
              <Badge variant="label" data-testid="organisation-status">
                {statusLabels[detail.status]}
              </Badge>
            </div>

            {errorKey ? (
              <SaveRefusal className="mb-4" data-testid="update-error">
                {t(errorKey)}
              </SaveRefusal>
            ) : saved ? (
              <Alert
                variant="success"
                className="mb-4"
                data-testid="update-saved"
              >
                {t("organisations.savedNotice")}
              </Alert>
            ) : null}

            <Tabs
              value={tab}
              onValueChange={(next) => {
                setUnmet([]);
                setTab(next);
              }}
            >
              <TabsList>
                <TabsTrigger value="main" data-testid="tab-main">
                  {t("organisations.tabs.main")}
                </TabsTrigger>
                <TabsTrigger value="projects" data-testid="tab-projects">
                  {t("organisations.tabs.projects")}
                </TabsTrigger>
                <TabsTrigger value="publish" data-testid="tab-publish">
                  {t("organisations.tabs.publish")}
                </TabsTrigger>
              </TabsList>
              <TabsContent value="main">
                <OrganisationForm
                  key={detail.version}
                  detail={detail}
                  refused={refused}
                  unmet={unmet}
                  submitLabel={t("common.save")}
                  submitting={mutation.isPending}
                  onSubmit={(values) => {
                    setErrorKey(null);
                    setSaved(false);
                    setRefused([]);
                    setUnmet([]);
                    const vars: UpdateOrganisationVars = {
                      title: values.title,
                      websiteUrl: values.websiteUrl || null,
                      description: values.description || null,
                      roleIds: values.roleIds,
                      publicNameVisible: values.publicNameVisible,
                      publicLogoVisible: values.publicLogoVisible,
                      catalogueHidden: values.catalogueHidden,
                      ...(values.removeLogo && !values.logo
                        ? { mediaAction: "clear" as const }
                        : {}),
                      logo: values.logo,
                      version: detail.version,
                    };
                    update(
                      {
                        resource: "organisations",
                        id: detail.id,
                        values: vars,
                      },
                      {
                        onSuccess: () => {
                          setSaved(true);
                          void query.refetch();
                        },
                        onError: (error) => {
                          setRefused(refusedFields(error));
                          setUnmet(publishBlockers(error));
                          setErrorKey(
                            taxonomyErrorKey(
                              error,
                              "organisations.errors.updateFailed",
                            ),
                          );
                        },
                      },
                    );
                  }}
                />
              </TabsContent>

              {/* «Проекты» (012 EARS-22) — reverse authoring through the same
                  ProjectPartnersPanel and canonical relationship command. */}
              <TabsContent value="projects">
                <ProjectPartnersPanel mode="partner" entityId={detail.id} />
              </TabsContent>

              {/* «Публикация» (032 EARS-6…EARS-8): the publish command, then
                  retire / restore behind the lifecycle-impact preview. */}
              <TabsContent value="publish">
                <div className="flex flex-col gap-6">
                  <PublishAction
                    key={`publish-${publishEpoch}`}
                    namespace="organisations"
                    id={detail.id}
                    status={detail.status}
                    version={detail.version}
                    publishUrl={organisationsUrl.publish}
                    onPublished={() => void query.refetch()}
                    onAttempt={() => setLifecycleEpoch((n) => n + 1)}
                    onOpenBlocker={(item) => {
                      setUnmet([item]);
                      setTab("main");
                    }}
                  />
                  <OrganisationLifecycleActions
                    key={`lifecycle-${lifecycleEpoch}`}
                    detail={detail}
                    onTransition={() => void query.refetch()}
                    onOutcome={() => setPublishEpoch((n) => n + 1)}
                  />
                </div>
              </TabsContent>
            </Tabs>
          </>
        )}
      </AppShell>
    </Authenticated>
  );
}
