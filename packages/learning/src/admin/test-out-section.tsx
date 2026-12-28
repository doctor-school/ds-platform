"use client";

import { useState } from "react";
import {
  Alert,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  CardContent,
  CardHeader,
  Link,
} from "@ds/design-system";
import type { LearningLessonAdmin, LearningTestOutInput } from "@ds/schemas";

import {
  ADMIN_COPY as C,
  RULES_COPY as R,
  TEST_OUT_COPY as T,
} from "./admin-copy";
import type { QuestionErrors } from "./question-editor";
import { QuestionList, QuestionsForm } from "./step-forms";

// 024 EARS-20 / EARS-28 — the lesson's test-out test. It is no step, so it has
// its own section outside the step list; its questions are the test step's form
// and list. Every write goes under the lesson's version.

export function TestOutSection({
  testOut,
  courseSteps,
  busy,
  editable,
  threshold,
  allowed,
  rulesHref,
  errors,
  publishErrors,
  onQuestionsShift,
  onSave,
  onRemove,
  onQuestionImage,
}: {
  testOut: LearningLessonAdmin["testOut"];
  courseSteps: LearningLessonAdmin["courseSteps"];
  busy: boolean;
  editable: boolean;
  threshold: number | null;
  /** The `testOut.allowed` resolved at the lesson; null = not read. */
  allowed: boolean | null;
  /** The lesson's rules editor, when the host has one. */
  rulesHref: string | undefined;
  /** The refused save's errors, by the question's place in the draft it sent. */
  errors: QuestionErrors;
  /** The refused publish's errors, by the question's place in the stored test. */
  publishErrors: QuestionErrors;
  onQuestionsShift: () => void;
  /** Resolves `true` once the write is saved. */
  onSave: (body: LearningTestOutInput) => Promise<boolean>;
  onRemove: () => void;
  onQuestionImage: (questionId: string, file: File, alt: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  // The draft's questions no longer stand where the stored ones do.
  const [shifted, setShifted] = useState(false);
  const [removing, setRemoving] = useState(false);
  const questions = testOut?.questions ?? [];
  const open = () => {
    setShifted(false);
    setEditing(true);
  };
  return (
    <section
      aria-labelledby="lesson-test-out-heading"
      className="flex flex-col gap-3"
    >
      <h2
        id="lesson-test-out-heading"
        className="text-lg font-bold text-foreground"
      >
        {T.heading}
      </h2>
      <p className="text-sm text-muted-foreground">{T.about}</p>
      {allowed === false ? (
        <Alert variant="info" data-testid="test-out-off">
          <p>{T.off}</p>
          {rulesHref ? (
            <Link href={rulesHref} variant="standalone">
              {R.heading("lesson")}
            </Link>
          ) : null}
        </Alert>
      ) : null}
      {editable && !testOut && !editing ? (
        <div>
          <Button variant="outline" disabled={busy} onClick={open}>
            {T.add}
          </Button>
        </div>
      ) : null}
      {testOut || (editable && editing) ? (
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="min-w-0 text-sm text-muted-foreground">
                {testOut ? C.testLine(questions.length, threshold) : T.newTest}
              </p>
              {editable && testOut ? (
                <div>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => setRemoving(true)}
                  >
                    {T.remove}
                  </Button>
                </div>
              ) : null}
            </div>
          </CardHeader>
          <CardContent>
            {editable && editing ? (
              <QuestionsForm
                idPrefix="test-out"
                testId="edit-test-out"
                stored={questions}
                courseSteps={courseSteps}
                busy={busy}
                questionErrors={
                  shifted ? errors : { ...publishErrors, ...errors }
                }
                onQuestionsShift={() => {
                  setShifted(true);
                  onQuestionsShift();
                }}
                onSave={async (body) => {
                  if (await onSave(body)) setEditing(false);
                }}
                onCancel={() => setEditing(false)}
              />
            ) : (
              <div className="flex flex-col gap-3">
                <QuestionList
                  questions={questions}
                  errors={publishErrors}
                  busy={busy}
                  editable={editable}
                  onQuestionImage={onQuestionImage}
                />
                {editable ? (
                  <div>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={T.editLabel}
                      disabled={busy}
                      onClick={open}
                    >
                      {C.editQuestions}
                    </Button>
                  </div>
                ) : null}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent data-testid="test-out-remove-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{T.removeTitle}</AlertDialogTitle>
            <AlertDialogDescription>{T.removeText}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{C.cancelEdit}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onRemove}>
              {T.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
