"use client";

import { useState } from "react";
import { Alert, Badge, Button, Card, CardContent, CardHeader, Label, NativeSelect } from "@ds/design-system";
import type {
  LearningEarnedProgress,
  LearningLessonEventAdmin,
  LearningLessonEventMark,
  LearningRuleChangePreview,
  PreviewLearningLessonEventRequest,
} from "@ds/schemas";

import { LESSON_EVENT_COPY as C } from "./admin-copy";
import type { EventField } from "./event-field";
import { LessonEventMarkForm } from "./lesson-event-mark-form";
import type { LessonEventRefusal } from "./refusals";
import { RuleChangeDialog } from "./rule-change-dialog";

const FIELD = "lesson-event";

/** One change of the lesson's events, as the preview and the writes both take it. */
export type LessonEventChange = PreviewLearningLessonEventRequest;
/** Which form a refusal belongs to: the one that adds, a row's or a row's mark by hand. */
export type LessonEventForm = "add" | `event:${string}` | `mark:${string}`;

/** What a participation control holds: `optional`, `required` or the id of the row it stands in for. */
type Participation = "optional" | "required" | (string & {});
const participationOf = (e: LearningLessonEventAdmin): Participation => e.substituteForId ?? e.participation;
const participationBody = (value: Participation) =>
  value === "optional"
    ? { participation: "optional" as const, substituteForId: null }
    : { participation: "required" as const, substituteForId: value === "required" ? null : value };

export interface LessonEventsSectionProps {
  events: readonly LearningLessonEventAdmin[];
  field: EventField;
  busy: boolean;
  error: (LessonEventRefusal & { form: LessonEventForm }) | null;
  onErrorClear: () => void;
  /** EARS-65 — what this staff member may do about what the course requires. */
  requirements: {
    /** The course was ever published: a change of what it requires goes through the change dialog. */
    ruleChange: boolean;
    /** The lesson was published once: the change dialog asks about earned completions. */
    inForce: boolean;
    /** The lesson was published once and is hidden now: nobody changes what it requires until it is published. */
    held: boolean;
    /** Why they may not change it; null = they may. */
    readOnly: string | null;
    canMark: boolean;
  };
  /** Both resolve to null / `false` on a refusal, which then stands in `error`. */
  onPreview: (change: LessonEventChange, form: LessonEventForm) => Promise<LearningRuleChangePreview | null>;
  onChange: (change: LessonEventChange, form: LessonEventForm, earned: LearningEarnedProgress) => Promise<boolean>;
  onMark: (lessonEventId: string, email: string) => Promise<LearningLessonEventMark | null>;
  onOrder: (lessonEventIds: string[]) => void;
}

/**
 * 024 EARS-61, EARS-65 — the events of a lesson: added through the host's
 * picker, put in order, set as optional, required or standing in for a required
 * one, and taken off, on a draft and on a published lesson alike (an event is
 * no step). Rows are numbered by their order: stored positions may have gaps.
 * The reason a write was refused stands on the control it concerns.
 */
