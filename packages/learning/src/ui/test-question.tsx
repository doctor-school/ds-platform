"use client";

import NextLink from "next/link";
import { useEffect, useRef, useState } from "react";
import type {
  LearningAnswerValue,
  LearningAttemptQuestion,
  LearningAttemptResultQuestion,
  LearningPathStep,
} from "@ds/schemas";
import { Badge, Button, Checkbox, cn, interactiveBase } from "@ds/design-system";

import { type LearningHostConfig, stepHref } from "./host-config";
import { LEARNING_UI_COPY as C, stepMetaParts } from "./learning-ui-copy";

// 024 EARS-34, EARS-19 — the test body of `design-source/doctor-lesson.dc.html`
// in the six question formats (the owner's Stage-A pick, #4272 c.7279880625)
// and the per-question result «Ответы по вопросам». Answers travel in served
// ids in the shapes of EARS-33; nothing here grades or explains a question.

/** The answer a question starts with: an `order` question's served sequence is an answer. */
export function initialAnswer(q: LearningAttemptQuestion): LearningAnswerValue | undefined {
  return q.format === "order" ? { itemIds: q.items.map((i) => i.id) } : undefined;
}

/** Whether «Ответить» is live: the answer is whole for its format. */
export function answerComplete(q: LearningAttemptQuestion, a: LearningAnswerValue | undefined): boolean {
  switch (q.format) {
    case "choice":
    case "image-choice":
      return a?.optionId !== undefined;
    case "multi":
      return (a?.optionIds?.length ?? 0) > 0;
    case "statement":
      return a?.value !== undefined;
    case "order":
      return true;
    case "match":
      return Object.keys(a?.pairs ?? {}).length === q.lefts.length;
  }
}

/** The line next to a disabled «Ответить» (canvas `incompleteHint`). */
function incompleteText(q: LearningAttemptQuestion, a: LearningAnswerValue | undefined): string | undefined {
  if (q.format === "match") return C.matchLeftToPair(q.lefts.length - Object.keys(a?.pairs ?? {}).length);
  return C.incomplete[q.format];
}

const markBox =
  "inline-flex size-7 flex-none items-center justify-center border-2 border-border text-sm font-extrabold tabular-nums bg-primary-action text-primary-foreground";

export function QuestionView({
  question,
  no,
  of,
  answer,
  onAnswer,
  onSubmit,
  busy,
  error,
}: {
  question: LearningAttemptQuestion;
  no: number;
  of: number;
  answer: LearningAnswerValue | undefined;
  onAnswer: (a: LearningAnswerValue) => void;
  onSubmit: () => void;
  busy: boolean;
  error: React.ReactNode;
}) {
  const complete = answerComplete(question, answer);
  const hint = C.formatHint[question.format];
  return (
    <div className="flex flex-col gap-4">
      <div className="text-sm font-bold tabular-nums text-faint">{C.question(no, of)}</div>
      {question.context ? (
        <div className="text-eyebrow font-extrabold uppercase tracking-eyebrow text-primary-action">{question.context}</div>
      ) : null}
      {question.format === "image-choice" ? (
        // A plain <img>, not next/image: the URL is a short-lived signed media
        // URL with no configured loader domain; the alt text is the author's.
        <img
          src={question.image.url}
          alt={question.image.alt}
          className="aspect-video w-full max-w-xl border-2 border-border bg-section object-contain"
        />
      ) : null}
      <div className="text-lg font-extrabold leading-snug">{question.text}</div>
      {hint ? <p className="m-0 text-sm font-semibold leading-prose text-muted-foreground">{hint}</p> : null}
      <AnswerControl question={question} answer={answer} onAnswer={onAnswer} />
      {error}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button disabled={!complete || busy} onClick={onSubmit}>
          {C.answer}
        </Button>
        {!complete ? (
          <span className="text-caption font-semibold text-muted-foreground">{incompleteText(question, answer)}</span>
        ) : null}
      </div>
    </div>
  );
}

