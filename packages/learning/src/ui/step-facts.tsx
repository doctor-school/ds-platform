"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RecordLearningFactRequest } from "@ds/schemas";
import { Alert, Button } from "@ds/design-system";

import { LearningClientError, newLearningEventId } from "../client/index";
import { reportFact, useReaderGone, type ReaderGone } from "./fact-report";
import { LEARNING_UI_COPY as C } from "./learning-ui-copy";

// 024 EARS-16 / EARS-10 — the facts a card or case step reports: each is kept
// with its own event id until the server took it, so a retry is the same fact.

type ClientFact = Extract<RecordLearningFactRequest, { kind: "card-viewed" | "case-answered" | "case-end" }>;
type FactOf<F> = F extends { kind: infer K; data?: infer D } ? { kind: K; data: NonNullable<D> } : never;
export type StepFact = FactOf<ClientFact>;

interface Entry {
  fact: StepFact;
  eventId: string;
  state: "sending" | "failed" | "step-changed" | "reload";
  /** Failed at least once: the error stays on screen until the retry is through. */
  failed: boolean;
  onStored: (() => void) | undefined;
}

/**
 * What a lost report offers: `retry` after a network error, a 5xx or a 429;
 * the reload after any other refusal, as sending the same fact again cannot
 * change the answer — `step-changed` when the server's code says so, `reload`
 * when the cause is not known. A refusal for another person, or after a
 * sign-out, is the whole screen's (`ReaderGoneAlert`).
 */
export type FactTroubleKind = "retry" | "step-changed" | "reload" | null;

/**
 * Steps that took a fact in this page session. The browser's «Назад» restores
 * the router's cached read, older than these facts, so the screen reads such a
 * step again (`StepScreen`).
 */
const stepsWithFacts = new Set<string>();
export const tookFacts = (stepId: string): boolean => stepsWithFacts.has(stepId);

export const isTransient = (e: unknown): boolean =>
  !(e instanceof LearningClientError) || e.status >= 500 || e.status === 429;

/** The screen's facts fit the step it read, so these codes mean that staff have changed it since. */
const STEP_CHANGED = new Set(["NOT_FOUND", "VALIDATION_FAILED", "LEARNING_STEP_LOCKED", "LEARNING_SERIES_PART_INVALID"]);

export const factTrouble = (e: unknown): NonNullable<FactTroubleKind> =>
  isTransient(e)
    ? "retry"
    : e instanceof LearningClientError && e.code !== null && STEP_CHANGED.has(e.code)
      ? "step-changed"
      : "reload";

/** `reader` is the step read's (EARS-10); undefined only in the staff preview, which reports nothing. */
export function useStepFacts(
  stepId: string,
  reader: string | undefined,
  onChanged: (changed: readonly unknown[]) => void,
) {
  const entries = useRef(new Map<string, Entry>());
  const gone = useRef(false);
  const stored = useRef(new Set<string>());
  const alive = useRef(true);
  const [trouble, setTrouble] = useState<FactTroubleKind>(null);
  // Which report is lost: the screen may have moved on from the one that made it.
  const [lost, setLost] = useState<StepFact["kind"] | null>(null);
  // EARS-10 — nothing of this screen is sent any more, the facts still waiting
  // included; the screen says why.
  useReaderGone(reader, () => {
    gone.current = true;
    entries.current.clear();
    setTrouble(null);
    setLost(null);
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const settle = useCallback(() => {
    const left = [...entries.current.values()];
    const refused = (["step-changed", "reload"] as const).find((kind) => left.some((e) => e.state === kind));
    setTrouble(refused ?? (left.some((e) => e.failed) ? "retry" : null));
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
          if (gone.current) return;
          const kind = factTrouble(e);
          entry.failed = true;
          entry.state = kind === "retry" ? "failed" : kind;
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

function ActionAlert({ text, action, onAction }: { text: string; action: string; onAction: () => void }) {
  return (
    <Alert variant="danger">
      <div className="flex flex-col items-start gap-3">
        <span>{text}</span>
        <Button type="button" variant="outline" size="sm" onClick={onAction}>
          {action}
        </Button>
      </div>
    </Alert>
  );
}

const reload = () => window.location.reload();

/** The visible state of a lost report and its way out; `text` and `onRetry` belong to `retry`. */
export function FactTrouble({ kind, text, onRetry }: { kind: FactTroubleKind; text: string; onRetry: () => void }) {
  if (!kind) return null;
  if (kind === "retry") return <ActionAlert text={text} action={C.resend} onAction={onRetry} />;
  return (
    <ActionAlert
      text={kind === "step-changed" ? C.stepChanged : C.factRefused}
      action={C.reloadPage}
      onAction={reload}
    />
  );
}

/** EARS-10 — the screen's one word on a report refused for another person or after a sign-out. */
export function ReaderGoneAlert({ why }: { why: ReaderGone }) {
  return <ActionAlert text={C.readerGone[why]} action={C.reloadPage} onAction={reload} />;
}
