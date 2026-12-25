"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import {
  Badge,
  Button,
  Input,
  Label,
  NativeSelect,
} from "@ds/design-system";
import {
  FormActions,
  FormFieldGroup,
  FormSection,
} from "@ds/design-system/blocks";
import {
  LEARNING_ELEMENT_TYPES,
  LEARNING_STEP_INPUTS,
  LearningTestPayloadSchema,
  type CreateLearningStepRequest,
  type LearningCourseStepChoice,
  type LearningElementType,
  type LearningLessonTestKind,
  type LearningStepAdmin,
  type LearningTestOutInput,
  type LearningTestQuestionAdmin,
  type SetLearningStepSourceRequest,
  type StreamProvider,
  type UpdateLearningStepRequest,
} from "@ds/schemas";

import { LEARNING_QUESTION_FORMAT_CATALOG } from "../catalog/question-formats";
import { STEP_TYPE_LABEL } from "../ui/learning-ui-copy";
import {
  ADMIN_COPY as C,
  QUESTION_FORMAT_LABEL,
  SERIES_ADMIN_COPY as SC,
} from "./admin-copy";
import {
  CardsFields,
  cardsPayloadOf,
  emptyCards,
  type CardDraft,
} from "./cards-form";
import {
  CaseFields,
  casePayloadOf,
  emptyCase,
  type StageDraft,
} from "./case-form";
import { CONTENT_COPY as CC, type ContentErrors } from "./content-copy";
import type { PartnerField } from "./partner-field";
import {
  FieldError,
  QuestionsEditor,
  draftOfQuestion,
  emptyQuestion,
  questionInputOf,
  type QuestionDraft,
  type QuestionErrors,
} from "./question-editor";
import {
  SeriesFields,
  emptySeriesDraft,
  seriesPayloadOf,
  type SeriesDraft,
} from "./series-editor";
import { ProviderSourceForm } from "./source-form";
import type { LearningAdminTransport } from "./transport";

// 024 EARS-28 / EARS-32 — the step inputs of the composition screen. The type
// list is the catalog's (`LEARNING_ELEMENT_TYPES`), the inputs a type takes
// besides its payload come from `LEARNING_STEP_INPUTS` (a provider source, an
// uploaded file), a test's kind is the editor's pick (the exit test by default, an edited test reads its stored one), and its
// questions are authored by format (`QuestionsEditor`); an image-choice
// question's image is uploaded once the test is saved (`QuestionImageForm`).

const TEST_KIND = LearningTestPayloadSchema.shape.kind;

/** The draft's questions as a write sends them; the API judges an unfinished one. */
const questionsPayloadOf = (questions: QuestionDraft[]) =>
  ({ questions: questions.map(questionInputOf) }) as LearningTestOutInput;

/** The payload of a new step, built from the type's own fields. */
function payloadOf(
  type: LearningElementType,
  fields: {
    videoSec: string;
    fileName: string;
    questions: QuestionDraft[];
    testKind: LearningLessonTestKind;
    series: SeriesDraft;
    cards: CardDraft[];
    stages: StageDraft[];
  },
): unknown {
  switch (type) {
    case "video":
      return { durationSec: Number(fields.videoSec) };
    case "download":
      return { fileName: fields.fileName };
    case "test":
      return { kind: fields.testKind, ...questionsPayloadOf(fields.questions) };
    case "interactive-series":
      return seriesPayloadOf(fields.series);
    case "microlearning":
      return cardsPayloadOf(fields.cards);
    case "clinical-case":
      return casePayloadOf(fields.stages);
    default:
      return unknownType(type);
  }
}

/** A catalog type without a form is a compile error here, never an empty payload. */
function unknownType(type: never): never {
  throw new Error(`no form for the step type ${String(type)}`);
}

/** The exit test first: it is the default and the usual kind. */
const TEST_KIND_ORDER = [TEST_KIND.enum.exit, TEST_KIND.enum.entry] as const;

/** EARS-8 / EARS-18 — the test's kind: the exit test (the default) or the entry test. */
function TestKindField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: LearningLessonTestKind;
  onChange: (kind: LearningLessonTestKind) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{C.testKind}</Label>
      <NativeSelect
        id={id}
        value={value}
        aria-describedby={`${id}-hint`}
        onChange={(e) => onChange(TEST_KIND.parse(e.target.value))}
      >
        {TEST_KIND_ORDER.map((k) => (
          <option key={k} value={k}>
            {C.testKindLabel[k]}
          </option>
        ))}
      </NativeSelect>
      <p id={`${id}-hint`} className="m-0 text-sm text-muted-foreground">
        {C.testKindHint}
      </p>
    </div>
  );
}

