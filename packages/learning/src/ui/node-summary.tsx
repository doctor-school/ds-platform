"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Button } from "@ds/design-system";

import { createLearningClient } from "../client/index";
import { LEARNING_UI_COPY as C, TEST_OUT_COPY as T } from "./learning-ui-copy";
import type { PathNode } from "./path-view";
import { usePause } from "./use-pause";

// 024 EARS-14 — the summary of the node the doctor selected on the path, per
// `design-source/doctor-course.dc.html` v16: the card on top of the desktop
// aside and the body of the mobile Sheet. On the aside: where the step sits
// («Урок N · модуль M · шаг s из S · статус»), the title, the step's type and
// meta; in the Sheet (its header names the step and where it sits): the
// lesson's steps (canvas `materials`). Then the lesson's completion sentence
// (EARS-17, from the lesson read) or what the club or the document is, a locked
// node's reason, a rule change's
// reason (EARS-24) and the one action
// the node's state allows.

export type SummaryAction = {
  kind: keyof typeof C.summaryActions;
  /** The step route, or the registration door for a guest. */
  href: string;
} | null;

/**
 * The action a selected node offers: a guest → «Открыть» (the sign-up door);
 * a locked node → none (its reason is shown); done → «Повторить», or «Открыть»
 * when it may not be redone (EARS-21); «Вы здесь» → «Продолжить»; any other
 * open step → «Начать».
 */
export function summaryAction(
  node: PathNode,
  signedIn: boolean,
  hrefs: { step: string; register: string },
): SummaryAction {
  if (node.kind !== "step") return null;
  if (!signedIn) return { kind: "guest", href: hrefs.register };
  if (!node.openable) return null;
  if (node.tone === "done") return { kind: node.repeatAllowed ? "repeat" : "read", href: hrefs.step };
  if (node.here) return { kind: "continue", href: hrefs.step };
  return { kind: "start", href: hrefs.step };
}

/** The lesson's completion sentence, read once per selected lesson. */
function useLessonSentence(lessonId: string | null): string | null {
  const [sentence, setSentence] = useState<{ id: string; text: string } | null>(
    null,
  );
  useEffect(() => {
    if (!lessonId) return;
    let live = true;
    createLearningClient()
      .lesson(lessonId)
      .then((read) => {
        if (live) setSentence({ id: lessonId, text: read.lesson.completionSentence });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [lessonId]);
  return sentence && sentence.id === lessonId ? sentence.text : null;
}

/** A row of the lesson's step list: «2 · Тест · Итоговый тест». */
export interface LessonStepRow {
  no: number;
  label: string;
}

/** 024 EARS-24 — «Условия урока изменились» bold, then what changed and what to do now. */
export function StatusReasonAlert({ text }: { text: { title: string; body: string } }) {
  return (
    <Alert variant="info">
      <b>{text.title}</b>
      <br />
      {text.body}
    </Alert>
  );
}

/** 024 EARS-20 — the ways a lesson's summary leads to: its test-out test, and the doctor's own place. */
export interface TestOutLinks {
  test: string;
  /** Null when no step is open. */
  here: { href: string; lessonNumber: number } | null;
}

/**
 * 024 EARS-20 — the test-out in the summary of the lesson's first step (canvas
 * `sum.testOut`, `sum.toPaused`, `sum.toDone`): the offer; WHILE the pause
 * lasts, the last result and the way on in its place; after a pass, the credit.
 */
function TestOutSummary({ node, links, now }: { node: PathNode; links: TestOutLinks; now?: number | undefined }) {
  const paused = usePause(node.testOut?.nextAt, now);
  const lesson = node.lessonNumber ?? 0;
  if (node.testedOut) {
    const { score, threshold, creditedLessons } = node.testedOut;
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-2 border-success bg-success-tint px-4 py-3">
        <Badge variant="success">{T.passedBadge}</Badge>
        <span className="min-w-0 flex-1 basis-48 text-sm font-semibold leading-prose">
          {[T.scoreLine(score, threshold), T.creditedLine(creditedLessons.map((l) => l.number))].filter(Boolean).join(" ")}
        </span>
      </div>
    );
  }
  if (!node.testOut) return null;
  const { lastResult, questionCount, threshold } = node.testOut;
  if (paused !== null && lastResult) {
    return (
      <>
        <Alert variant="warn">
          <b>{T.failedScoreLine(lastResult.score, lastResult.threshold)}</b>
          <br />
          {T.nextAttempt(paused)}
        </Alert>
        {links.here ? (
          <div>
            <Button asChild>
              <a href={links.here.href}>{C.continueTo(links.here.lessonNumber)}</a>
            </Button>
          </div>
        ) : null}
      </>
    );
  }
  return (
    <div className="flex flex-col gap-3 border-t border-hairline pt-3">
      <div className="text-base font-extrabold">{T.title}</div>
      <p className="m-0 text-sm leading-prose text-muted-foreground">{T.intro(lesson, questionCount, threshold)}</p>
      <div>
        <Button asChild variant="secondary">
          <a href={links.test}>{T.start}</a>
        </Button>
      </div>
    </div>
  );
}

export function NodeSummary({
  node,
  action,
  showTitle = true,
  steps,
  testOut,
  now,
}: {
  node: PathNode;
  action: SummaryAction;
  /** false inside the Sheet, whose header already names the node. */
  showTitle?: boolean;
  /** The selected step's lesson, step by step (the Sheet's list). */
  steps?: LessonStepRow[] | undefined;
  /** Where the selected lesson's test-out leads (EARS-20). */
  testOut?: TestOutLinks | undefined;
  /** The server's render instant (ms), see `usePause`. */
  now?: number | undefined;
}) {
  const sentence = useLessonSentence(node.kind === "step" ? node.lessonId : null);
  return (
    <div data-testid="node-summary" className="flex flex-col gap-3">
      {showTitle ? (
        <>
          <div className="text-eyebrow font-extrabold uppercase tracking-eyebrow text-primary-action">
            {node.position ? [node.position, node.status].filter(Boolean).join(" · ") : node.kicker}
          </div>
          <h3 className="m-0 text-lg font-extrabold leading-tight">{node.title}</h3>
          {node.position ? (
            <div className="text-sm font-semibold text-muted-foreground">{node.kicker}</div>
          ) : null}
        </>
      ) : null}
      {steps && steps.length > 0 ? (
        <ol aria-label={C.stepsLabel} className="m-0 flex list-none flex-col border-t border-hairline p-0">
          {steps.map((s) => (
            <li
              key={s.no}
              className="flex items-baseline gap-3 border-b border-hairline py-2 text-sm font-semibold"
            >
              <span className="w-5 flex-none tabular-nums text-faint">{s.no}</span>
              <span>{s.label}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {sentence ? (
        <p className="m-0 text-caption font-semibold leading-prose text-muted-foreground">
          {sentence}
        </p>
      ) : null}
      {node.about ? <p className="m-0 text-sm leading-prose text-muted-foreground">{node.about}</p> : null}
      {node.reason ? <Alert variant="info">{node.reason}</Alert> : null}
      {node.ruleChange ? <StatusReasonAlert text={node.ruleChange} /> : null}
      {action ? (
        <div>
          <Button asChild variant={action.kind === "repeat" || action.kind === "read" ? "secondary" : "default"}>
            <a href={action.href}>{C.summaryActions[action.kind]}</a>
          </Button>
        </div>
      ) : null}
      {testOut ? <TestOutSummary node={node} links={testOut} now={now} /> : null}
    </div>
  );
}