function AnswerControl({
  question: q,
  answer,
  onAnswer,
}: {
  question: LearningAttemptQuestion;
  answer: LearningAnswerValue | undefined;
  onAnswer: (a: LearningAnswerValue) => void;
}) {
  switch (q.format) {
    case "choice":
    case "image-choice":
      return (
        <OptionRows
          name={q.id}
          options={q.options.map((o) => ({ key: o.id, text: o.text, on: answer?.optionId === o.id }))}
          onPick={(id) => onAnswer({ optionId: id })}
        />
      );
    case "statement":
      return (
        <OptionRows
          name={q.id}
          grid
          options={[
            { key: "true", text: C.statementTrue, on: answer?.value === true },
            { key: "false", text: C.statementFalse, on: answer?.value === false },
          ]}
          onPick={(key) => onAnswer({ value: key === "true" })}
        />
      );
    case "multi": {
      const set = answer?.optionIds ?? [];
      return (
        <div role="group" aria-label={C.optionsLabel} className="flex flex-col gap-2">
          {q.options.map((o) => {
            const on = set.includes(o.id);
            return (
              <div key={o.id} className={cn("flex border-2 border-border px-4 py-3 transition-colors", on ? "bg-tint" : "bg-card")}>
                <Checkbox
                  checked={on}
                  onChange={() =>
                    onAnswer({
                      // Kept in the served order of the options.
                      optionIds: q.options.map((x) => x.id).filter((id) => (id === o.id ? !on : set.includes(id))),
                    })
                  }
                >
                  {o.text}
                </Checkbox>
              </div>
            );
          })}
        </div>
      );
    }
    case "order":
      return <OrderList question={q} itemIds={answer?.itemIds ?? q.items.map((i) => i.id)} onAnswer={onAnswer} />;
    case "match":
      return <MatchGrid question={q} pairs={answer?.pairs ?? {}} onAnswer={onAnswer} />;
  }
}

/**
 * A single choice: the canvas option rows (`optRow` / `optMark`) — a row with
 * a square mark, the picked one in the «tint» tone with a filled mark, the
 * border unchanged. A real native radio (visually hidden) owns the single
 * select and the arrow-key roving of its group; the DS `Radio` is not used
 * because its fixed visual is the round dot, not the canvas row.
 */
function OptionRows({
  name,
  options,
  onPick,
  grid = false,
}: {
  name: string;
  options: { key: string; text: string; on: boolean }[];
  onPick: (key: string) => void;
  grid?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={C.optionsLabel} className={grid ? "grid grid-cols-2 gap-2" : "flex flex-col gap-2"}>
      {options.map((o) => (
        <label
          key={o.key}
          className={cn(
            "flex min-h-11 cursor-pointer items-center gap-3 border-2 border-border px-4 py-2 text-base font-semibold leading-snug transition-colors has-focus-visible:shadow-focus",
            o.on ? "bg-tint text-tint-foreground" : "bg-card text-foreground",
          )}
        >
          <input
            type="radio"
            className="sr-only"
            name={`question-${name}`}
            value={o.key}
            checked={o.on}
            onChange={() => onPick(o.key)}
          />
          <span
            aria-hidden="true"
            className={cn("size-4 flex-none border-2 border-border", o.on ? "bg-primary-action" : "bg-background")}
          />
          <span className="min-w-0">{o.text}</span>
        </label>
      ))}
    </div>
  );
}

/**
 * The canvas `sq()` control: a flat 2.75 rem square on the card, a 20 px arrow;
 * off at an end — a hairline border on the muted fill. The DS `Button` is not
 * used: every bordered variant adds its offset cast and pins svgs to 16 px.
 */
const orderButton = cn(
  interactiveBase,
  "inline-flex size-11 flex-none items-center justify-center border-2 border-border bg-card text-foreground",
  "disabled:cursor-default disabled:border-hairline disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
);

/**
 * `order` — each item moves one place with «выше» / «ниже» (pointer and
 * keyboard, no drag-only control). The focus follows the moved item, onto its
 * other button when it reached an end.
 */
function OrderList({
  question,
  itemIds,
  onAnswer,
}: {
  question: Extract<LearningAttemptQuestion, { format: "order" }>;
  itemIds: string[];
  onAnswer: (a: LearningAnswerValue) => void;
}) {
  const text = new Map(question.items.map((i) => [i.id, i.text]));
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());
  const [follow, setFollow] = useState<{ id: string; dir: "up" | "down" } | null>(null);
  useEffect(() => {
    if (!follow) return;
    const pos = itemIds.indexOf(follow.id);
    const atEnd = follow.dir === "up" ? pos === 0 : pos === itemIds.length - 1;
    const dir = atEnd ? (follow.dir === "up" ? "down" : "up") : follow.dir;
    buttons.current.get(`${follow.id}:${dir}`)?.focus();
    setFollow(null);
  }, [follow, itemIds]);
  const move = (pos: number, d: -1 | 1) => {
    const next = [...itemIds];
    [next[pos], next[pos + d]] = [next[pos + d]!, next[pos]!];
    onAnswer({ itemIds: next });
    setFollow({ id: itemIds[pos]!, dir: d < 0 ? "up" : "down" });
  };
  return (
    <ol aria-label={C.orderLabel} className="m-0 flex list-none flex-col gap-2 p-0">
      {itemIds.map((id, pos) => (
        <li key={id} className="flex items-center gap-3 border-2 border-border bg-card py-2 pl-3 pr-2">
          <span aria-hidden="true" className={markBox}>
            {pos + 1}
          </span>
          <span className="min-w-0 flex-auto text-base font-semibold leading-snug">{text.get(id)}</span>
          <span className="flex flex-none gap-2">
            <button
              type="button"
              ref={(el) => void buttons.current.set(`${id}:up`, el)}
              aria-label={C.orderUp(text.get(id) ?? "")}
              disabled={pos === 0}
              onClick={() => move(pos, -1)}
              className={orderButton}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="square" aria-hidden="true">
                <path d="M6 14l6-6 6 6" />
              </svg>
            </button>
            <button
              type="button"
              ref={(el) => void buttons.current.set(`${id}:down`, el)}
              aria-label={C.orderDown(text.get(id) ?? "")}
              disabled={pos === itemIds.length - 1}
              onClick={() => move(pos, 1)}
              className={orderButton}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="square" aria-hidden="true">
                <path d="M6 10l6 6 6-6" />
              </svg>
            </button>
          </span>
        </li>
      ))}
    </ol>
  );
}

