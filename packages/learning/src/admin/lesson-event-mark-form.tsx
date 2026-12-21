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
  Input,
  Label,
} from "@ds/design-system";
import { EmailIdentifierSchema, type LearningLessonEventMark } from "@ds/schemas";

import { LESSON_EVENT_COPY } from "./admin-copy";

const C = LESSON_EVENT_COPY.mark;

/**
 * 024 EARS-65 — one doctor's participation in a required event recorded by
 * hand: the account's exact email, checked for its shape on submit, one confirmation that names the doctor and
 * the event, then what the server did — a repeat changes nothing and says so.
 */
export function LessonEventMarkForm({
  id,
  title,
  busy,
  error: refused,
  onErrorClear,
  onMark,
}: {
  id: string;
  title: string;
  busy: boolean;
  error: string | null;
  onErrorClear: () => void;
  /** Null on a refusal, which then stands in `error`. */
  onMark: (email: string) => Promise<LearningLessonEventMark | null>;
}) {
  const [email, setEmail] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [malformed, setMalformed] = useState(false);
  const [result, setResult] = useState<{ email: string; recorded: boolean } | null>(null);
  const field = `lesson-event-${id}-mark`;
  const doctor = email.trim();
  const error = malformed ? C.malformed : refused;

  async function mark() {
    setConfirming(false);
    const answer = await onMark(doctor);
    if (!answer) return;
    setResult({ email: doctor, recorded: answer.recorded });
    setEmail("");
  }

  return (
    <form
      className="flex flex-col gap-1.5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setResult(null);
        // The confirmation promises a mark that cannot be undone: only for an address.
        const valid = EmailIdentifierSchema.safeParse(doctor).success;
        setMalformed(!valid);
        if (valid) setConfirming(true);
      }}
    >
      <Label htmlFor={field}>{C.field}</Label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <Input
            id={field}
            type="email"
            autoComplete="off"
            value={email}
            disabled={busy}
            aria-invalid={error !== null}
            aria-describedby={error ? `${field}-error` : `${field}-hint`}
            onChange={(e) => {
              setEmail(e.target.value);
              setMalformed(false);
              setResult(null);
              onErrorClear();
            }}
          />
        </div>
        <Button type="submit" size="field" variant="outline" disabled={busy || doctor === ""}>
          {C.open}
        </Button>
      </div>
      {error ? (
        <p id={`${field}-error`} className="text-sm text-destructive-text">
          {error}
        </p>
      ) : (
        <p id={`${field}-hint`} className="text-sm text-muted-foreground">
          {C.hint}
        </p>
      )}
      <div role="status">
        {result ? (
          <Alert role="note" variant={result.recorded ? "success" : "info"}>
            {result.recorded ? C.recorded(result.email, title) : C.already(result.email, title)}
          </Alert>
        ) : null}
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent data-testid="lesson-event-mark-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{C.confirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>{C.confirm(doctor, title)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{C.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void mark()}>{C.apply}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
