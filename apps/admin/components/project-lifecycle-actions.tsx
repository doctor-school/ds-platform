"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@ds/design-system";
import type { TaxonomyStatus } from "@ds/schemas";
import { LifecycleImpactDialog } from "@/components/lifecycle-impact-dialog";
import { taxonomyErrorKey } from "@/lib/taxonomy-errors";
import { projectsUrl } from "@/providers/data-provider";

/**
 * The retire / restore half of a project's «Публикация» tab (012 EARS-13/14
 * §3.1, 030 EARS-7, #4656). Publish stays with `PublishAction` beside it: it
 * withdraws nothing, so it has nothing to preview.
 *
 * ONLY the transition valid from the CURRENT state is offered: a draft or a
 * published project can be withdrawn, a retired one can only come back.
 * Retiring a published project withdraws every public event, expert and
 * organisation link hanging off it — rows on screens the operator is not
 * looking at — so both go through the impact dialog, and the signed preview
 * token makes the confirmation provably about the list displayed.
 *
 * NO DELETE WORDING (§3.1 + EARS-14): the project, its slug, its links and
 * its results are retained; a restore brings the same row back as a draft.
 */
export function ProjectLifecycleActions({
  id,
  status,
  resultCount,
  version,
  onTransition,
  onOutcome,
}: {
  id: string;
  status: TaxonomyStatus;
  /** A published project without results is on no public page (030 EARS-17). */
  resultCount: number;
  version: number;
  /** Re-read the detail: the version moved, so the next write must assert the new one. */
  onTransition: () => void;
  /**
   * Called when a retire / restore settles (confirmed or refused): the host
   * clears the publish control's notice, so the tab shows one action's
   * outcome at a time (#4656).
   */
  onOutcome: () => void;
}) {
  const t = useTranslations();
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);
  const transition = status === "retired" ? "restore" : "retire";
  // A never-published draft has nothing public to lose: its dialog and its
  // notice say it leaves the admin's default lists, not the public pages.
  const retiringDraft = status === "draft";

  return (
    <div className="flex flex-col gap-3" data-testid="project-lifecycle">
      {errorKey ? (
        <Alert variant="danger" data-testid="transition-error">
          {t(errorKey)}
        </Alert>
      ) : noticeKey ? (
        <Alert variant="success" data-testid="transition-notice">
          {t(noticeKey)}
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <LifecycleImpactDialog
          // Remount on a state change, so the dialog never carries a preview
          // read for the other transition.
          key={transition}
          transition={transition}
          namespace="projects"
          copyVariant={
            retiringDraft
              ? "retireDraft"
              : status === "published" && resultCount === 0
                ? "retireWithoutResults"
                : undefined
          }
          impactUrl={projectsUrl.impact(id, transition)}
          confirmUrl={projectsUrl.transition(id, transition)}
          version={version}
          triggerLabel={t(`projects.action.${transition}`)}
          testId={`project-${transition}`}
          onConfirmed={(toastKey) => {
            setErrorKey(null);
            setNoticeKey(
              retiringDraft ? "projects.toast.retiredDraft" : toastKey,
            );
            onOutcome();
            onTransition();
          }}
          onError={(error, fallbackKey) => {
            setNoticeKey(null);
            setErrorKey(taxonomyErrorKey(error, fallbackKey));
            onOutcome();
          }}
        />
      </div>
    </div>
  );
}