export function LessonEventsSection({
  events,
  field,
  busy,
  error,
  onErrorClear,
  requirements,
  onPreview,
  onChange,
  onMark,
  onOrder,
}: LessonEventsSectionProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState<Participation>("optional");
  const [pending, setPending] = useState<{
    change: LessonEventChange;
    form: LessonEventForm;
    preview: LearningRuleChangePreview;
    done: () => void;
  } | null>(null);

  const move = (index: number, delta: number) => {
    const ids = events.map((e) => e.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved!);
    onOrder(ids);
  };
  const save = async (
    { change, form, done }: { change: LessonEventChange; form: LessonEventForm; done: () => void },
    earned: LearningEarnedProgress = "keep",
  ) => {
    if (await onChange(change, form, earned)) done();
  };
  /** Saves at once, or asks through the change dialog first when what the course requires changes. */
  const request = async (change: LessonEventChange, form: LessonEventForm, requires: boolean, done: () => void) => {
    if (!requires || !requirements.ruleChange) return save({ change, form, done });
    const preview = await onPreview(change, form);
    if (preview) setPending({ change, form, preview, done });
  };

  const addError = error?.form === "add" ? error : null;
  const pickerError = addError?.field === "event" ? addError.text : null;
  const addingError = addError?.field === "participation" ? addError.text : null;
  // A row it stood in for may have gone or found its substitute since it was picked.
  const targets = events.filter((e) => e.needsAction?.substituteAllowed);
  const addingNow =
    !requirements.held && (adding === "required" || targets.some((t) => t.id === adding)) ? adding : "optional";

  return (
    <section aria-labelledby="lesson-events-heading" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="lesson-events-heading" className="text-lg font-bold text-foreground">
          {C.heading}
        </h2>
        <p className="text-sm text-muted-foreground">{C.hint}</p>
        <p className="text-sm text-muted-foreground">{C.requiredHint}</p>
      </div>
      {requirements.readOnly ? (
        <Alert variant="info" data-testid="lesson-events-read-only">
          {requirements.readOnly}
        </Alert>
      ) : requirements.held ? (
        <Alert variant="info" data-testid="lesson-events-held">
          {C.lessonUnpublished}
        </Alert>
      ) : null}
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground">{C.none}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {events.map((row, i) => (
            <LessonEventRow
              key={row.id}
              row={row}
              no={i + 1}
              events={events}
              targets={targets}
              field={field}
              busy={busy}
              error={error?.form === `event:${row.id}` ? error.text : null}
              markError={error?.form === `mark:${row.id}` ? error.text : null}
              onErrorClear={onErrorClear}
              requirements={requirements}
              onSet={(value, done) =>
                void request(
                  { change: "set", lessonEventId: row.id, ...participationBody(value) },
                  `event:${row.id}`,
                  true,
                  done,
                )
              }
              onRemove={() =>
                void request(
                  { change: "remove", lessonEventId: row.id },
                  `event:${row.id}`,
                  row.participation === "required",
                  () => undefined,
                )
              }
              onSubstitute={() => {
                setAdding(row.id);
                document.getElementById(FIELD)?.focus();
              }}
              onMark={(email) => onMark(row.id, email)}
              onUp={i === 0 ? null : () => move(i, -1)}
              onDown={i === events.length - 1 ? null : () => move(i, 1)}
            />
          ))}
        </ol>
      )}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label id={`${FIELD}-label`} htmlFor={FIELD}>
            {C.field}
          </Label>
          {field.picker({
            id: FIELD,
            value: picked,
            onChange: (eventId) => {
              setPicked(eventId);
              onErrorClear();
            },
            invalid: pickerError !== null,
            labelledBy: `${FIELD}-label`,
            ...(pickerError ? { describedBy: `${FIELD}-error` } : {}),
          })}
          <FieldError id={`${FIELD}-error`} text={pickerError} />
        </div>
        {requirements.readOnly ? null : (
          <ParticipationSelect
            id={`${FIELD}-participation`}
            label={C.addParticipation}
            value={addingNow}
            targets={targets}
            disabled={busy || requirements.held}
            error={addingError}
            onChange={(value) => {
              setAdding(value);
              onErrorClear();
            }}
          />
        )}
        <div>
          <Button
            type="button"
            size="field"
            disabled={busy || picked === null}
            onClick={() => {
              if (!picked) return;
              const value = requirements.readOnly ? "optional" : addingNow;
              void request(
                { change: "add", eventId: picked, ...participationBody(value) },
                "add",
                value !== "optional",
                () => {
                  setPicked(null);
                  setAdding("optional");
                },
              );
            }}
          >
            {C.add}
          </Button>
        </div>
      </div>
      <RuleChangeDialog
        preview={pending?.preview ?? null}
        {...(requirements.inForce ? {} : { withoutChoice: C.withoutChoice })}
        onCancel={() => setPending(null)}
        onConfirm={(earned) => {
          if (!pending) return;
          setPending(null);
          void save(pending, earned);
        }}
      />
    </section>
  );
}

