"use client";

import { useState } from "react";
import { Alert, StarRating } from "@ds/design-system";

import { createLearningClient } from "../client/index";
import { useHydrated } from "./hydrated";
import { LEARNING_UI_COPY as C } from "./learning-ui-copy";

// 024 EARS-23 — «Как вам урок?» of `design-source/doctor-lesson.dc.html`: one
// rating of one to five stars per doctor and lesson, a later pick replacing it.

export interface LessonRatingState {
  /** The star on screen: the one being sent, else the stored one. */
  shown: number | null;
  sending: boolean;
  failed: boolean;
  pick: (stars: number) => void;
}

/**
 * The doctor's rating of the lesson. It outlives the result it is shown in: the
 * test's screen swaps the result for a new attempt and back. One send at a
 * time; a refused or failed send leaves the stored rating in place.
 */
export function useLessonRating(
  lessonId: string,
  initial: number | null,
): LessonRatingState {
  const [stored, setStored] = useState(initial);
  const [sent, setSent] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const pick = (stars: number) => {
    if (sent !== null) return;
    setFailed(false);
    if (stars === stored) return;
    setSent(stars);
    createLearningClient()
      .rateLesson(lessonId, { stars })
      .then(() => setStored(stars))
      .catch(() => setFailed(true))
      .finally(() => setSent(null));
  };
  return { shown: sent ?? stored, sending: sent !== null, failed, pick };
}

export function LessonRating({ rating }: { rating: LessonRatingState }) {
  const hydrated = useHydrated();
  return (
    <div className="flex flex-col gap-3" data-testid="lesson-rating">
      <div className="text-base font-extrabold">{C.rateLesson}</div>
      <StarRating
        value={rating.shown}
        onPick={rating.pick}
        label={C.ratingLabel}
        starLabel={C.ratingStar}
        busy={rating.sending}
        disabled={!hydrated}
      />
      {rating.failed ? <Alert variant="danger">{C.actionFailed}</Alert> : null}
    </div>
  );
}
