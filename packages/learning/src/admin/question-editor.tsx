"use client";

import { useEffect } from "react";
import {
  Button,
  Checkbox,
  Input,
  Label,
  NativeSelect,
  Radio,
  Textarea,
} from "@ds/design-system";
import {
  LEARNING_QUESTION_FORMATS,
  type LearningCourseStepChoice,
  type LearningQuestionFormat,
  type LearningTestQuestionAdmin,
} from "@ds/schemas";

import {
  ADMIN_COPY as C,
  QUESTION_FORMAT_LABEL,
  questionFieldNeed,
} from "./admin-copy";
import { QUESTION_PATH } from "./refusals";

// 024 EARS-28 / EARS-32 — the questions of a test step, by format: the format
// picker, the optional context line, the text, the optional explanation, the
// optional corrective step (EARS-19 — a step of the course a wrong answer
// offers, picked by module › lesson) and the format's own fields. The draft holds every format's fields, so switching
// the format keeps what the staff member already typed; the payload written is
// the chosen format's alone. Bounds are the contract's (`@ds/schemas`
// question inputs): the editor offers no more than the maximum and removes no
// fewer than the minimum; every other refusal is the API's, shown on its field.

const MAX_PARTS = 10;
const MIN_OPTIONS = 2;
const MIN_ITEMS = 3;
const MIN_PAIRS = 3;

export interface QuestionDraft {
  /** The live question this draft rewrites (an image-choice keeps its image). */
  id?: string;
  format: LearningQuestionFormat;
  context: string;
  text: string;
  correctiveText: string;
  /** EARS-19 — the step a wrong answer offers; "" = none. */
  correctiveStepId: string;
  options: { text: string; correct: boolean }[];
  statementTrue: boolean | null;
  items: string[];
  pairs: { left: string; right: string }[];
}

export const emptyQuestion = (): QuestionDraft => ({
  format: "choice",
  context: "",
  text: "",
  correctiveText: "",
  correctiveStepId: "",
  options: [
    { text: "", correct: false },
    { text: "", correct: false },
  ],
  statementTrue: null,
  items: ["", "", ""],
  pairs: [
    { left: "", right: "" },
    { left: "", right: "" },
    { left: "", right: "" },
  ],
});

/** A question as the admin reads it → its editable draft. */
export function draftOfQuestion(q: LearningTestQuestionAdmin): QuestionDraft {
  const d: QuestionDraft = {
    ...emptyQuestion(),
    id: q.id,
    format: q.format,
    context: q.context ?? "",
    text: q.text,
    correctiveText: q.correctiveText ?? "",
    correctiveStepId: q.correctiveStepId ?? "",
  };
  if ("options" in q)
    d.options = q.options.map((o) => ({ text: o.text, correct: o.correct }));
  if (q.format === "statement") d.statementTrue = q.statementTrue;
  if (q.format === "order") d.items = q.items.map((i) => i.text);
  if (q.format === "match")
    d.pairs = q.pairs.map((p) => ({ left: p.left, right: p.right }));
  return d;
}

/** The draft → the question input of its format (a `choice` names no format). */
export function questionInputOf(d: QuestionDraft): Record<string, unknown> {
  const base = {
    ...(d.context.trim() ? { context: d.context } : {}),
    text: d.text,
    ...(d.correctiveText.trim() ? { correctiveText: d.correctiveText } : {}),
    ...(d.correctiveStepId ? { correctiveStepId: d.correctiveStepId } : {}),
  };
  switch (d.format) {
    case "choice":
      return { ...base, options: d.options };
    case "multi":
      return { format: "multi", ...base, options: d.options };
    case "statement":
      return {
        format: "statement",
        ...base,
        ...(d.statementTrue === null ? {} : { statementTrue: d.statementTrue }),
      };
    case "order":
      return { format: "order", ...base, items: d.items };
    case "match":
      return { format: "match", ...base, pairs: d.pairs };
    case "image-choice":
      return {
        format: "image-choice",
        ...(d.id ? { id: d.id } : {}),
        ...base,
        options: d.options,
      };
  }
}

/** Per question index, per field the API names, what the field needs. */
export type QuestionErrors = Record<number, Record<string, string>>;

/** The API's errors on a test's questions ({@link QUESTION_PATH}), in words, by question and field. */
export function questionErrorsOf(
  fieldErrors: readonly { path: string }[],
  formatAt: (qi: number) => LearningQuestionFormat | null,
): QuestionErrors {
  const out: QuestionErrors = {};
  for (const { path } of fieldErrors) {
    const m = QUESTION_PATH.exec(path);
    if (!m) continue;
    const qi = Number(m[1]);
    (out[qi] ??= {})[m[2]!] = questionFieldNeed(m[2]!, formatAt(qi));
  }
  return out;
}

