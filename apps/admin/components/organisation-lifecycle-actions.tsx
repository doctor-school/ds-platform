"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@ds/design-system";
import type { OrganisationAdminDetail } from "@ds/schemas";
import { LifecycleImpactDialog } from "@/components/lifecycle-impact-dialog";
import { taxonomyErrorKey } from "@/lib/taxonomy-errors";
import { organisationsUrl } from "@/providers/data-provider";

/**
 * The retire / restore half of an organisation's «Публикация» tab (032 EARS-7,
 * EARS-8): `ProjectLifecycleActions` in the organisation's nouns. Only the
 * transition valid from the current state is offered, and both go through the
 * impact dialog, which lists every public page that names the organisation.
 *
 * No delete wording (012 §3.1 + EARS-14): the card, its address, its roles and
 * its links are retained; a restore brings the same card back as a draft.
 */
export function OrganisationLifecycleActions({
  detail,
  onTransition,
  onOutcome,
}: {
  detail: Pick<OrganisationAdminDetail, "id" | "status" | "publicNameVisible">;
  /** Re-read the detail: the version moved, so the next write must assert the new one. */
  onTransition: () => void;
  /** Called when a retire / restore settles, so the host clears the publish notice. */
  onOutcome: () => void;
}) {
  const t = useTranslations();
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);
  const { id, status } = detail;
  const transition = status === "retired" ? "restore" : "retire";
  // A draft is on no public page, and a hidden name is on none either: their
  // dialogs do not say the organisation leaves the pages.
  const retiringDraft = status === "draft";
  const retiringPublished = status === "published";

  return (
    <div className="flex flex-col gap-3" data-testid="organisation-lifecycle">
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
          namespace="organisations"
          copyVariant={
            retiringDraft
              ? "retireDraft"
              : retiringPublished && !detail.publicNameVisible
                ? "retireNameHidden"
                : undefined
          }
          emptyCopyVariant={retiringPublished ? "Published" : undefined}
          impactUrl={organisationsUrl.impact(id, transition)}
          confirmUrl={organisationsUrl.transition(id, transition)}
          triggerLabel={t(`organisations.action.${transition}`)}
          testId={`organisation-${transition}`}
          onConfirmed={(toastKey) => {
            setErrorKey(null);
            setNoticeKey(
              retiringDraft ? "organisations.toast.retiredDraft" : toastKey,
            );
            onOutcome();
            onTransition();
          }}
          onError={(error, fallbackKey) => {
            setNoticeKey(null);
            setErrorKey(taxonomyErrorKey(error, fallbackKey));
            onOutcome();
          }}
          onReread={onTransition}
        />
      </div>
    </div>
  );
}
