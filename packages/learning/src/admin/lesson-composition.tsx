"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Link,
  Skeleton,
} from "@ds/design-system";
import type {
  CreateLearningStepRequest,
  LearningLessonAdmin,
  LearningQuestionFormat,
  LearningScopeKind,
  LearningStepAdmin,
  StreamProvider,
  UpdateLearningStepRequest,
} from "@ds/schemas";

import { STEP_TYPE_LABEL } from "../ui/learning-ui-copy";
import {
  ADMIN_COPY as C,
  LESSON_STATE_LABEL,
  QUESTION_FORMAT_LABEL,
  RULES_COPY as R,
} from "./admin-copy";
import {
  CONTENT_COPY as CC,
  contentErrorsOf,
  type ContentErrors,
  type ContentForm,
} from "./content-copy";
import {
  ContentStepEditor,
  isContentStep,
  type ContentStepPort,
} from "./content-step-editor";
import { LessonFeedback } from "./lesson-feedback";
import type { PartnerField } from "./partner-field";
import { questionErrorsOf, type QuestionErrors } from "./question-editor";
import {
  isPublishedRefusal,
  isStale,
  partnerRefusal,
  publishRefusalItems,
  refusedFieldLines,
} from "./refusals";
import { SeriesStepEditor } from "./series-editor";
import { VideoUploadField } from "./video-upload";
import {
  AddStepForm,
  QuestionImageForm,
  StepFileForm,
  StepPartnerForm,
  StepSourceForm,
  TestQuestionsForm,
  storedTestKind,
} from "./step-forms";
import { asRefusal, type LearningAdminTransport } from "./transport";

// 024 EARS-28 (slice 1: `video`, `download`, the exit `test`) and EARS-4 — the
// staff lesson composition screen. Every write names the version the screen
// rendered from; a step write reloads the lesson so the next write asserts the
// version the server holds. A refusal changes nothing on the screen but the
// refusal itself: a publish names every missing item in words, any other write
// its field errors, a stale version reloads.

export interface LessonCompositionScreenProps {
  lessonId: string;
  transport: LearningAdminTransport;
  /** The 006 providers in the host's words (the admin's `events.providers.*`). */
  providerLabels: Record<StreamProvider, string>;
  /** The course screen the lesson belongs to, for the way back. */
  courseHref?: string;
  /** EARS-29 — the rules editor of a scope, when the host has one. */
  rulesHref?: (scopeKind: LearningScopeKind, scopeId: string) => string;
  /**
   * EARS-28 — the host's picker of a 032 partner organisation, the course
   * screen's; absent, a step's partner is left as it is.
   */
  partnerField?: PartnerField;
}

type Refusal =
  | { kind: "publish"; items: string[] }
  | { kind: "write"; title: string; lines: string[] };

/** The format of each question a written test payload carries (none = `choice`). */
function formatsOf(
  payload: unknown,
): (qi: number) => LearningQuestionFormat | null {
  const questions = (payload as { questions?: { format?: unknown }[] } | null)
    ?.questions;
  return (qi) => {
    const q = Array.isArray(questions) ? questions[qi] : undefined;
    if (!q) return null;
    return (q.format as LearningQuestionFormat | undefined) ?? "choice";
  };
}