function LessonEventRow({
  row,
  no,
  events,
  targets,
  field,
  busy,
  error,
  markError,
  onErrorClear,
  requirements,
  onSet,
  onRemove,
  onSubstitute,
  onMark,
  onUp,
  onDown,
}: {
  row: LearningLessonEventAdmin;
  no: number;
  events: readonly LearningLessonEventAdmin[];
  /** The required events the server takes a substitute for now. */
  targets: readonly LearningLessonEventAdmin[];
  field: EventField;
  busy: boolean;
  error: string | null;
  markError: string | null;
  onErrorClear: () => void;
  requirements: LessonEventsSectionProps["requirements"];
  onSet: (value: Participation, done: () => void) => void;
  onRemove: () => void;
  onSubstitute: () => void;
  onMark: (email: string) => Promise<LearningLessonEventMark | null>;
  onUp: (() => void) | null;
  onDown: (() => void) | null;
}) {
  const { id, event, hiddenReason, participation, needsAction } = row;
  const current = participationOf(row);
  const [draft, setDraft] = useState<Participation | null>(null);
  const value = requirements.held ? current : (draft ?? current);
  const standsFor = events.find((e) => e.id === row.substituteForId);
  const errorId = `lesson-event-${id}-participation-error`;
  return (
    <li>
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col items-start gap-1">
              <p className="min-w-0 break-words font-bold text-foreground">{C.line(no, event.title)}</p>
              <p className="text-sm text-muted-foreground">
                {C.facts(event, event.kind.title, field.formatLabels[event.format])}
              </p>
              <Badge>{field.stateLabels[event.state]}</Badge>
              <p className="text-sm text-foreground">
                {standsFor ? C.standsFor(standsFor.event) : C.participation[participation]}
              </p>
              <p className="text-sm text-foreground">
                {hiddenReason ? C.hiddenFrom(hiddenReason) : event.state === "cancelled" ? C.shownCancelled : C.shown}
              </p>
            </div>
            <div className="flex flex-none flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                aria-label={`${C.up} — ${C.upLabel(no)}`}
                disabled={busy || !onUp}
                onClick={() => onUp?.()}
              >
                {C.up}
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label={`${C.down} — ${C.downLabel(no)}`}
                disabled={busy || !onDown}
                onClick={() => onDown?.()}
              >
                {C.down}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                aria-label={C.removeLabel(no)}
                disabled={
                  busy || (participation === "required" && (requirements.held || requirements.readOnly !== null))
                }
                onClick={onRemove}
              >
                {C.remove}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-4">
            {needsAction ? (
              <div data-testid="lesson-event-needs-action" className="flex flex-col gap-3">
                <Alert variant="warn" role="note">
                  <b>{C.needsAction}</b>
                  <br />
                  {C.needsActionReason[needsAction.reason]}
                </Alert>
                {needsAction.substituteAllowed && !requirements.readOnly ? (
                  <div>
                    <Button size="sm" variant="outline" disabled={busy || requirements.held} onClick={onSubstitute}>
                      {C.substitute}
                    </Button>
                  </div>
                ) : null}
                {requirements.canMark ? (
                  <LessonEventMarkForm
                    id={id}
                    title={event.title}
                    busy={busy}
                    error={markError}
                    onErrorClear={onErrorClear}
                    onMark={onMark}
                  />
                ) : null}
              </div>
            ) : null}
            {requirements.readOnly ? (
              <FieldError id={errorId} text={error} />
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1">
                  <ParticipationSelect
                    id={`lesson-event-${id}-participation`}
                    label={C.participationField(no)}
                    value={value}
                    targets={events.filter((e) => e.id !== id && (e.id === current || targets.includes(e)))}
                    disabled={busy || requirements.held}
                    error={error}
                    onChange={(next) => {
                      setDraft(next);
                      onErrorClear();
                    }}
                  />
                </div>
                {value !== current ? (
                  <div className="flex-none sm:pt-4.5">
                    <Button
                      type="button"
                      size="field"
                      aria-label={C.applyLabel(no)}
                      disabled={busy}
                      onClick={() => onSet(value, () => setDraft(null))}
                    >
                      {C.apply}
                    </Button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </li>
  );
}

/** «По желанию», «Обязательно» or «Вместо события «…»» for each event that may have one instead. */
function ParticipationSelect({
  id,
  label,
  value,
  targets,
  disabled,
  error,
  onChange,
}: {
  id: string;
  label: string;
  value: Participation;
  targets: readonly LearningLessonEventAdmin[];
  disabled: boolean;
  error: string | null;
  onChange: (value: Participation) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        value={value}
        disabled={disabled}
        aria-invalid={error !== null}
        {...(error ? { "aria-describedby": `${id}-error` } : {})}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="optional">{C.option.optional}</option>
        <option value="required">{C.option.required}</option>
        {targets.map((t) => (
          <option key={t.id} value={t.id}>
            {C.option.insteadOf(t.event)}
          </option>
        ))}
      </NativeSelect>
      <FieldError id={`${id}-error`} text={error} />
    </div>
  );
}

export function FieldError({ id, text }: { id: string; text: string | null }) {
  return text ? (
    <p id={id} className="text-sm text-destructive-text">
      {text}
    </p>
  ) : null;
}
