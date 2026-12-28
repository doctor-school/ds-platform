"use client";

import { useState, type ReactNode } from "react";
import type { LearningAnswerValue, LearningAttempt, SubmitLearningAttemptRequest } from "@ds/schemas";
import { Alert } from "@ds/design-system";

import { QuestionView, initialAnswer } from "./test-question";

// 024 EARS-18, EARS-20 — one attempt from its start to its result, for a test
// step and for a lesson's test-out test: start (an open attempt comes back),
// one question at a time, the answers sent once in the order served.

export interface AttemptFlowOptions<R> {
  start: () => Promise<LearningAttempt>;
  submit: (attemptId: string, body: SubmitLearningAttemptRequest) => Promise<R>;
  onSubmitted?: (result: R) => void;
  /** A refused start or submit: what to say, and whether the attempt is over (`drop`). */
  onRefused: (e: unknown, at: "start" | "submit") => Promise<{ message: string | null; drop: boolean }>;
  /** A stopped screen starts and submits no attempt. */
  gone?: boolean;
}

export interface AttemptFlow<R> {
  start: () => Promise<void>;
  busy: boolean;
  error: ReactNode;
  /** What the last refusal stopped; null after a start or a submit that went through. */
  refusedAt: "start" | "submit" | null;
  /** The question on screen; null while no attempt runs. */
  question: ReactNode;
  /** The submitted attempt with its result, until the next start. */
  result: { attempt: LearningAttempt; result: R } | null;
}

export function useAttemptFlow<R>({
  start: startAttempt,
  submit: submitAttempt,
  onSubmitted,
  onRefused,
  gone = false,
}: AttemptFlowOptions<R>): AttemptFlow<R> {
  const [attempt, setAttempt] = useState<LearningAttempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, LearningAnswerValue>>({});
  const [q, setQ] = useState(0);
  const [result, setResult] = useState<AttemptFlow<R>["result"]>(null);
  const [pending, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [refusedAt, setRefusedAt] = useState<"start" | "submit" | null>(null);
  const busy = pending || gone;

  const refused = async (e: unknown, at: "start" | "submit") => {
    const r = await onRefused(e, at);
    if (r.drop) {
      setAttempt(null);
      setResult(null);
    }
    setMessage(r.message);
    setRefusedAt(at);
  };

  const start = async () => {
    setBusy(true);
    setMessage(null);
    setRefusedAt(null);
    try {
      setAttempt(await startAttempt());
      setAnswers({});
      setQ(0);
      setResult(null);
    } catch (e) {
      await refused(e, "start");
    } finally {
      setBusy(false);
    }
  };

  const submit = async (all: Record<string, LearningAnswerValue>) => {
    if (!attempt) return;
    setBusy(true);
    setMessage(null);
    setRefusedAt(null);
    try {
      const r = await submitAttempt(attempt.attemptId, {
        // In the order served; a question with no answer is left out (unanswered).
        answers: attempt.questions.flatMap((x) => (all[x.id] ? [{ questionId: x.id, ...all[x.id] }] : [])),
      });
      setResult({ attempt, result: r });
      setAttempt(null);
      onSubmitted?.(r);
    } catch (e) {
      await refused(e, "submit");
    } finally {
      setBusy(false);
    }
  };

  const error = message ? <Alert variant="danger">{message}</Alert> : null;
  const question = attempt?.questions[q];
  const current = question ? (answers[question.id] ?? initialAnswer(question)) : undefined;
  return {
    start,
    busy,
    error,
    refusedAt,
    result,
    question:
      attempt && question ? (
        <QuestionView
          // A new question mounts fresh controls (the match selection, the order focus).
          key={question.id}
          question={question}
          no={q + 1}
          of={attempt.questions.length}
          answer={current}
          onAnswer={(a) => setAnswers((all) => ({ ...all, [question.id]: a }))}
          busy={busy}
          error={error}
          onSubmit={() => {
            const all = current ? { ...answers, [question.id]: current } : answers;
            setAnswers(all);
            if (q + 1 < attempt.questions.length) setQ(q + 1);
            else void submit(all);
          }}
        />
      ) : null,
  };
}