const single = (f: LearningQuestionFormat) =>
  f === "choice" || f === "image-choice";

/** Switch a draft's format; a single-answer format keeps one correct option at most. */
function withFormat(d: QuestionDraft, format: LearningQuestionFormat) {
  if (!single(format)) return { ...d, format };
  const first = d.options.findIndex((o) => o.correct);
  return {
    ...d,
    format,
    options: d.options.map((o, i) => ({ ...o, correct: i === first })),
  };
}

const move = <T,>(list: T[], from: number, to: number): T[] => {
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
};

export function FieldError({ id, text }: { id: string; text?: string | undefined }) {
  if (!text) return null;
  return (
    <p id={id} data-testid={id} className="text-sm text-destructive-text">
      {text}
    </p>
  );
}

/** The course's steps a question may name, grouped by module › lesson in path order. */
function stepGroups(steps: readonly LearningCourseStepChoice[]) {
  const groups: { label: string; steps: LearningCourseStepChoice[] }[] = [];
  for (const step of steps) {
    const label = `${step.moduleTitle} › ${step.lessonTitle}`;
    const last = groups.at(-1);
    if (last?.label === label) last.steps.push(step);
    else groups.push({ label, steps: [step] });
  }
  return groups;
}

export function QuestionsEditor({
  idPrefix,
  questions,
  courseSteps,
  errors,
  onChange,
  onShift,
}: {
  /** Unique per form, so two editors on one screen keep distinct ids. */
  idPrefix: string;
  /** EARS-28 — the steps a question may name as its corrective step (the test itself excluded). */
  courseSteps: readonly LearningCourseStepChoice[];
  questions: QuestionDraft[];
  errors: QuestionErrors;
  onChange: (next: QuestionDraft[]) => void;
  /** A question was added or removed: the positions `errors` is keyed by moved. */
  onShift?: () => void;
}) {
  const set = (qi: number, next: Partial<QuestionDraft>) =>
    onChange(questions.map((q, i) => (i === qi ? { ...q, ...next } : q)));
  const groups = stepGroups(courseSteps);
  // EARS-28 — a corrective step the course no longer lists (removed, or the
  // list re-read after a refusal) is not kept behind a picker that shows
  // «Без разбора»: the draft follows what the picker shows, so the next save
  // writes no corrective step instead of being refused on a hidden id.
  const listed = new Set(courseSteps.map((s) => s.id));
  const stale = questions.some(
    (q) => q.correctiveStepId !== "" && !listed.has(q.correctiveStepId),
  );
  useEffect(() => {
    if (stale)
      onChange(
        questions.map((q) =>
          q.correctiveStepId !== "" && !listed.has(q.correctiveStepId)
            ? { ...q, correctiveStepId: "" }
            : q,
        ),
      );
  });
  return (
    <div className="flex flex-col gap-4">
      {questions.map((q, qi) => (
        <QuestionFields
          key={qi}
          id={`${idPrefix}-q-${qi}`}
          no={qi + 1}
          q={q}
          stepGroups={groups}
          errors={errors[qi] ?? {}}
          errorId={(field) => `q-${qi}-${field}-error`}
          onSet={(next) => set(qi, next)}
          onFormat={(format) =>
            onChange(
              questions.map((d, i) => (i === qi ? withFormat(d, format) : d)),
            )
          }
          onRemove={
            questions.length > 1
              ? () => {
                  onChange(questions.filter((_, i) => i !== qi));
                  onShift?.();
                }
              : undefined
          }
        />
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            onChange([...questions, emptyQuestion()]);
            onShift?.();
          }}
        >
          {C.addQuestion}
        </Button>
      </div>
    </div>
  );
}

function QuestionFields({
  id,
  no,
  q,
  stepGroups,
  errors,
  errorId,
  onSet,
  onFormat,
  onRemove,
}: {
  id: string;
  no: number;
  q: QuestionDraft;
  stepGroups: { label: string; steps: LearningCourseStepChoice[] }[];
  errors: Record<string, string>;
  errorId: (field: string) => string;
  onSet: (next: Partial<QuestionDraft>) => void;
  onFormat: (format: LearningQuestionFormat) => void;
  onRemove?: (() => void) | undefined;
}) {
  const described = (field: string) =>
    errors[field] ? { "aria-describedby": errorId(field), "aria-invalid": true } : {};
  const setOption = (oi: number, next: Partial<QuestionDraft["options"][0]>) =>
    onSet({
      options: q.options.map((o, i) => (i === oi ? { ...o, ...next } : o)),
    });
  const markCorrect = (oi: number, checked: boolean) =>
    onSet({
      options: q.options.map((o, i) =>
        single(q.format)
          ? { ...o, correct: i === oi }
          : i === oi
            ? { ...o, correct: checked }
            : o,
      ),
    });
  const hasOptions = single(q.format) || q.format === "multi";

  return (
    <div
      className="flex flex-col gap-3 border-t border-border pt-4"
      data-testid={`question-${no}`}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-format`}>{C.questionFormat(no)}</Label>
        <NativeSelect
          id={`${id}-format`}
          value={q.format}
          onChange={(e) => onFormat(e.target.value as LearningQuestionFormat)}
          {...described("format")}
        >
          {LEARNING_QUESTION_FORMATS.map((f) => (
            <option key={f} value={f}>
              {QUESTION_FORMAT_LABEL[f]}
            </option>
          ))}
        </NativeSelect>
        <FieldError id={errorId("format")} text={errors["format"]} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-context`}>{C.questionContext(no)}</Label>
        <Input
          id={`${id}-context`}
          value={q.context}
          maxLength={200}
          onChange={(e) => onSet({ context: e.target.value })}
          {...described("context")}
        />
        <FieldError id={errorId("context")} text={errors["context"]} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-text`}>{C.question(no)}</Label>
        <Textarea
          id={`${id}-text`}
          value={q.text}
          required
          maxLength={2000}
          onChange={(e) => onSet({ text: e.target.value })}
          {...described("text")}
        />
        <FieldError id={errorId("text")} text={errors["text"]} />
      </div>

      {hasOptions ? (
        <fieldset className="flex flex-col gap-2" {...described("options")}>
          <legend className="mb-1 text-sm text-muted-foreground">
            {q.format === "multi"
              ? C.correctLegendMulti(no)
              : C.correctLegend(no)}
          </legend>
          {q.options.map((o, oi) => (
            <div key={oi} className="flex items-center gap-3">
              {q.format === "multi" ? (
                <Checkbox
                  checked={o.correct}
                  aria-label={C.optionCorrect(no, oi + 1)}
                  onChange={(e) => markCorrect(oi, e.target.checked)}
                />
              ) : (
                <Radio
                  name={`${id}-correct`}
                  checked={o.correct}
                  aria-label={C.optionCorrect(no, oi + 1)}
                  onChange={() => markCorrect(oi, true)}
                />
              )}
              <Input
                aria-label={C.option(no, oi + 1)}
                value={o.text}
                required
                onChange={(e) => setOption(oi, { text: e.target.value })}
              />
              {q.options.length > MIN_OPTIONS ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={C.removeOption(no, oi + 1)}
                  onClick={() =>
                    onSet({ options: q.options.filter((_, i) => i !== oi) })
                  }
                >
                  {C.remove}
                </Button>
              ) : null}
            </div>
          ))}
          <FieldError id={errorId("options")} text={errors["options"]} />
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={C.addOptionLabel(no)}
              disabled={q.options.length >= MAX_PARTS}
              onClick={() =>
                onSet({ options: [...q.options, { text: "", correct: false }] })
              }
            >
              {C.addOption}
            </Button>
          </div>
        </fieldset>
      ) : null}

      {q.format === "image-choice" ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm text-muted-foreground">{C.imageAfterSave}</p>
          <FieldError id={errorId("image")} text={errors["image"]} />
        </div>
      ) : null}

      {q.format === "statement" ? (
        <fieldset
          className="flex flex-col gap-2"
          {...described("statementTrue")}
        >
          <legend className="mb-1 text-sm text-muted-foreground">
            {C.statementLegend(no)}
          </legend>
          <div className="flex flex-wrap gap-6">
            <Radio
              name={`${id}-statement`}
              checked={q.statementTrue === true}
              aria-label={C.statementTrueLabel(no)}
              onChange={() => onSet({ statementTrue: true })}
            >
              {C.statementTrue}
            </Radio>
            <Radio
              name={`${id}-statement`}
              checked={q.statementTrue === false}
              aria-label={C.statementFalseLabel(no)}
              onChange={() => onSet({ statementTrue: false })}
            >
              {C.statementFalse}
            </Radio>
          </div>
          <FieldError
            id={errorId("statementTrue")}
            text={errors["statementTrue"]}
          />
        </fieldset>
      ) : null}

      {q.format === "order" ? (
        <fieldset className="flex flex-col gap-2" {...described("items")}>
          <legend className="mb-1 text-sm text-muted-foreground">
            {C.orderLegend(no)}
          </legend>
          <ol className="flex flex-col gap-2">
            {q.items.map((text, ii) => (
              <li
                key={ii}
                className="flex flex-col gap-2 sm:flex-row sm:items-center"
              >
                <Input
                  className="min-w-0 flex-1"
                  aria-label={C.item(no, ii + 1)}
                  value={text}
                  required
                  onChange={(e) =>
                    onSet({
                      items: q.items.map((t, i) =>
                        i === ii ? e.target.value : t,
                      ),
                    })
                  }
                />
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={C.itemUp(no, ii + 1)}
                    disabled={ii === 0}
                    onClick={() => onSet({ items: move(q.items, ii, ii - 1) })}
                  >
                    {C.up}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={C.itemDown(no, ii + 1)}
                    disabled={ii === q.items.length - 1}
                    onClick={() => onSet({ items: move(q.items, ii, ii + 1) })}
                  >
                    {C.down}
                  </Button>
                  {q.items.length > MIN_ITEMS ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={C.removeItem(no, ii + 1)}
                      onClick={() =>
                        onSet({ items: q.items.filter((_, i) => i !== ii) })
                      }
                    >
                      {C.remove}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
          <FieldError id={errorId("items")} text={errors["items"]} />
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={C.addItemLabel(no)}
              disabled={q.items.length >= MAX_PARTS}
              onClick={() => onSet({ items: [...q.items, ""] })}
            >
              {C.addItem}
            </Button>
          </div>
        </fieldset>
      ) : null}

      {q.format === "match" ? (
        <fieldset className="flex flex-col gap-2" {...described("pairs")}>
          <legend className="mb-1 text-sm text-muted-foreground">
            {C.matchLegend(no)}
          </legend>
          {q.pairs.map((p, pi) => (
            <div
              key={pi}
              className="flex flex-col gap-2 sm:flex-row sm:items-center"
            >
              <Input
                aria-label={C.pairLeft(no, pi + 1)}
                value={p.left}
                required
                onChange={(e) =>
                  onSet({
                    pairs: q.pairs.map((x, i) =>
                      i === pi ? { ...x, left: e.target.value } : x,
                    ),
                  })
                }
              />
              <Input
                aria-label={C.pairRight(no, pi + 1)}
                value={p.right}
                required
                onChange={(e) =>
                  onSet({
                    pairs: q.pairs.map((x, i) =>
                      i === pi ? { ...x, right: e.target.value } : x,
                    ),
                  })
                }
              />
              {q.pairs.length > MIN_PAIRS ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={C.removePair(no, pi + 1)}
                  onClick={() =>
                    onSet({ pairs: q.pairs.filter((_, i) => i !== pi) })
                  }
                >
                  {C.remove}
                </Button>
              ) : null}
            </div>
          ))}
          <FieldError id={errorId("pairs")} text={errors["pairs"]} />
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={C.addPairLabel(no)}
              disabled={q.pairs.length >= MAX_PARTS}
              onClick={() =>
                onSet({ pairs: [...q.pairs, { left: "", right: "" }] })
              }
            >
              {C.addPair}
            </Button>
          </div>
        </fieldset>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-explanation`}>{C.questionExplanation(no)}</Label>
        <Textarea
          id={`${id}-explanation`}
          value={q.correctiveText}
          maxLength={4000}
          onChange={(e) => onSet({ correctiveText: e.target.value })}
          {...described("correctiveText")}
        />
        <FieldError
          id={errorId("correctiveText")}
          text={errors["correctiveText"]}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-corrective-step`}>
          {C.questionCorrectiveStep(no)}
        </Label>
        <NativeSelect
          id={`${id}-corrective-step`}
          value={q.correctiveStepId}
          onChange={(e) => onSet({ correctiveStepId: e.target.value })}
          {...described("correctiveStepId")}
        >
          <option value="">{C.noCorrectiveStep}</option>
          {stepGroups.map((g, gi) => (
            <optgroup key={gi} label={g.label}>
              {g.steps.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </optgroup>
          ))}
        </NativeSelect>
        <FieldError
          id={errorId("correctiveStepId")}
          text={errors["correctiveStepId"]}
        />
      </div>

      {onRemove ? (
        <div>
          <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
            {C.removeQuestion(no)}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
