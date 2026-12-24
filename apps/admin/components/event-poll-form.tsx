"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, Input, Label, Radio, Textarea } from "@ds/design-system";
import { FormError } from "@ds/design-system/form";
import {
  EVENT_POLL_KINDS,
  EVENT_POLL_OPTION_MAX,
  EVENT_POLL_OPTIONS_MAX,
  EVENT_POLL_OPTIONS_MIN,
  EVENT_POLL_QUESTION_MAX,
  type CreateEventPollRequest,
  type EventPollAdmin,
} from "@ds/schemas";
import { moveOption, pollDraftErrors } from "@/lib/event-polls";

interface OptionField {
  key: number;
  label: string;
}

/**
 * 052 EARS-1 — a draft poll being written: the question, 2 to 10 options in
 * their order and the kind. The entries live here alone, so a new read of the
 * polls never touches them. The reasons at the fields come from the contract the
 * server applies; they appear on the first attempt to save and follow the text
 * from then on.
 */
export function EventPollForm({
  poll,
  busy,
  onSubmit,
  onCancel,
}: {
  /** The draft to change; absent for a new poll. */
  poll?: EventPollAdmin;
  busy: boolean;
  onSubmit: (values: CreateEventPollRequest) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("eventPolls.form");
  const tKind = useTranslations("eventPolls.kinds");
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [question, setQuestion] = useState(poll?.question ?? "");
  const [kind, setKind] = useState(poll?.kind ?? "single");
  const [options, setOptions] = useState<OptionField[]>(() =>
    (poll?.options.map((option) => option.label) ?? ["", ""]).map(
      (label, key) => ({ key, label }),
    ),
  );
  const nextKey = useRef(options.length);
  const [attempted, setAttempted] = useState(false);
  const [moved, setMoved] = useState("");
  // The control to focus once the changed list is on the screen: a moved or a
  // removed row would otherwise drop the focus of a keyboard user.
  const pendingFocus = useRef<string | null>("question");

  const draft = {
    question,
    kind,
    options: options.map((option) => option.label),
  };
  const errors = attempted ? pollDraftErrors(draft) : null;

  function focus(control: string) {
    form.current
      ?.querySelector<HTMLElement>(`[data-control="${control}"]`)
      ?.focus();
  }

  useEffect(() => {
    if (pendingFocus.current === null) return;
    focus(pendingFocus.current);
    pendingFocus.current = null;
  });

  function move(index: number, direction: "up" | "down") {
    const target = direction === "up" ? index - 1 : index + 1;
    // At the end of the list the pressed button is disabled; its pair is not.
    const side =
      target === 0 ? "down" : target === options.length - 1 ? "up" : direction;
    pendingFocus.current = `${side}-${options[index]!.key}`;
    setOptions(moveOption(options, index, direction));
    setMoved(t("moved", { position: target + 1, count: options.length }));
  }

  function remove(index: number) {
    const rest = options.filter((_, i) => i !== index);
    pendingFocus.current = `option-${rest[Math.min(index, rest.length - 1)]!.key}`;
    setOptions(rest);
  }

  function add() {
    const key = nextKey.current++;
    pendingFocus.current = `option-${key}`;
    setOptions([...options, { key, label: "" }]);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const found = pollDraftErrors(draft);
    if (found) {
      setAttempted(true);
      const first = options.findIndex((_, i) => found.options[i]);
      focus(found.question ? "question" : `option-${options[first]?.key}`);
      return;
    }
    onSubmit(draft);
  }

  const questionError = errors?.question;
  return (
    <form
      ref={form}
      className="flex flex-col gap-5"
      aria-labelledby={`${id}-title`}
      data-testid="event-poll-form"
      onSubmit={submit}
      noValidate
    >
      <h3
        id={`${id}-title`}
        className="text-base font-extrabold text-foreground"
      >
        {t(poll ? "titleEdit" : "titleNew")}
      </h3>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-question`}>{t("question")}</Label>
        <Textarea
          id={`${id}-question`}
          rows={2}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          aria-invalid={questionError ? true : undefined}
          aria-describedby={`${id}-question-note`}
          data-control="question"
          data-testid="event-poll-question-field"
        />
        <div id={`${id}-question-note`} className="flex flex-col gap-1.5">
          {questionError ? (
            <FormError data-testid="event-poll-question-error">
              {t(`errors.question.${questionError}`, {
                max: EVENT_POLL_QUESTION_MAX,
              })}
            </FormError>
          ) : null}
          <p className="text-xs text-muted-foreground">{t("privacy")}</p>
        </div>
      </div>

      <fieldset className="flex flex-col">
        <legend className="mb-2.5 text-xs font-bold text-foreground">
          {t("kind")}
        </legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2.5">
          {EVENT_POLL_KINDS.map((value) => (
            <Radio
              key={value}
              name={`${id}-kind`}
              value={value}
              checked={kind === value}
              onChange={() => setKind(value)}
              data-testid={`event-poll-kind-${value}`}
            >
              {tKind(value)}
            </Radio>
          ))}
        </div>
      </fieldset>

      <fieldset
        className="flex min-w-0 flex-col"
        aria-describedby={`${id}-options-hint`}
      >
        <legend className="mb-1.5 text-xs font-bold text-foreground">
          {t("options")}
        </legend>
        <p
          id={`${id}-options-hint`}
          className="mb-3 text-xs text-muted-foreground"
        >
          {t("optionsHint")}
        </p>
        <ol className="flex flex-col gap-4">
          {options.map((option, index) => {
            const error = errors?.options[index];
            const position = index + 1;
            const field = `${id}-option-${option.key}`;
            return (
              <li
                key={option.key}
                className="flex flex-col gap-1.5"
                data-testid="event-poll-option"
              >
                <Label htmlFor={field}>{t("option", { position })}</Label>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Input
                      id={field}
                      value={option.label}
                      onChange={(event) => {
                        const label = event.target.value;
                        setOptions(
                          options.map((o) =>
                            o.key === option.key ? { ...o, label } : o,
                          ),
                        );
                      }}
                      aria-invalid={error ? true : undefined}
                      aria-describedby={error ? `${field}-error` : undefined}
                      data-control={`option-${option.key}`}
                      data-testid={`event-poll-option-${position}`}
                    />
                    {error ? (
                      <FormError
                        id={`${field}-error`}
                        data-testid={`event-poll-option-error-${position}`}
                      >
                        {t(`errors.option.${error}`, {
                          max: EVENT_POLL_OPTION_MAX,
                        })}
                      </FormError>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={t("upOf", { position })}
                      disabled={index === 0}
                      onClick={() => move(index, "up")}
                      data-control={`up-${option.key}`}
                      data-testid={`event-poll-option-up-${position}`}
                    >
                      {t("up")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={t("downOf", { position })}
                      disabled={index === options.length - 1}
                      onClick={() => move(index, "down")}
                      data-control={`down-${option.key}`}
                      data-testid={`event-poll-option-down-${position}`}
                    >
                      {t("down")}
                    </Button>
                    {options.length > EVENT_POLL_OPTIONS_MIN ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={t("removeOf", { position })}
                        onClick={() => remove(index)}
                        data-testid={`event-poll-option-remove-${position}`}
                      >
                        {t("remove")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
        <p className="sr-only" role="status">
          {moved}
        </p>
        <div className="mt-4">
          {options.length < EVENT_POLL_OPTIONS_MAX ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={add}
              data-testid="event-poll-option-add"
            >
              {t("addOption")}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">{t("optionsFull")}</p>
          )}
        </div>
      </fieldset>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy} data-testid="event-poll-save">
          {t("save")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={busy}
          onClick={onCancel}
          data-testid="event-poll-cancel"
        >
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
