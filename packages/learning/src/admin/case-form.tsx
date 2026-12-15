"use client";

import { Button, Checkbox } from "@ds/design-system";
import {
  LEARNING_CASE_OPTIONS_MAX,
  LEARNING_CASE_OPTIONS_MIN,
  LEARNING_CASE_STAGES_MAX,
  type LearningCasePayloadInput,
  type LearningStepAdmin,
} from "@ds/schemas";

import { caseStages } from "../catalog/element-types";
import { ADMIN_COPY as C } from "./admin-copy";
import { CONTENT_COPY as CC, type ContentErrors } from "./content-copy";
import {
  AddItem,
  ItemButtons,
  TextField,
  moved,
  newKey,
  patched,
  without,
} from "./list-editor";
import { FieldError } from "./question-editor";

// 024 EARS-2 / EARS-28 — a `clinical-case` step's stages. No option is marked
// correct: the review of an answer is the next stage's text, and the form says so.

interface OptionDraft {
  key: string;
  optionId?: string;
  label: string;
}

export interface StageDraft {
  key: string;
  stageId?: string;
  text: string;
  /** Whether the stage asks; the typed question stays while it does not. */
  asks: boolean;
  prompt: string;
  options: OptionDraft[];
}

const newOption = (): OptionDraft => ({ key: newKey(), label: "" });
const newStage = (): StageDraft => ({
  key: newKey(),
  text: "",
  asks: false,
  prompt: "",
  options: [newOption(), newOption()],
});
export const emptyCase = (): StageDraft[] => [newStage()];

export const caseDraftOf = (step: LearningStepAdmin): StageDraft[] =>
  caseStages(step).map(({ stageId, text, question }) => ({
    ...newStage(),
    key: stageId,
    stageId,
    text,
    ...(question
      ? {
          asks: true,
          prompt: question.prompt,
          options: question.options.map((o) => ({ key: o.optionId, ...o })),
        }
      : {}),
  }));

/** A stage or option the step no longer holds (removed in another window) is written as a new one. */
export function casePayloadOf(
  draft: readonly StageDraft[],
  step?: LearningStepAdmin,
): LearningCasePayloadInput {
  const stored = new Map(
    (step ? caseStages(step) : []).map((s) => [
      s.stageId,
      new Set(s.question?.options.map((o) => o.optionId) ?? []),
    ]),
  );
  return {
    stages: draft.map((s) => {
      const known = s.stageId ? stored.get(s.stageId) : undefined;
      return {
        ...(known ? { stageId: s.stageId } : {}),
        text: s.text,
        question: s.asks
          ? {
              prompt: s.prompt,
              options: s.options.map((o) => ({
                ...(o.optionId && known?.has(o.optionId)
                  ? { optionId: o.optionId }
                  : {}),
                label: o.label,
              })),
            }
          : null,
      };
    }),
  };
}

