import type { LearningLessonEvent } from "@ds/schemas";
import { Badge } from "@ds/design-system";

import { LEARNING_UI_COPY as C } from "./learning-ui-copy";

type EventMarkKind = keyof typeof C.event.mark;

/**
 * 024 EARS-64 — how a reader stands with a required event: its mark and which
 * sentence says what it means for the course. One reading for the path and the
 * step screen; an optional event, and one whose requirement another event of
 * the lesson met, have neither.
 */
export function requiredEventView(
  event: LearningLessonEvent,
  signedIn: boolean,
): { mark: EventMarkKind | null; note: keyof typeof C.event.note | null } {
  if (event.participation !== "required" || event.attendance === "met-by-other") return { mark: null, note: null };
  const cancelled = event.card.state === "cancelled";
  if (event.attendance === "recorded") return { mark: cancelled ? null : "done", note: "met" };
  // `recorded` is also the feed card's state of any event that has passed.
  if (signedIn && event.card.state === "recorded") return { mark: "missed", note: "missed" };
  if (event.hasSubstitute) return { mark: null, note: null };
  return { mark: "must", note: cancelled && event.awaitingReplacement ? "awaiting" : "must" };
}

export function EventMark({ mark }: { mark: EventMarkKind }) {
  if (mark === "must") return <Badge>{C.event.mark.must}</Badge>;
  if (mark === "done") return <Badge variant="success">{`✓ ${C.event.mark.done}`}</Badge>;
  // The canvas's outlined plate, the twin of «Отменено»: no badge variant is outlined.
  return (
    <span className="border-2 border-border bg-card px-2 py-1 text-eyebrow font-extrabold uppercase tracking-micro text-foreground">
      {C.event.mark.missed}
    </span>
  );
}