const tapButton = (on: boolean) =>
  cn(
    interactiveBase,
    // Below md (the canvas draws desktop) the pair mark stands above the text
    // and the type is a step smaller, so a word of a realistic length
    // («Бета-адреноблокатор») keeps the column's full width in a 390 px half
    // and breaks only at its own hyphen, never mid-word.
    "flex h-full min-h-11 w-full min-w-0 flex-col items-start justify-center gap-1 border-2 border-border px-3 py-2 text-left text-sm font-semibold leading-snug md:flex-row md:items-center md:gap-3 md:px-4 md:text-base",
    on ? "bg-tint text-tint-foreground shadow-md" : "bg-card text-foreground",
  );

/**
 * `match` — tap a left item, then a right one: a row per left with the served
 * right beside it, a pair numbered on both sides; a tap on a paired item
 * breaks its pair before submit (a paired left becomes the selection).
 */
function MatchGrid({
  question,
  pairs,
  onAnswer,
}: {
  question: Extract<LearningAttemptQuestion, { format: "match" }>;
  pairs: Record<string, string>;
  onAnswer: (a: LearningAnswerValue) => void;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const pairNo = (leftId: string) => question.lefts.findIndex((l) => l.id === leftId) + 1;
  const leftOf = (rightId: string) => Object.keys(pairs).find((l) => pairs[l] === rightId) ?? null;
  const without = (drop: (l: string, r: string) => boolean) =>
    Object.fromEntries(Object.entries(pairs).filter(([l, r]) => !drop(l, r)));
  const tapLeft = (id: string) => {
    if (pairs[id] !== undefined) {
      onAnswer({ pairs: without((l) => l === id) });
      setSel(id);
    } else setSel(sel === id ? null : id);
  };
  const tapRight = (id: string) => {
    if (sel !== null) {
      onAnswer({ pairs: { ...without((_, r) => r === id), [sel]: id } });
      setSel(null);
    } else if (leftOf(id) !== null) onAnswer({ pairs: without((_, r) => r === id) });
  };
  return (
    <div role="group" aria-label={C.matchLabel} className="grid grid-cols-2 items-stretch gap-x-2 gap-y-2 md:gap-x-3">
      {question.lefts.map((left, i) => {
        const right = question.rights[i];
        const lPair = pairs[left.id] !== undefined ? pairNo(left.id) : null;
        const rLeft = right ? leftOf(right.id) : null;
        const rPair = rLeft !== null ? pairNo(rLeft) : null;
        return (
          <div key={left.id} className="contents">
            <button
              type="button"
              aria-label={C.matchLeft(left.text, lPair, sel === left.id)}
              aria-pressed={sel === left.id}
              onClick={() => tapLeft(left.id)}
              className={tapButton(sel === left.id)}
            >
              {lPair !== null ? <span aria-hidden="true" className={markBox}>{lPair}</span> : null}{" "}
              <span className="min-w-0 wrap-break-word">{left.text}</span>
            </button>
            {right ? (
              <button
                type="button"
                aria-label={C.matchRight(right.text, rPair, sel !== null)}
                onClick={() => tapRight(right.id)}
                className={tapButton(false)}
              >
                {rPair !== null ? <span aria-hidden="true" className={markBox}>{rPair}</span> : null}{" "}
                <span className="min-w-0 wrap-break-word">{right.text}</span>
              </button>
            ) : (
              <span />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** EARS-19 / EARS-34 — an answer in its format's own form; null = no answer. */
export function answerText(q: LearningAttemptQuestion, a: LearningAnswerValue | null): string | null {
  if (!a) return null;
  const named = (entries: { id: string; text: string }[], id: string) => entries.find((e) => e.id === id)?.text;
  switch (q.format) {
    case "choice":
    case "image-choice":
      return a.optionId ? (named(q.options, a.optionId) ?? null) : null;
    case "multi": {
      const set = a.optionIds ?? [];
      const lines = q.options.filter((o) => set.includes(o.id)).map((o) => o.text);
      return lines.length ? lines.join("\n") : null;
    }
    case "statement":
      return a.value === undefined ? null : C.statementAnswer(a.value);
    case "order": {
      const lines = (a.itemIds ?? []).map((id, k) => `${k + 1}. ${named(q.items, id) ?? ""}`);
      return lines.length ? lines.join("\n") : null;
    }
    case "match": {
      const pairs = a.pairs ?? {};
      const lines = q.lefts
        .filter((l) => pairs[l.id] !== undefined)
        .map((l) => `${l.text} — ${named(q.rights, pairs[l.id]!) ?? ""}`);
      return lines.length ? lines.join("\n") : null;
    }
  }
}

const dt = "text-eyebrow font-extrabold uppercase tracking-eyebrow text-muted-foreground";
const dd = "m-0 mt-1 whitespace-pre-line text-sm font-semibold leading-prose";

/** EARS-19 — «Ответы по вопросам»: every asked question, in the order served. */
export function ResultList({
  questions,
  served,
  steps,
  config,
  courseSlug,
}: {
  questions: LearningAttemptResultQuestion[];
  served: LearningAttemptQuestion[];
  /** Where a corrective step is named from (EARS-19). */
  steps: readonly LearningPathStep[];
  config: LearningHostConfig;
  courseSlug: string;
}) {
  const byId = new Map(served.map((q) => [q.id, q]));
  return (
    <section aria-label={C.results} className="flex flex-col gap-3">
      <h3 className="m-0 text-xl font-extrabold leading-tight tracking-heading">{C.results}</h3>
      <ol className="m-0 flex list-none flex-col border-2 border-border bg-card p-0">
        {questions.map((r, i) => {
          const q = byId.get(r.questionId);
          if (!q) return null;
          const yours = answerText(q, r.answer);
          const fix = !r.right && r.correctiveStepId ? r.correctiveStepId : null;
          const fixStep = fix ? steps.find((s) => s.id === fix) : undefined;
          return (
            <li key={r.questionId} className={cn("flex flex-col gap-3 p-4 md:p-6", i > 0 && "border-t border-hairline")}>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
                <span className="flex-none text-sm font-bold tabular-nums text-faint">{C.resultNo(i + 1)}</span>
                <span className="min-w-0 flex-1 basis-64 text-base font-extrabold leading-snug">{q.text}</span>
                {r.right ? <Badge variant="success">{C.right}</Badge> : <Badge variant="label">{C.wrong}</Badge>}
              </div>
              {r.image ? (
                // EARS-34 — the question's image, as the question body draws it
                // (a plain <img>: a short-lived signed URL, the author's alt).
                <img
                  src={r.image.url}
                  alt={r.image.alt}
                  className="aspect-video w-full max-w-xl border-2 border-border bg-section object-contain"
                />
              ) : null}
              <dl className="m-0 flex flex-col gap-2">
                <div>
                  <dt className={dt}>{C.yourAnswer}</dt>
                  <dd className={cn(dd, yours === null ? "text-muted-foreground" : "text-foreground")}>{yours ?? C.noAnswer}</dd>
                </div>
                {!r.right ? (
                  <div>
                    <dt className={dt}>{C.correctAnswer}</dt>
                    <dd className={dd}>{answerText(q, r.correctAnswer)}</dd>
                  </div>
                ) : null}
                {r.explanation ? (
                  <div>
                    <dt className={dt}>{C.explanation}</dt>
                    <dd className={cn(dd, "whitespace-normal text-muted-foreground")}>{r.explanation}</dd>
                  </div>
                ) : null}
              </dl>
              {fix ? (
                <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-2 border-border bg-section p-4">
                  <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                    <span className={dt}>{C.fixEyebrow}</span>
                    {fixStep ? (
                      <>
                        <span className="text-base font-extrabold">{fixStep.title}</span>
                        <span className="text-sm font-semibold text-muted-foreground">{stepMetaParts(fixStep).join(" · ")}</span>
                      </>
                    ) : null}
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <NextLink href={stepHref(config, courseSlug, fix)}>{C.fixAction}</NextLink>
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