export function CaseFields({
  idPrefix,
  draft,
  errors,
  onChange,
  onShift,
}: {
  idPrefix: string;
  draft: readonly StageDraft[];
  errors: ContentErrors;
  onChange: (next: StageDraft[]) => void;
  /** The positions changed: the errors keyed by them are stale. */
  onShift: () => void;
}) {
  const shift = (next: StageDraft[]) => {
    onShift();
    onChange(next);
  };
  const n = draft.length;
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="text-sm font-bold text-foreground">
        {CC.stagesLegend}
      </legend>
      <p className="m-0 text-sm text-muted-foreground">{CC.stagesHint}</p>
      <FieldError
        id={`${idPrefix}-stages-error`}
        text={errors["payload.stages"]}
      />
      <ol className="flex flex-col gap-3">
        {draft.map((stage, i) => {
          const no = i + 1;
          const id = `${idPrefix}-${stage.key}`;
          const at = `payload.stages.${i}`;
          return (
            <li
              key={stage.key}
              data-testid={`stage-${no}`}
              className="flex flex-col gap-3 border-2 border-border p-3"
            >
              <p className="m-0 text-sm font-bold text-foreground">
                {CC.stage(no)}
              </p>
              <FieldError
                id={`${id}-id-error`}
                text={errors[`${at}.stageId`]}
              />
              <TextField
                id={`${id}-text`}
                label={CC.stageText(no)}
                value={stage.text}
                max={4000}
                multiline
                error={errors[`${at}.text`]}
                onChange={(text) => onChange(patched(draft, i, { text }))}
              />
              <div>
                <Checkbox
                  checked={stage.asks}
                  onChange={(e) =>
                    onChange(patched(draft, i, { asks: e.target.checked }))
                  }
                >
                  {CC.stageAsks(no)}
                </Checkbox>
              </div>
              {stage.asks ? (
                <StageQuestion
                  id={id}
                  no={no}
                  last={no === n}
                  stage={stage}
                  at={at}
                  errors={errors}
                  onChange={(patch) => onChange(patched(draft, i, patch))}
                  onShift={onShift}
                />
              ) : null}
              <ItemButtons
                index={i}
                count={n}
                labels={{
                  up: CC.stageUp(no),
                  down: CC.stageDown(no),
                  remove: CC.removeStage(no),
                }}
                onMove={(delta) => shift(moved(draft, i, delta))}
                onRemove={() => shift(without(draft, i))}
              />
            </li>
          );
        })}
      </ol>
      <AddItem
        label={CC.addStage}
        disabled={n >= LEARNING_CASE_STAGES_MAX}
        bound={
          n >= LEARNING_CASE_STAGES_MAX
            ? CC.stagesAtMost
            : n === 1
              ? CC.stagesAtLeast
              : null
        }
        onAdd={() => onChange([...draft, newStage()])}
      />
    </fieldset>
  );
}

function StageQuestion({
  id,
  no,
  last,
  stage,
  at,
  errors,
  onChange,
  onShift,
}: {
  id: string;
  no: number;
  last: boolean;
  stage: StageDraft;
  /** The stage's path in the write. */
  at: string;
  errors: ContentErrors;
  onChange: (patch: Partial<StageDraft>) => void;
  onShift: () => void;
}) {
  const { options } = stage;
  return (
    <>
      <p className="m-0 text-sm text-muted-foreground">{CC.stageReview}</p>
      {last ? (
        <p className="m-0 text-sm font-bold text-foreground">
          {CC.stageReviewMissing}
        </p>
      ) : null}
      <TextField
        id={`${id}-prompt`}
        label={CC.stagePrompt(no)}
        value={stage.prompt}
        max={500}
        error={errors[`${at}.question.prompt`]}
        onChange={(prompt) => onChange({ prompt })}
      />
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="text-sm font-bold text-foreground">
          {CC.stageOptions(no)}
        </legend>
        <FieldError
          id={`${id}-options-error`}
          text={errors[`${at}.question.options`]}
        />
        {options.map((o, oi) => (
          <div
            key={o.key}
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
          >
            <TextField
              id={`${id}-option-${o.key}`}
              label={CC.stageOption(no, oi + 1)}
              value={o.label}
              max={300}
              error={errors[`${at}.question.options.${oi}.label`]}
              onChange={(label) =>
                onChange({ options: patched(options, oi, { label }) })
              }
            />
            <Button
              type="button"
              size="field"
              variant="outline"
              aria-label={CC.removeStageOption(no, oi + 1)}
              disabled={options.length <= LEARNING_CASE_OPTIONS_MIN}
              onClick={() => {
                onShift();
                onChange({ options: without(options, oi) });
              }}
            >
              {C.remove}
            </Button>
          </div>
        ))}
        <AddItem
          label={CC.addStageOption}
          ariaLabel={CC.addStageOptionLabel(no)}
          disabled={options.length >= LEARNING_CASE_OPTIONS_MAX}
          bound={CC.stageOptionsHint}
          onAdd={() => onChange({ options: [...options, newOption()] })}
        />
      </fieldset>
    </>
  );
}
