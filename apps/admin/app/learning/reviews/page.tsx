"use client";

import { Authenticated } from "@refinedev/core";
import { useTranslations } from "next-intl";
import { ReviewModerationScreen } from "@ds/learning/admin";
import { AppShell } from "@/components/app-shell";
import { BackToList } from "@/components/back-to-list";
import { learningAdminTransport } from "@/lib/learning-admin-transport";

/**
 * «Отзывы выпускников» (023 EARS-19, #4021) — the reviews waiting for a
 * decision and, by a filter, the published ones: the shared `@ds/learning/admin` screen over this host's transport.
 */
export default function LearningReviewsPage() {
  const t = useTranslations();
  return (
    <Authenticated key="learning-reviews" redirectOnFail="/login">
      <AppShell>
        <div className="flex flex-col gap-6">
          <BackToList href="/learning" label={t("learning.backToList")} />
          <ReviewModerationScreen transport={learningAdminTransport} />
        </div>
      </AppShell>
    </Authenticated>
  );
}
