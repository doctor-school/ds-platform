"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, Link as DsLink } from "@ds/design-system";
import type { TaxonomyStatus } from "@ds/schemas";
import { LifecycleImpactDialog } from "@/components/lifecycle-impact-dialog";
import { curatedProjects, taxonomyErrorKey } from "@/lib/taxonomy-errors";
import { expertsUrl } from "@/providers/data-provider";

/**
 * The retire / restore half of an expert's «Публикация» tab (012 EARS-13/14
 * §3.1, #1295/#1296): `ProjectLifecycleActions` in the expert's nouns. Only the
 * transition valid from the current state is offered, and both go through the
 * impact dialog.
 *
 * The sole curator of a published project cannot be withdrawn: the refusal
 * lists those projects as links, because the fix is on their pages.
 *
 * No delete wording (§3.1 + EARS-14): the card, its address and its links are
 * retained; a restore brings the same card back as a draft.
 */
export function ExpertLifecycleActions({
  id,
  status,
  version,
  onTransition,
  onOutcome,
}: {
  id: string;
  status: TaxonomyStatus;
  version: number;
  /** Re-read the detail: the version moved, so the next write must assert the new one. */
  onTransition: () => void;
  /** Called when a retire / restore settles, so the host clears the publish notice. */
  onOutcome: () => void;
}) {
  const t = useTranslations();
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [curated, setCurated] = useState<{ id: string; title: string }[]>([]);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);
  const transition = status === "retired" ? "restore" : "retire";
  // A never-published draft is on no public page: its dialog and its notice say
  // it leaves the admin's default lists instead.
  const retiringDraft = status === "draft";

  return (
    <div className="flex flex-col gap-3" data-testid="expert-lifecycle">
      {errorKey ? (
        <Alert variant="danger" data-testid="transition-error">
          <p>{t(errorKey)}</p>
          {curated.length > 0 ? (
            <ul
              className="mt-2 flex list-disc flex-col gap-1 pl-5"
              data-testid="expert-curated-projects"
            >
              {curated.map((project) => (
                <li key={project.id}>
                  <DsLink asChild variant="inline">
                    <Link href={`/projects/${project.id}`}>
                      {project.title}
                    </Link>
                  </DsLink>
                </li>
              ))}
            </ul>
          ) : null}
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
          namespace="experts"
          copyVariant={retiringDraft ? "retireDraft" : undefined}
          impactUrl={expertsUrl.impact(id, transition)}
          confirmUrl={expertsUrl.transition(id, transition)}
          version={version}
          triggerLabel={t(`experts.action.${transition}`)}
          testId={`expert-${transition}`}
          onConfirmed={(toastKey) => {
            setErrorKey(null);
            setCurated([]);
            setNoticeKey(
              retiringDraft ? "experts.toast.retiredDraft" : toastKey,
            );
            onOutcome();
            onTransition();
          }}
          onError={(error, fallbackKey) => {
            setNoticeKey(null);
            setErrorKey(taxonomyErrorKey(error, fallbackKey));
            setCurated(curatedProjects(error));
            onOutcome();
          }}
        />
      </div>
    </div>
  );
}