/** The stored kind of an existing test step; a step saved before the kind existed reads as the exit test. */
export function storedTestKind(step: Pick<LearningStepAdmin, "payload">): LearningLessonTestKind {
  const stored = TEST_KIND.safeParse(step.payload["kind"]);
  return stored.success ? stored.data : TEST_KIND.enum.exit;
}

/** EARS-28 — the host's partner picker with the refusal of the last write on it. */
function StepPartnerField({
  id,
  value,
  error,
  partnerField,
  onChange,
}: {
  id: string;
  value: string | null;
  error: string | null;
  partnerField: PartnerField;
  onChange: (value: string | null) => void;
}) {
  const errorId = `${id}-error`;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      {partnerField({
        id,
        value,
        onChange,
        ...(error ? { invalid: true, describedBy: errorId } : {}),
      })}
      <FieldError id={errorId} text={error ?? undefined} />
    </div>
  );
}

/** EARS-28 — a stored step's partner, for the types the catalog lets carry one. */
export function StepPartnerForm({
  step,
  busy,
  error,
  partnerField,
  onSave,
}: {
  step: LearningStepAdmin;
  busy: boolean;
  error: string | null;
  partnerField: PartnerField;
  onSave: (partnerOrganisationId: string | null) => void;
}) {
  const [partner, setPartner] = useState(step.partnerOrganisationId);
  if (!LEARNING_STEP_INPUTS[step.type].partner) return null;
  return (
    <form
      className="flex flex-col items-start gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(partner);
      }}
    >
      <div className="w-full">
        <StepPartnerField
          id={`step-${step.id}-partner`}
          value={partner}
          error={error}
          partnerField={partnerField}
          onChange={setPartner}
        />
      </div>
      <Button
        type="submit"
        variant="outline"
        disabled={busy || partner === step.partnerOrganisationId}
      >
        {C.savePartner}
      </Button>
    </form>
  );
}

export function AddStepForm({
  lessonId,
  courseSteps,
  busy,
  questionErrors,
  onQuestionsShift,
  onAdd,
  experts,
  partnerField,
  partnerError,
  contentErrors,
  onContentShift,
}: {
  /** The last refused write's errors on the card and case fields. */
  contentErrors: ContentErrors;
  /** A card or a stage moved: the position-keyed errors are stale. */
  onContentShift: () => void;
  /** EARS-28 — the host's partner picker; absent, a new step carries no partner. */
  partnerField: PartnerField | undefined;
  /** The last refused write's error on the partner, when it named one. */
  partnerError: string | null;
  /** EARS-42 — the 012 registry an `interactive-series` option's expert is picked from. */
  experts: Pick<LearningAdminTransport, "experts" | "expert">;
  lessonId: string;
  /** EARS-28 — the course's steps a question may name as its corrective step. */
  courseSteps: readonly LearningCourseStepChoice[];
  busy: boolean;
  /** The last refused write's question field errors, by question and field. */
  questionErrors: QuestionErrors;
  /** A question was added or removed: the position-keyed errors are stale. */
  onQuestionsShift: () => void;
  onAdd: (body: CreateLearningStepRequest) => Promise<boolean>;
}) {
  const [type, setType] = useState<LearningElementType>(
    LEARNING_ELEMENT_TYPES[0],
  );
  const [title, setTitle] = useState("");
  const [durationMin, setDurationMin] = useState("");
  const [videoSec, setVideoSec] = useState("");
  const [fileName, setFileName] = useState("");
  const [questions, setQuestions] = useState<QuestionDraft[]>([
    emptyQuestion(),
  ]);
  const [testKind, setTestKind] = useState<LearningLessonTestKind>(
    TEST_KIND.enum.exit,
  );
  const [series, setSeries] = useState<SeriesDraft>(emptySeriesDraft);
  const [cards, setCards] = useState<CardDraft[]>(emptyCards);
  const [stages, setStages] = useState<StageDraft[]>(emptyCase);
  const [partner, setPartner] = useState<string | null>(null);
  const partnerPicker = LEARNING_STEP_INPUTS[type].partner
    ? partnerField
    : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const added = await onAdd({
      lessonId,
      type,
      title,
      durationMin: Number(durationMin),
      payload: payloadOf(type, {
        videoSec,
        fileName,
        questions,
        testKind,
        series,
        cards,
        stages,
      }),
      ...(partnerPicker ? { partnerOrganisationId: partner } : {}),
    });
    if (added) {
      setCards(emptyCards());
      setStages(emptyCase());
      setTitle("");
      setDurationMin("");
      setVideoSec("");
      setFileName("");
      setQuestions([emptyQuestion()]);
      setTestKind(TEST_KIND.enum.exit);
      setSeries(emptySeriesDraft());
      setPartner(null);
    }
  }

  return (
    <form onSubmit={submit} data-testid="add-step-form">
      <FormSection legend={C.newStep} description={C.newStepHint}>
        <FormFieldGroup>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-step-type">{C.stepType}</Label>
            <NativeSelect
              id="new-step-type"
              value={type}
              onChange={(e) => setType(e.target.value as LearningElementType)}
            >
              {LEARNING_ELEMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {STEP_TYPE_LABEL[t]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-step-title">{C.stepTitle}</Label>
            <Input
              id="new-step-title"
              value={title}
              required
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-step-duration">{C.stepDuration}</Label>
            <Input
              id="new-step-duration"
              type="number"
              min={1}
              inputMode="numeric"
              value={durationMin}
              required
              onChange={(e) => setDurationMin(e.target.value)}
            />
          </div>
          {type === "video" ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-step-video-sec">{C.videoLength}</Label>
              <Input
                id="new-step-video-sec"
                type="number"
                min={1}
                inputMode="numeric"
                value={videoSec}
                required
                onChange={(e) => setVideoSec(e.target.value)}
              />
            </div>
          ) : null}
          {type === "test" ? (
            <TestKindField
              id="new-step-test-kind"
              value={testKind}
              onChange={setTestKind}
            />
          ) : null}
          {type === "download" ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-step-file-name">{C.fileName}</Label>
              <Input
                id="new-step-file-name"
                value={fileName}
                required
                onChange={(e) => setFileName(e.target.value)}
              />
            </div>
          ) : null}
          {partnerPicker ? (
            <StepPartnerField
              id="new-step-partner"
              value={partner}
              error={partnerError}
              partnerField={partnerPicker}
              onChange={setPartner}
            />
          ) : null}
        </FormFieldGroup>
        {type === "test" ? (
          <QuestionsEditor
            idPrefix="new"
            questions={questions}
            courseSteps={courseSteps}
            errors={questionErrors}
            onChange={setQuestions}
            onShift={onQuestionsShift}
          />
        ) : null}
        {type === "interactive-series" ? (
          <div className="flex flex-col gap-2">
            <SeriesFields
              idPrefix="new-series"
              draft={series}
              port={experts}
              onChange={setSeries}
            />
            <p className="m-0 text-sm text-muted-foreground">{SC.sourcesHint}</p>
          </div>
        ) : null}
        {type === "microlearning" ? (
          <CardsFields
            idPrefix="new"
            draft={cards}
            errors={contentErrors}
            onChange={setCards}
            onShift={onContentShift}
            extra={() => (
              <p className="m-0 text-sm text-muted-foreground">
                {CC.cardImageAfterSave}
              </p>
            )}
          />
        ) : null}
        {type === "clinical-case" ? (
          <CaseFields
            idPrefix="new"
            draft={stages}
            errors={contentErrors}
            onChange={setStages}
            onShift={onContentShift}
          />
        ) : null}
      </FormSection>
      <FormActions>
        <Button type="submit" disabled={busy}>
          {C.addStep}
        </Button>
      </FormActions>
    </form>
  );
}

