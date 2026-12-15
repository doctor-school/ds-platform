"use client";

import { useRef, useState } from "react";
import { Alert, StarRating } from "@ds/design-system";

import { createLearningClient } from "../client/index";
import { useHydrated } from "./hydrated";
import { LEARNING_UI_COPY as C } from "./learning-ui-copy";

// 024 EARS-23 — «Как вам урок?» of `design-source/doctor-lesson.dc.html`: one
// rating of one to five stars per doctor and lesson, a later pick replacing it.

export interface LessonRatingState {
  /** The star on screen: the doctor's latest pick, else the stored one. */
  shown: number | null;
  sending: boolean;
  failed: boolean;
  pick: (stars: number) => void;
}

/**
 * The doctor's rating of the lesson. It outlives the result it is shown in: the
 * test's screen swaps the result for a new attempt and back.
 *
 * The last pick wins: one send at a time, so the answers cannot arrive out of
 * order, and a pick made meanwhile is sent after it. When the last send is
 * refused or fails, the stored rating is back with the error.
 */
export function useLessonRating(
  lessonId: string,
  initial: number | null,
): LessonRatingState {
  const [shown, setShown] = useState(initial);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef(initial);
  const stored = useRef(initial);
  // A send without an answer may still have been stored: then any pick is sent.
  const unsure = useRef(false);
  const inFlight = useRef(false);

  const flush = async () => {
    inFlight.current = true;
    setSending(true);
    let stars = latest.current;
    while (stars !== null && (unsure.current || stars !== stored.current)) {
      try {
        await createLearningClient().rateLesson(lessonId, { stars });
        stored.current = stars;
        unsure.current = false;
      } catch {
        unsure.current = true;
        if (latest.current === stars) {
          latest.current = stored.current;
          setShown(stored.current);
          setFailed(true);
          break;
        }
      }
      stars = latest.current;
    }
    inFlight.current = false;
    setSending(false);
  };

  const pick = (stars: number) => {
    latest.current = stars;
    setShown(stars);
    setFailed(false);
    if (!inFlight.current) void flush();
  };
  return { shown, sending, failed, pick };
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
