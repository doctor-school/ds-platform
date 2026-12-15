"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RecordLearningFactRequest } from "@ds/schemas";
import { Alert, Button } from "@ds/design-system";

import { LearningClientError, newLearningEventId } from "../client/index";
import { readerGone, reportFact } from "./fact-report";
import { LEARNING_UI_COPY as C } from "./learning-ui-copy";

// 024 EARS-16 / EARS-10 — the facts a card or case step reports: each is kept
// with its own event id until the server took it, so a retry is the same fact.

type ClientFact = Extract<RecordLearningFactRequest, { kind: "card-viewed" | "case-answered" | "case-end" }>;
type FactOf<F> = F extends { kind: infer K; data?: infer D } ? { kind: K; data: NonNullable<D> } : never;
export type StepFact = FactOf<ClientFact>;

interface Entry {
  fact: StepFact;
  eventId: string;
  state: "sending" | "failed" | "refused";
  /** Failed at least once: the error stays on screen until the retry is through. */
  failed: boolean;
  onStored: (() => void) | undefined;
}

/**
 * What a lost report offers: `retry` after a network error, a 5xx or a 429;
 * `reload` after any other refusal — the step changed or the session ended,
 * and sending the same fact again cannot change the answer.
 */
export type FactTroubleKind = "retry" | "reload" | null;

/**
 * Steps that took a fact in this page session. The browser's «Назад» restores
 * the router's cached read, older than these facts, so the screen reads such a
 * step again (`StepScreen`).
 */
const stepsWithFacts = new Set<string>();
export const tookFacts = (stepId: string): boolean => stepsWithFacts.has(stepId);

export const isTransient = (e: unknown): boolean =>
  !(e instanceof LearningClientError) || e.status >= 500 || e.status === 429;

/** `reader` is the step read's (EARS-10); undefined only in the staff preview, which reports nothing. */
export function useStepFacts(
  stepId: string,
  reader: string | undefined,
  onChanged: (changed: readonly unknown[]) => void,
) {
  const entries = useRef(new Map<string, Entry>());
  // Another person has signed in: nothing of this screen is sent any more.
  const gone = useRef(false);
  const stored = useRef(new Set<string>());
  const alive = useRef(true);
  const [trouble, setTrouble] = useState<FactTroubleKind>(null);
  // Which report is lost: the screen may have moved on from the one that made it.
  const [lost, setLost] = useState<StepFact["kind"] | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const settle = useCallback(() => {
    const left = [...entries.current.values()];
    setTrouble(left.some((e) => e.state === "refused") ? "reload" : left.some((e) => e.failed) ? "retry" : null);
    setLost(left.find((e) => e.failed)?.fact.kind ?? null);
  }, []);

  const post = useCallback(
    (key: string, entry: Entry) => {
      entry.state = "sending";
      reportFact(reader, {
        eventId: entry.eventId,
        stepId,
        source: "web",
        clientOccurredAt: new Date().toISOString(),
        ...entry.fact,
      } as RecordLearningFactRequest).then(
        (res) => {
          stepsWithFacts.add(stepId);
          entries.current.delete(key);
          stored.current.add(key);
          if (!alive.current) return;
          entry.onStored?.();
          onChanged(res.changed);
          // The way to the server is open again: the facts lost before go too.
          for (const [k, e] of entries.current) if (e.state === "failed") post(k, e);
          settle();
        },
        (e: unknown) => {
          entry.failed = true;
          entry.state = isTransient(e) ? "failed" : "refused";
          if (readerGone(e) === "changed") gone.current = true;
          // The facts still waiting are the previous person's too.
          if (gone.current) entries.current.forEach((x) => (x.state = "refused"));
          if (alive.current) settle();
        },
      );
    },
    [stepId, reader, onChanged, settle],
  );

  /** Report `fact` once under `key`; a second call while it is kept or stored does nothing. */
  const send = useCallback(
    (key: string, fact: StepFact, onStored?: () => void) => {
      if (gone.current) return;
      if (entries.current.has(key) || stored.current.has(key)) return;
      const entry: Entry = { fact, eventId: newLearningEventId(stepId), state: "sending", failed: false, onStored };
      entries.current.set(key, entry);
      post(key, entry);
    },
    [post, stepId],
  );

  const retry = useCallback(() => {
    for (const [k, e] of entries.current) if (e.state === "failed") post(k, e);
  }, [post]);

  return { send, retry, trouble, lost };
}

/** The visible state of a lost report and its way out; `text` and `onRetry` belong to `retry`. */
export function FactTrouble({ kind, text, onRetry }: { kind: FactTroubleKind; text?: string; onRetry?: () => void }) {
  if (!kind) return null;
  return (
    <Alert variant="danger">
      <div className="flex flex-col items-start gap-3">
        <span>{kind === "retry" ? text : C.factRefused}</span>
        {kind === "retry" ? (
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            {C.resend}
          </Button>
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>
            {C.reloadPage}
          </Button>
        )}
      </div>
    </Alert>
  );
}