/** A stored test's questions, rewritten as a whole; `children` are the test's other fields. */
export function QuestionsForm({
  idPrefix,
  testId,
  stored,
  courseSteps,
  busy,
  questionErrors,
  onQuestionsShift,
  onSave,
  onCancel,
  children,
}: {
  idPrefix: string;
  testId: string;
  /** Empty = a new test, opened on one empty question. */
  stored: readonly LearningTestQuestionAdmin[];
  /** EARS-28 — the steps a question may name as its corrective step. */
  courseSteps: readonly LearningCourseStepChoice[];
  busy: boolean;
  questionErrors: QuestionErrors;
  onQuestionsShift: () => void;
  onSave: (body: LearningTestOutInput) => Promise<void>;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const [questions, setQuestions] = useState<QuestionDraft[]>(() =>
    stored.length > 0 ? stored.map(draftOfQuestion) : [emptyQuestion()],
  );
  return (
    <form
      className="flex flex-col gap-4"
      data-testid={testId}
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(questionsPayloadOf(questions));
      }}
    >
      {children}
      <QuestionsEditor
        idPrefix={idPrefix}
        questions={questions}
        courseSteps={courseSteps}
        errors={questionErrors}
        onChange={setQuestions}
        onShift={onQuestionsShift}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {C.saveQuestions}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {C.cancelEdit}
        </Button>
      </div>
    </form>
  );
}

