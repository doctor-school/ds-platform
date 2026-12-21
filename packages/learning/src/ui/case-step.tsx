"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { LearningStepRead } from "@ds/schemas";
import { Alert, Button, cn, interactiveBase } from "@ds/design-system";

import { createLearningClient } from "../client/index";
import { readForAnother } from "./fact-report";
import { useHydrated } from "./hydrated";
import { LEARNING_UI_COPY as C } from "./learning-ui-copy";
import { FactTrouble, useStepFacts } from "./step-facts";

// 024 EARS-16 — the `clinical-case` step per `design-source/doctor-lesson.dc.html`
// «шаг · клинический случай»: one stage at a time; a question's stage lets the
// doctor on once the server stored the answer, the last one reports `case-end`.

type CaseBodyRead = Extract<LearningStepRead["body"], { type: "clinical-case" }>;
type Answers = Record<string, string>;

const END = "case-end";

const answersOf = (body: CaseBodyRead): Answers =>
  Object.fromEntries(
    body.stages.flatMap((s) => (s.question?.answerOptionId ? [[s.stageId, s.question.answerOptionId]] : [])),
  );

/** After the last answered stage: the review of that answer is not skipped. */
function initialStage(body: CaseBodyRead): number {
  if (body.ended) return 0;
  const last = body.stages.reduce((at, s, i) => (s.question?.answerOptionId ? i : at), -1);
  return Math.min(last + 1, body.stages.length - 1);
}

/**
 * The canvas option row (`mkOpts`): a tap is the answer, so it is a pressed
 * button, not the radio of `test-question.tsx`, where the arrow keys move the
 * choice before it is sent. The DS `Button` is not used, as in `tapButton`
 * there: its variants centre one line of label.
 */
const optionRow = (on: boolean, answered: boolean) =>
  cn(
    interactiveBase,
    "flex min-h-11 w-full items-center gap-3 border-2 border-border px-4 py-2 text-left text-base font-semibold leading-snug disabled:opacity-100",
    on ? "bg-tint text-tint-foreground" : "bg-card text-foreground",
    answered ? "cursor-default" : "cursor-pointer hover:border-primary",
  );

export function CaseBody({
  stepId,
  reader,
  body,
  onChanged,
  preview = false,
}: {
  stepId: string;
  /** EARS-10 — the step read's; undefined only in the preview. */
  reader: string | undefined;
  body: CaseBodyRead;
  onChanged: (changed: readonly unknown[]) => void;
  /** EARS-28 — the admin preview: the same presentation, recording no fact. */
  preview?: boolean;
}) {
  const hydrated = useHydrated();
  const { stages } = body;
  const [at, setAt] = useState(() => initialStage(body));
  const [answers, setAnswers] = useState<Answers>(() => answersOf(body));
  // The tapped option the server has not stored yet.
  const [picked, setPicked] = useState<Answers>({});
  const [ended, setEnded] = useState(body.ended);
  const panel = useRef<HTMLDivElement | null>(null);
  const id = useId();
  const { send, retry, trouble, lost } = useStepFacts(stepId, reader, onChanged);

  // EARS-10 — the first answer stands, so the server's answer is the one shown.
  useEffect(() => {
    setAnswers((cur) => ({ ...cur, ...answersOf(body) }));
    if (body.ended) setEnded(true);
  }, [body]);

  const stage = stages[at]!;
  const last = at === stages.length - 1;
  const stored = answers[stage.stageId] ?? null;
  const chosen = stored ?? picked[stage.stageId] ?? null;

  const show = (to: number) => {
    setAt(to);
    panel.current?.focus();
  };

  const answer = (optionId: string) => {
    if (chosen) return;
    const { stageId } = stage;
    if (preview) {
      setAnswers((cur) => ({ ...cur, [stageId]: optionId }));
      return;
    }
    setPicked((cur) => ({ ...cur, [stageId]: optionId }));
    send(stageId, { kind: "case-answered", data: { stageId, optionId } }, () => {
      setAnswers((cur) => ({ ...cur, [stageId]: optionId }));
      // Another tab may have answered first, and the fact's reply does not say
      // which answer stands: the step's read does.
      void createLearningClient()
        .step(stepId)
        .then((s) => {
          if (readForAnother(s, reader) || s.body.type !== "clinical-case") return;
          const held = answersOf(s.body);
          setAnswers((cur) => ({ ...cur, ...held }));
        })
        .catch(() => undefined);
    });
  };

  const finish = () =>
    preview ? setEnded(true) : send(END, { kind: "case-end", data: {} }, () => setEnded(true));

  return (
    <div className="flex flex-col gap-4">
      <div
        ref={panel}
        role="group"
        aria-labelledby={`${id}-no`}
        tabIndex={-1}
        className="flex flex-col gap-4 outline-none focus-visible:shadow-focus"
      >
        <div id={`${id}-no`} className="text-sm font-bold tabular-nums text-faint">
          {C.caseScreen(at + 1, stages.length)}
        </div>
        <p className="m-0 whitespace-pre-line text-base leading-prose wrap-anywhere">{stage.text}</p>
        {stage.question ? (
          <>
            <div id={`${id}-q`} className="text-base font-extrabold leading-snug wrap-anywhere">
              {stage.question.prompt}
            </div>
            <div role="group" aria-labelledby={`${id}-q`} className="flex flex-col gap-2">
              {stage.question.options.map((o) => {
                const on = chosen === o.optionId;
                return (
                  <button
                    key={o.optionId}
                    type="button"
                    aria-pressed={on}
                    // Not `disabled` once answered: that would drop the focus from the tapped row.
                    aria-disabled={chosen !== null || undefined}
                    disabled={!hydrated}
                    onClick={() => answer(o.optionId)}
                    className={optionRow(on, chosen !== null)}
                  >
                    <span
                      aria-hidden="true"
                      className={cn("size-4 flex-none border-2 border-border", on ? "bg-primary-action" : "bg-background")}
                    />
                    <span className="min-w-0 wrap-anywhere">{o.label}</span>
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
      {stored ? <Alert variant="info">{last ? C.caseStoredLast : C.caseStored}</Alert> : null}
      <FactTrouble
        kind={trouble}
        text={lost === "case-end" ? C.caseEndLost : C.caseAnswerLost}
        onRetry={() => {
          panel.current?.focus();
          retry();
        }}
      />
      {last && ended ? <Alert variant="success">{C.caseEnded}</Alert> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" disabled={!hydrated || at === 0} onClick={() => show(at - 1)}>
          {C.casePrev}
        </Button>
        {/* One element through its three roles: the focus stays on it when the case ends. */}
        <Button
          type="button"
          variant={last && !ended ? "default" : "outline"}
          size="sm"
          disabled={!hydrated || (stage.question !== null && !stored)}
          onClick={() => (!last ? show(at + 1) : ended ? show(0) : finish())}
        >
          {!last ? C.caseNext : ended ? C.caseAgain : C.caseFinish}
        </Button>
      </div>
    </div>
  );
}
