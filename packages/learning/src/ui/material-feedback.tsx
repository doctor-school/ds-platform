"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { LEARNING_FEEDBACK_TEXT_MAX } from "@ds/schemas";
import { Alert, Button, Label, Link, Textarea } from "@ds/design-system";

import { createLearningClient, LearningClientError } from "../client/index";
import { useHydrated } from "./hydrated";
import { LEARNING_UI_COPY as C } from "./learning-ui-copy";

// 024 EARS-23 — «отзыв о материале партнёра» of
// `design-source/doctor-lesson.dc.html`: the link opens the form in place, a
// failed send keeps the text, a stored one is replaced by the thanks. The canvas
// does not draw the refusal past the daily limit: it takes the failure's alert.

export function MaterialFeedback({ stepId }: { stepId: string }) {
  const hydrated = useHydrated();
  const id = useId();
  const noteId = `${id}-note`;
  const [phase, setPhase] = useState<"link" | "form" | "sent">("link");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // One key per text: a retry after a lost answer is the same send to the API.
  const keys = useRef(new Map<string, string>());

  const link = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const thanks = useRef<HTMLDivElement>(null);
  // The focus follows the block the doctor's own action opened, never the first render.
  const shown = useRef(phase);
  useEffect(() => {
    if (shown.current === phase) return;
    shown.current = phase;
    ({ link, form: field, sent: thanks })[phase].current?.focus();
  }, [phase]);
  // «Отправить отзыв» is disabled while it sends: a failure hands the focus to the kept text.
  useEffect(() => {
    if (failed) field.current?.focus();
  }, [failed]);

  const sendable = text.trim() !== "" && text.length <= LEARNING_FEEDBACK_TEXT_MAX;
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!sendable || sending) return;
    setFailed(null);
    setSending(true);
    const sent = text.trim();
    const key = keys.current.get(sent) ?? crypto.randomUUID();
    keys.current.set(sent, key);
    createLearningClient()
      .sendFeedback(stepId, { text: sent }, key)
      .then(() => setPhase("sent"))
      .catch((error: unknown) =>
        setFailed(
          error instanceof LearningClientError && error.code === "LEARNING_FEEDBACK_LIMIT_REACHED"
            ? C.feedbackLimit
            : C.feedbackFailed,
        ),
      )
      .finally(() => setSending(false));
  };
  const cancel = () => {
    setText("");
    setFailed(null);
    setPhase("link");
  };

  if (phase === "sent") {
    return (
      <Alert ref={thanks} tabIndex={-1} variant="success">
        {C.feedbackSent}
      </Alert>
    );
  }
  if (phase === "link") {
    return (
      <div>
        <Link asChild size="sm">
          <button ref={link} type="button" disabled={!hydrated} onClick={() => setPhase("form")}>
            {C.feedbackOpen}
          </button>
        </Link>
      </div>
    );
  }
  return (
    <form noValidate onSubmit={send} className="flex flex-col gap-3 border-t border-hairline pt-4">
      <Label htmlFor={id}>
        <span className="text-base font-extrabold leading-snug">{C.feedbackLabel}</span>
      </Label>
      {failed ? <Alert variant="danger">{failed}</Alert> : null}
      <Textarea
        ref={field}
        id={id}
        rows={4}
        value={text}
        readOnly={sending}
        onChange={(e) => setText(e.target.value)}
        placeholder={C.feedbackPlaceholder}
        aria-describedby={noteId}
        maxLength={LEARNING_FEEDBACK_TEXT_MAX}
        showCounter
        // The canvas draws no counter: the limit speaks only once it is passed.
        formatCounter={(left, _used, max) => (left < 0 ? C.feedbackTooLong(max, -left) : "")}
      />
      <p id={noteId} className="m-0 max-w-xl text-sm leading-prose text-muted-foreground">
        {C.feedbackNote}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={!sendable || sending}>
          {C.feedbackSend}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={sending} onClick={cancel}>
          {C.feedbackCancel}
        </Button>
      </div>
    </form>
  );
}