/** EARS-28 — an existing test step's kind and questions, under the step's version. */
export function TestQuestionsForm({
  step,
  courseSteps,
  onSave,
  ...form
}: {
  step: LearningStepAdmin;
  /** EARS-28 — the course's steps; the test itself is never its own corrective step. */
  courseSteps: readonly LearningCourseStepChoice[];
  busy: boolean;
  questionErrors: QuestionErrors;
  onQuestionsShift: () => void;
  onSave: (body: UpdateLearningStepRequest) => Promise<void>;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<LearningLessonTestKind>(() =>
    storedTestKind(step),
  );
  return (
    <QuestionsForm
      {...form}
      idPrefix={`step-${step.id}`}
      testId={`edit-questions-${step.id}`}
      stored={step.questions ?? []}
      courseSteps={courseSteps.filter((s) => s.id !== step.id)}
      onSave={(body) => onSave({ payload: { kind, ...body } })}
    >
      <TestKindField
        id={`step-${step.id}-test-kind`}
        value={kind}
        onChange={setKind}
      />
    </QuestionsForm>
  );
}

/** A stored test's questions, each image-choice one with its image form. */
export function QuestionList({
  questions,
  errors = {},
  busy,
  editable,
  onQuestionImage,
}: {
  questions: readonly LearningTestQuestionAdmin[];
  /** What a refused publish needs, by question. */
  errors?: QuestionErrors;
  busy: boolean;
  editable: boolean;
  onQuestionImage: (questionId: string, file: File, alt: string) => void;
}) {
  return (
    <ol className="flex flex-col gap-3">
      {questions.map((q, qi) => (
        <li key={q.id} className="flex flex-col gap-2">
          <p className="min-w-0 break-words text-sm text-foreground">
            {C.questionLine(qi + 1, QUESTION_FORMAT_LABEL[q.format], q.text)}
          </p>
          {Object.entries(errors[qi] ?? {}).map(([field, text]) => (
            <FieldError
              key={field}
              id={`q-${qi}-${field}-error`}
              text={text}
            />
          ))}
          {q.format === "image-choice" ? (
            <QuestionImageForm
              question={q}
              no={qi + 1}
              busy={busy}
              editable={editable}
              onUpload={(file, alt) => onQuestionImage(q.id, file, alt)}
            />
          ) : null}
        </li>
      ))}
    </ol>
  );
}

const IMAGE_RULE = LEARNING_QUESTION_FORMAT_CATALOG["image-choice"].image!;

/** EARS-32 — a saved image-choice question's image and its alt text (012 media contract). */
export function QuestionImageForm({
  question,
  no,
  busy,
  editable,
  onUpload,
}: {
  question: Extract<LearningTestQuestionAdmin, { format: "image-choice" }>;
  no: number;
  busy: boolean;
  editable: boolean;
  onUpload: (file: File, alt: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState(question.image?.alt ?? "");
  const id = `question-${question.id}-image`;
  return (
    <div className="flex flex-col gap-3" data-testid={`question-image-${no}`}>
      <div>
        {question.image ? (
          <Badge variant="success">{C.imageSet(question.image.alt)}</Badge>
        ) : (
          <Badge variant="label">{C.imageMissing}</Badge>
        )}
      </div>
      {editable ? (
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (file && alt.trim()) onUpload(file, alt);
          }}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Label htmlFor={`${id}-file`}>{C.imageFile(no)}</Label>
            <Input
              id={`${id}-file`}
              type="file"
              accept={IMAGE_RULE.contentTypes.join(",")}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Label htmlFor={`${id}-alt`}>{C.imageAlt(no)}</Label>
            <Input
              id={`${id}-alt`}
              value={alt}
              maxLength={500}
              required
              onChange={(e) => setAlt(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="field"
            variant="outline"
            aria-label={C.imageUploadLabel(no)}
            disabled={busy || !file || !alt.trim()}
          >
            {C.imageUpload}
          </Button>
        </form>
      ) : null}
    </div>
  );
}

/** A provider-sourced step's source (006 provider + embed reference). */
export function StepSourceForm({
  step,
  busy,
  providerLabels,
  onSave,
}: {
  step: LearningStepAdmin;
  busy: boolean;
  providerLabels: Record<StreamProvider, string>;
  onSave: (body: SetLearningStepSourceRequest) => void;
}) {
  if (!LEARNING_STEP_INPUTS[step.type].providerSource) return null;
  return (
    <ProviderSourceForm
      id={`step-${step.id}`}
      initial={step.source}
      busy={busy}
      providerLabels={providerLabels}
      onSave={onSave}
    />
  );
}

/** A step type's uploaded file under the 012 media contract. */
export function StepFileForm({
  step,
  busy,
  onUpload,
}: {
  step: LearningStepAdmin;
  busy: boolean;
  onUpload: (file: File) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const rule = LEARNING_STEP_INPUTS[step.type].media;
  if (!rule) return null;
  const id = `step-${step.id}-file`;
  return (
    <form
      className="flex flex-col gap-3 sm:flex-row sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        if (file) onUpload(file);
      }}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Label htmlFor={id}>{C.file}</Label>
        <Input
          id={id}
          type="file"
          accept={rule.contentTypes.join(",")}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </div>
      <Button
        type="submit"
        size="field"
        variant="outline"
        disabled={busy || !file}
      >
        {C.upload}
      </Button>
    </form>
  );
}