export function LessonCompositionScreen({
  lessonId,
  transport,
  providerLabels,
  courseHref,
  rulesHref,
  partnerField,
}: LessonCompositionScreenProps) {
  const [lesson, setLesson] = useState<LearningLessonAdmin | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [threshold, setThreshold] = useState<number | null>(null);
  // EARS-38 — the resolved «viewed» percent the series preview's sentence names.
  const [watchedPercent, setWatchedPercent] = useState(100);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [questionErrors, setQuestionErrors] = useState<{
    key: string;
    errors: QuestionErrors;
  } | null>(null);
  const [partnerError, setPartnerError] = useState<{
    key: string;
    text: string;
  } | null>(null);
  const [contentErrors, setContentErrors] = useState<{
    key: string;
    errors: ContentErrors;
  } | null>(null);
  // EARS-28 — the audio file on its way to a podcast step, and the one a new
  // step was created without because its upload failed.
  const [audioUpload, setAudioUpload] = useState<{
    stepId: string;
    percent: number;
  } | null>(null);
  const [keptAudio, setKeptAudio] = useState<{
    stepId: string;
    file: File;
  } | null>(null);
  // EARS-28 — the version each own write of a content step made of the versions
  // before it, by `<step>:<version>`: a draft started from one of those is not
  // behind another window's change.
  const ownVersions = useRef(new Map<string, number>());
  const ownWrite = async (
    stepId: string,
    from: readonly number[],
    run: Promise<LearningStepAdmin>,
  ): Promise<number> => {
    const { version } = await run;
    for (const v of from) ownVersions.current.set(`${stepId}:${v}`, version);
    return version;
  };
  const ownVersionAfter = (stepId: string) => (version: number) => {
    let last = version;
    for (
      let next = ownVersions.current.get(`${stepId}:${last}`);
      next !== undefined && next > last;
      next = ownVersions.current.get(`${stepId}:${last}`)
    )
      last = next;
    return last;
  };
  const contentErrorsFor = (key: string): ContentErrors =>
    contentErrors?.key === key ? contentErrors.errors : {};
  const clearContentErrors = (key: string) => () =>
    setContentErrors((current) => (current?.key === key ? null : current));
  const partnerErrorFor = (key: string): string | null =>
    partnerError?.key === key ? partnerError.text : null;
  const errorsFor = (key: string): QuestionErrors =>
    questionErrors?.key === key ? questionErrors.errors : {};
  // The errors are keyed by question position: adding or removing a question
  // shifts the positions, so the errors no longer name the right question.
  const clearErrorsOf = (key: string) => () =>
    setQuestionErrors((current) => (current?.key === key ? null : current));

  const load = useCallback(async () => {
    try {
      setLesson(await transport.lesson(lessonId));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [lessonId, transport]);

  /** Re-read only the course's step list; the open forms keep their drafts. */
  const refreshCourseSteps = useCallback(async () => {
    try {
      const fresh = await transport.lesson(lessonId);
      setLesson((current) =>
        current ? { ...current, courseSteps: fresh.courseSteps } : current,
      );
    } catch {
      // The list stays as it was; the field error already names the need.
    }
  }, [lessonId, transport]);

  useEffect(() => {
    void load();
    // The exit test's threshold is a rule of the lesson's scope (EARS-8), shown
    // beside the test; its editor is the rules editor's (#4012).
    transport
      .rules("lesson", lessonId)
      .then((r) => {
        const v = r.effective.find((s) => s.key === "test.threshold")?.value;
        setThreshold(typeof v === "number" ? v : null);
        const w = r.effective.find((s) => s.key === "viewed.video.percent")?.value;
        if (typeof w === "number") setWatchedPercent(w);
      })
      .catch(() => setThreshold(null));
  }, [lessonId, load, transport]);

  /**
   * Run one write; `next` = the lesson the write answered, or reload. A write
   * of a step's form names that form (`target`) and the payload it sent, so a
   * refusal's field errors land on that form's fields; `form` tells the fields
   * a path alone does not, `failed` the words for a failure that names none.
   */
  async function write(
    run: () => Promise<LearningLessonAdmin | unknown>,
    answersLesson = false,
    target?: {
      key: string;
      payload?: unknown;
      form?: ContentForm;
      failed?: string;
      /** A content form keeps its draft over the reloaded version and says so itself. */
      stale?: string;
      /** What an earlier write of the same press has already saved. */
      refused?: string;
    },
  ): Promise<boolean> {
    if (!lesson) return false;
    const title = target?.refused ?? C.writeRefused;
    setBusy(true);
    setRefusal(null);
    setContentErrors(null);
    setQuestionErrors(null);
    setPartnerError(null);
    try {
      const body = await run();
      if (answersLesson) setLesson(body as LearningLessonAdmin);
      else await load();
      return true;
    } catch (error) {
      const items = publishRefusalItems(error, lesson.steps);
      if (items) setRefusal({ kind: "publish", items });
      else if (isPublishedRefusal(error)) {
        setRefusal({ kind: "write", title, lines: [C.publishedReadOnly] });
        await load();
      } else if (isStale(error)) {
        setRefusal({ kind: "write", title, lines: [target?.stale ?? C.stale] });
        await load();
      } else {
        const formatAt = formatsOf(target?.payload);
        const lines = refusedFieldLines(error, formatAt, target?.form);
        const fieldErrors = asRefusal(error).fieldErrors ?? [];
        if (target) {
          setContentErrors({
            key: target.key,
            errors: contentErrorsOf(fieldErrors, target.form),
          });
          setQuestionErrors({
            key: target.key,
            errors: questionErrorsOf(fieldErrors, formatAt),
          });
          const partner = partnerRefusal(error);
          if (partner) setPartnerError({ key: target.key, text: partner });
        }
        // EARS-28 — a corrective step refused because it left the course: the
        // picker re-reads the course's steps, keeping the open form's draft.
        if (fieldErrors.some((f) => f.path.endsWith(".correctiveStepId")))
          await refreshCourseSteps();
        setRefusal({
          kind: "write",
          title,
          lines: lines.length > 0 ? lines : [target?.failed ?? C.failed],
        });
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function uploadAudio(
    stepId: string,
    file: File,
    version: number,
    base: number,
    refused?: string,
  ): Promise<boolean> {
    setAudioUpload({ stepId, percent: 0 });
    const uploaded = await write(
      () =>
        ownWrite(
          stepId,
          [base, version],
          transport.setStepMedia(stepId, file, version, (percent) =>
            setAudioUpload({ stepId, percent }),
          ),
        ),
      false,
      {
        key: stepId,
        form: "podcast",
        failed: CC.podcastUploadFailed,
        stale: CC.staleStep,
        ...(refused ? { refused } : {}),
      },
    );
    setAudioUpload(null);
    return uploaded;
  }

  /** The fields first: a refused one sends no file, and the upload asserts the version they made. */
  async function savePodcast(
    step: LearningStepAdmin,
    changes: UpdateLearningStepRequest | null,
    file: File | null,
    base: number,
  ): Promise<boolean> {
    let { version } = step;
    if (changes) {
      const saved = await write(
        async () => {
          version = await ownWrite(
            step.id,
            [base, version],
            transport.updateStep(step.id, changes, version),
          );
        },
        false,
        { key: step.id, form: "podcast", stale: CC.staleStep },
      );
      if (!saved) return false;
    }
    if (!file) return true;
    return uploadAudio(
      step.id,
      file,
      version,
      base,
      changes ? CC.savedWithoutFile : undefined,
    );
  }

  /** A created step stays created: a failed upload leaves its file picked in the step's row. */
  async function addStep(
    body: CreateLearningStepRequest,
    audio: File | null,
  ): Promise<boolean> {
    let created: LearningStepAdmin | undefined;
    const added = await write(
      async () => {
        created = await transport.createStep(body);
      },
      false,
      {
        key: "new",
        payload: body.payload,
        ...(body.type === "podcast" ? { form: "podcast" as const } : {}),
      },
    );
    if (added && created && audio) {
      const { id, version } = created;
      const sent = await uploadAudio(
        id,
        audio,
        version,
        version,
        CC.addedWithoutFile,
      );
      if (!sent) setKeptAudio({ stepId: id, file: audio });
    }
    return added;
  }

  if (loadFailed)
    return (
      <Alert variant="danger" data-testid="lesson-load-error">
        {C.loadFailed}{" "}
        <Button variant="link" onClick={() => void load()}>
          {C.retry}
        </Button>
      </Alert>
    );
  if (!lesson)
    return (
      <div
        aria-busy="true"
        aria-label={C.loading}
        className="flex flex-col gap-3"
      >
        <div className="h-8 w-2/3">
          <Skeleton className="h-full w-full" />
        </div>
        <div className="h-24 w-full">
          <Skeleton className="h-full w-full" />
        </div>
      </div>
    );

  const steps = lesson.steps;
  // EARS-4 — a published lesson's steps take no write until it is unpublished.
  const editable = lesson.state === "draft";
  const move = (index: number, delta: number) => {
    const ids = steps.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved!);
    return write(
      () => transport.reorderSteps(lesson.id, ids, lesson.version),
      true,
    );
  };

  return (
    <div className="flex flex-col gap-6" data-testid="lesson-composition">
      {courseHref ? (
        <div>
          <Link href={courseHref} variant="standalone">
            {C.back}
          </Link>
        </div>
      ) : null}
      <header className="flex flex-col gap-2">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <h1 className="min-w-0 break-words text-xl font-extrabold text-foreground">
            {lesson.title}
          </h1>
          <Badge
            variant={lesson.state === "published" ? "success" : "label"}
            data-testid="lesson-state"
          >
            {LESSON_STATE_LABEL[lesson.state]}
          </Badge>
        </div>
        {lesson.teaser ? (
          <p className="text-sm text-muted-foreground">{lesson.teaser}</p>
        ) : null}
        {lesson.description ? (
          <p className="text-sm text-foreground">{lesson.description}</p>
        ) : null}
        <p className="text-sm text-muted-foreground">
          {C.lessonDuration(lesson.durationMin)}
        </p>
        {rulesHref ? (
          <Link href={rulesHref("lesson", lesson.id)} variant="standalone">
            {R.heading("lesson")}
          </Link>
        ) : null}
      </header>

      {refusal?.kind === "publish" ? (
        <Alert variant="danger" data-testid="publish-refusal">
          <p className="font-bold">{C.publishRefused}</p>
          <ul className="mt-1 list-disc pl-5">
            {refusal.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {refusal?.kind === "write" ? (
        <Alert variant="danger" data-testid="write-refusal">
          <p className="font-bold">{refusal.title}</p>
          <ul className="mt-1 list-disc pl-5">
            {refusal.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      {!editable ? (
        <Alert variant="info" data-testid="lesson-read-only">
          {C.publishedReadOnly}
        </Alert>
      ) : null}

      <div className="flex flex-wrap gap-3">
        {lesson.state === "draft" ? (
          <Button
            disabled={busy}
            onClick={() =>
              void write(
                () => transport.publishLesson(lesson.id, lesson.version),
                true,
              )
            }
          >
            {C.publish}
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void write(
                () => transport.unpublishLesson(lesson.id, lesson.version),
                true,
              )
            }
          >
            {C.unpublish}
          </Button>
        )}
      </div>

      <section
        aria-labelledby="lesson-steps-heading"
        className="flex flex-col gap-3"
      >
        <h2
          id="lesson-steps-heading"
          className="text-lg font-bold text-foreground"
        >
          {C.stepsHeading}
        </h2>
        {steps.length === 0 ? (
          <p className="text-sm text-muted-foreground">{C.noSteps}</p>
        ) : null}
        <ol className="flex flex-col gap-3">
          {steps.map((step, i) => (
            <StepRow
              // A content step's row outlives its versions: it holds the draft.
              key={isContentStep(step) ? step.id : `${step.id}:${step.version}`}
              step={step}
              content={{
                step,
                busy,
                editable,
                errors: contentErrorsFor(step.id),
                cardErrors: (cardId) =>
                  contentErrorsFor(`${step.id}/${cardId}`),
                onShift: clearContentErrors(step.id),
                ownVersionAfter: ownVersionAfter(step.id),
                onSave: (body, base) =>
                  write(
                    () =>
                      ownWrite(
                        step.id,
                        [base, step.version],
                        transport.updateStep(step.id, body, step.version),
                      ),
                    false,
                    { key: step.id, stale: CC.staleStep },
                  ),
                onCardImage: (cardId, no, image) =>
                  write(
                    () =>
                      ownWrite(
                        step.id,
                        [step.version],
                        image
                          ? transport.setCardImage(
                              step.id,
                              cardId,
                              image.file,
                              image.alt,
                              step.version,
                            )
                          : transport.removeCardImage(
                              step.id,
                              cardId,
                              step.version,
                            ),
                      ),
                    false,
                    {
                      key: `${step.id}/${cardId}`,
                      form: { cardNo: no },
                      stale: CC.staleStep,
                    },
                  ),
                onPodcast: (changes, file, base) =>
                  savePodcast(step, changes, file, base),
                uploadPercent:
                  audioUpload?.stepId === step.id ? audioUpload.percent : null,
                keptFile: keptAudio?.stepId === step.id ? keptAudio.file : null,
              }}
              rulesHref={rulesHref}
              no={i + 1}
              lessonNo={lesson.position}
              stepCount={steps.length}
              published={lesson.state === "published"}
              watchedPercent={watchedPercent}
              transport={transport}
              onSeriesSave={(payload) =>
                void write(() =>
                  transport.updateStep(step.id, { payload }, step.version),
                )
              }
              onReload={load}
              onPartSource={(partId, body) =>
                void write(() =>
                  transport.setSeriesPartSource(
                    step.id,
                    partId,
                    body,
                    step.version,
                  ),
                )
              }
              last={i === steps.length - 1}
              busy={busy}
              editable={editable}
              threshold={threshold}
              providerLabels={providerLabels}
              onUp={() => void move(i, -1)}
              onDown={() => void move(i, 1)}
              onRemove={() =>
                void write(() => transport.removeStep(step.id, step.version))
              }
              onSource={(body) =>
                void write(() =>
                  transport.setStepSource(step.id, body, step.version),
                )
              }
              onUpload={(file) =>
                void write(() =>
                  transport.setStepMedia(step.id, file, step.version),
                )
              }
              partnerField={partnerField}
              partnerError={partnerErrorFor(step.id)}
              onPartner={(partnerOrganisationId) =>
                void write(
                  () =>
                    transport.updateStep(
                      step.id,
                      { partnerOrganisationId },
                      step.version,
                    ),
                  false,
                  { key: step.id },
                )
              }
              courseSteps={lesson.courseSteps}
              questionErrors={errorsFor(step.id)}
              onQuestionsShift={clearErrorsOf(step.id)}
              onSaveQuestions={(body) =>
                write(
                  () => transport.updateStep(step.id, body, step.version),
                  false,
                  { key: step.id, payload: body.payload },
                )
              }
              onQuestionImage={(questionId, file, alt) =>
                void write(() =>
                  transport.setQuestionMedia(
                    questionId,
                    file,
                    alt,
                    step.version,
                  ),
                )
              }
            />
          ))}
        </ol>
      </section>

      {editable ? (
        <AddStepForm
          lessonId={lesson.id}
          courseSteps={lesson.courseSteps}
          busy={busy}
          questionErrors={errorsFor("new")}
          onQuestionsShift={clearErrorsOf("new")}
          experts={transport}
          partnerField={partnerField}
          partnerError={partnerErrorFor("new")}
          contentErrors={contentErrorsFor("new")}
          onContentShift={clearContentErrors("new")}
          onAdd={addStep}
        />
      ) : null}

      <LessonFeedback
        key={lesson.id}
        lessonId={lesson.id}
        transport={transport}
      />
    </div>
  );
}

function StepRow({
  step,
  content,
  courseSteps,
  no,
  last,
  busy,
  editable,
  threshold,
  providerLabels,
  onUp,
  onDown,
  onRemove,
  onSource,
  onUpload,
  questionErrors,
  onQuestionsShift,
  onSaveQuestions,
  onQuestionImage,
  rulesHref,
  lessonNo,
  stepCount,
  published,
  watchedPercent,
  transport,
  onSeriesSave,
  onPartSource,
  onReload,
  partnerField,
  partnerError,
  onPartner,
}: {
  /** The card, case and podcast forms' share of the row. */
  content: ContentStepPort;
  partnerField: PartnerField | undefined;
  partnerError: string | null;
  onPartner: (partnerOrganisationId: string | null) => void;
  lessonNo: number;
  stepCount: number;
  published: boolean;
  watchedPercent: number;
  transport: LearningAdminTransport;
  onSeriesSave: Parameters<typeof SeriesStepEditor>[0]["onSave"];
  onPartSource: Parameters<typeof SeriesStepEditor>[0]["onPartSource"];
  /** Re-read the lesson (a video upload's state, EARS-46). */
  onReload: () => Promise<void>;
  questionErrors: QuestionErrors;
  onQuestionsShift: () => void;
  /** Resolves `true` once the write is saved (the editor then closes). */
  onSaveQuestions: (body: UpdateLearningStepRequest) => Promise<boolean>;
  onQuestionImage: (questionId: string, file: File, alt: string) => void;
  rulesHref?: LessonCompositionScreenProps["rulesHref"];
  step: LearningStepAdmin;
  courseSteps: LearningLessonAdmin["courseSteps"];
  no: number;
  last: boolean;
  busy: boolean;
  editable: boolean;
  threshold: number | null;
  providerLabels: Record<StreamProvider, string>;
  onUp: () => void;
  onDown: () => void;
  onRemove: () => void;
  onSource: Parameters<typeof StepSourceForm>[0]["onSave"];
  onUpload: (file: File) => void;
}) {
  const [editing, setEditing] = useState(false);
  const questions = step.type === "test" ? (step.questions ?? []) : [];
  return (
    <li data-testid={`step-row-${no}`}>
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-col gap-1">
              <p className="min-w-0 break-words font-bold text-foreground">
                {C.stepLine(
                  no,
                  step.type === "test"
                    ? C.testKindLabel[storedTestKind(step)]
                    : STEP_TYPE_LABEL[step.type],
                  step.title,
                  step.durationMin,
                )}
              </p>
              {rulesHref ? (
                <Link href={rulesHref("step", step.id)} variant="standalone">
                  {R.stepRules(no)}
                </Link>
              ) : null}
            </div>
            {editable ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={C.upLabel(no)}
                  disabled={busy || no === 1}
                  onClick={onUp}
                >
                  {C.up}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={C.downLabel(no)}
                  disabled={busy || last}
                  onClick={onDown}
                >
                  {C.down}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  aria-label={C.removeLabel(no)}
                  disabled={busy}
                  onClick={onRemove}
                >
                  {C.remove}
                </Button>
              </div>
            ) : null}
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-3">
            {step.type === "test" && step.questions ? (
              <p className="text-sm text-muted-foreground">
                {C.testLine(step.questions.length, threshold)}
              </p>
            ) : null}
            {step.type === "test" && !editing ? (
              <ol className="flex flex-col gap-3">
                {questions.map((q, qi) => (
                  <li key={q.id} className="flex flex-col gap-2">
                    <p className="min-w-0 break-words text-sm text-foreground">
                      {C.questionLine(qi + 1, QUESTION_FORMAT_LABEL[q.format], q.text)}
                    </p>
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
            ) : null}
            {step.type === "test" && editable && !editing ? (
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={C.editQuestionsLabel(no)}
                  disabled={busy}
                  onClick={() => setEditing(true)}
                >
                  {C.editQuestions}
                </Button>
              </div>
            ) : null}
            {step.type === "test" && editable && editing ? (
              <TestQuestionsForm
                step={step}
                courseSteps={courseSteps}
                busy={busy}
                questionErrors={questionErrors}
                onQuestionsShift={onQuestionsShift}
                onSave={async (body) => {
                  // Saved: close the editor, so the next edit re-reads the
                  // saved questions (their new ids) and the image form shows.
                  if (await onSaveQuestions(body)) setEditing(false);
                }}
                onCancel={() => setEditing(false)}
              />
            ) : null}
            {step.type === "interactive-series" ? (
              <SeriesStepEditor
                step={step}
                no={no}
                lessonNo={lessonNo}
                stepCount={stepCount}
                published={published}
                busy={busy}
                port={transport}
                providerLabels={providerLabels}
                watchedPercent={watchedPercent}
                onSave={onSeriesSave}
                onPartSource={onPartSource}
                onReload={onReload}
              />
            ) : null}
            {step.source ? (
              <p className="text-sm text-muted-foreground">
                {C.sourceSet(
                  providerLabels[step.source.provider],
                  step.source.embedRef,
                )}
              </p>
            ) : null}
            {step.type === "video" ? (
              <VideoUploadField
                id={`step-${step.id}`}
                stepId={step.id}
                upload={step.videoUpload}
                editable={editable}
                busy={busy}
                port={transport}
                onChanged={onReload}
              />
            ) : null}
            {step.media ? (
              <p className="text-sm text-muted-foreground">
                {C.fileSet(step.media.contentType, step.media.sizeBytes)}
              </p>
            ) : null}
            {isContentStep(step) ? <ContentStepEditor {...content} /> : null}
            {!editable && step.partnerOrganisationId ? (
              <p className="text-sm text-muted-foreground">
                {C.partnerMaterial}
              </p>
            ) : null}
            {editable ? (
              <>
                {partnerField ? (
                  <StepPartnerForm
                    step={step}
                    busy={busy}
                    error={partnerError}
                    partnerField={partnerField}
                    onSave={onPartner}
                  />
                ) : null}
                <StepSourceForm
                  step={step}
                  busy={busy}
                  providerLabels={providerLabels}
                  onSave={onSource}
                />
                {step.type === "podcast" ? null : (
                  <StepFileForm step={step} busy={busy} onUpload={onUpload} />
                )}
              </>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </li>
  );
}
