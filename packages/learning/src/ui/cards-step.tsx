"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { LearningStepRead } from "@ds/schemas";
import { Button } from "@ds/design-system";

import { createLearningClient } from "../client/index";
import { readForAnother } from "./fact-report";
import { useHydrated } from "./hydrated";
import { LEARNING_UI_COPY as C } from "./learning-ui-copy";
import { REPORT_RETRY_FIRST_MS, REPORT_RETRY_MAX_MS } from "./position-reporter";
import { FactTrouble, isTransient, useStepFacts } from "./step-facts";

// 024 EARS-16 — the `microlearning` step per `design-source/doctor-lesson.dc.html`
// «шаг · микрообучение»: one card at a time, a shown card is a `card-viewed` fact.

type CardsBodyRead = Extract<LearningStepRead["body"], { type: "microlearning" }>;

const imagesOf = (body: CardsBodyRead) => new Map(body.cards.map((c) => [c.cardId, c.image]));

export function CardsBody({
  stepId,
  reader,
  body,
  onChanged,
}: {
  stepId: string;
  /** EARS-10 — the step read's; undefined only in the staff preview. */
  reader: string | undefined;
  body: CardsBodyRead;
  onChanged: (changed: readonly unknown[]) => void;
}) {
  const hydrated = useHydrated();
  const { cards } = body;
  // The first card not yet viewed; a step viewed through opens for re-reading.
  const [at, setAt] = useState(() => Math.max(0, cards.findIndex((c) => !c.viewed)));
  const [images, setImages] = useState(() => imagesOf(body));
  const reread = useRef(false);
  const panel = useRef<HTMLDivElement | null>(null);
  const heading = useId();
  const { send, retry, trouble } = useStepFacts(stepId, reader, onChanged);

  const index = Math.min(at, cards.length - 1);
  const card = cards[index]!;
  const { cardId, viewed } = card;
  useEffect(() => {
    if (!viewed) send(cardId, { kind: "card-viewed", data: { cardId } });
  }, [cardId, viewed, send]);

  const show = (to: number) => {
    setAt(to);
    panel.current?.focus();
  };

  // EARS-22 — the signed URLs outlive no long reading: a failed illustration
  // takes fresh ones, once until an image loads again. A read that did not get
  // through goes again after a growing pause; a refused one only with the next
  // failed illustration.
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backoff = useRef(REPORT_RETRY_FIRST_MS);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      reread.current = false;
    };
  }, []);
  const readImages = () => {
    void createLearningClient()
      .step(stepId)
      .then((s) => {
        backoff.current = REPORT_RETRY_FIRST_MS;
        if (!alive.current || readForAnother(s, reader)) return;
        if (s.body.type === "microlearning") setImages(imagesOf(s.body));
      })
      .catch((e: unknown) => {
        if (!alive.current) return;
        if (!isTransient(e)) {
          reread.current = false;
          return;
        }
        const wait = backoff.current;
        backoff.current = Math.min(wait * 2, REPORT_RETRY_MAX_MS);
        timer.current = setTimeout(() => {
          timer.current = null;
          readImages();
        }, wait);
      });
  };
  const renewImages = () => {
    if (reread.current) return;
    reread.current = true;
    readImages();
  };

  const image = images.get(cardId) ?? null;
  return (
    <div className="flex flex-col gap-4">
      <div
        ref={panel}
        role="group"
        aria-labelledby={`${heading}-no ${heading}-title`}
        tabIndex={-1}
        className="flex min-h-56 flex-col justify-center gap-3 border-2 border-border bg-tint p-6 text-tint-foreground outline-none focus-visible:shadow-focus md:p-8"
      >
        <div id={`${heading}-no`} className="text-eyebrow font-extrabold uppercase tracking-eyebrow">
          {C.card(index + 1, cards.length)}
        </div>
        <div id={`${heading}-title`} className="text-2xl font-extrabold leading-tight tracking-heading wrap-anywhere">
          {card.title}
        </div>
        {card.text ? (
          <p className="m-0 max-w-xl whitespace-pre-line text-base leading-prose text-foreground wrap-anywhere">{card.text}</p>
        ) : null}
        {image ? (
          // The frame is a wrapper: a border on the picture counts into its ratio and leaves a strip beside it.
          <div className="w-full max-w-xl border-2 border-border bg-section">
            {/* A plain <img>, not next/image: a short-lived signed media URL, as in `test-question.tsx`. */}
            <img
              key={cardId}
              src={image.url}
              alt={image.alt}
              onLoad={() => {
                // Another card's picture may load while a read is still due.
                if (timer.current === null) reread.current = false;
              }}
              onError={renewImages}
              className="block aspect-video w-full object-contain"
            />
          </div>
        ) : null}
      </div>
      <FactTrouble
        kind={trouble}
        text={C.cardLost}
        onRetry={() => {
          panel.current?.focus();
          retry();
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hydrated || index === 0}
          onClick={() => show(index - 1)}
        >
          {C.cardPrev}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hydrated || index === cards.length - 1}
          onClick={() => show(index + 1)}
        >
          {C.cardNext}
        </Button>
      </div>
    </div>
  );
}
