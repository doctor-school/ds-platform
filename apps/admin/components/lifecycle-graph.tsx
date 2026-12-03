"use client";

import { useTranslations } from "next-intl";
import { LifecycleStepper } from "@ds/design-system/blocks";
import type { EventAdminDetail } from "@ds/schemas";
import { lifecycleHintKey, lifecycleSteps } from "@/lib/lifecycle";

/**
 * 007 EARS-15 (#1749, #1750) — the event's own lifecycle machine as a graph
 * (past states done, the current one emphasised, the rest muted), every state
 * carrying its own sentence on who sees the event in it and where. A thin admin
 * projection of the shared `LifecycleStepper` block: the order and the sentence
 * keys come from `lib/lifecycle` (the one edge table), the copy from the catalog.
 * A cancelled event's graph runs up to the state it left, then «Отменено» as
 * the current, last step (EARS-18).
 */
export function LifecycleGraph({ detail }: { detail: EventAdminDetail }) {
  const t = useTranslations();
  // 007 EARS-18 — a cancelled event's graph ends on «Отменено» after the state
  // it left; every other event keeps the main line.
  const graph = lifecycleSteps(
    detail.origin,
    detail.state === "cancelled" ? detail.cancellation?.from : null,
  );
  return (
    <LifecycleStepper
      data-testid="lifecycle-graph"
      label={t("events.lifecycle.graph")}
      variant={graph.variant}
      steps={graph.steps.map((step) => ({
        key: step.key,
        label: t(step.labelKey),
        description: t(lifecycleHintKey(detail.origin, step.key)),
      }))}
      currentKey={detail.state}
    />
  );
}
