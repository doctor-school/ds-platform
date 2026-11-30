"use client";

import { useTranslations } from "next-intl";
import { LifecycleStepper } from "@ds/design-system/blocks";
import type { EventAdminDetail } from "@ds/schemas";
import { lifecycleHintKey, lifecycleSteps } from "@/lib/lifecycle";

/**
 * 007 EARS-15 (#1749, #1750) — the event's own lifecycle machine as a graph
 * (past states done, the current one emphasised, the rest muted) with one
 * sentence on who sees the event right now and where. A thin admin projection
 * of the shared `LifecycleStepper` block: the order and the hint key come from
 * `lib/lifecycle` (the one edge table), the copy from the catalog.
 */
export function LifecycleGraph({ detail }: { detail: EventAdminDetail }) {
  const t = useTranslations();
  const graph = lifecycleSteps(detail.origin);
  return (
    <LifecycleStepper
      data-testid="lifecycle-graph"
      label={t("events.lifecycle.graph")}
      variant={graph.variant}
      steps={graph.steps.map((step) => ({
        key: step.key,
        label: t(step.labelKey),
      }))}
      currentKey={detail.state}
      hint={t(lifecycleHintKey(detail.origin, detail.state))}
    />
  );
}
