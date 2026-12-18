"use client";

import { useState } from "react";
import { Badge, Button, Card, CardHeader, Label } from "@ds/design-system";
import type { LearningLessonEventAdmin } from "@ds/schemas";

import { LESSON_EVENT_COPY as C } from "./admin-copy";
import type { EventField } from "./event-field";

const FIELD = "lesson-event";

/**
 * 024 EARS-61 — the events of a lesson: added through the host's picker, put in
 * order and taken off, on a draft and on a published lesson alike (an event is
 * no step). Rows are numbered by their order: stored positions may have gaps.
 * The reason a write was refused stands on the picker until another is picked.
 */
export function LessonEventsSection({
  events,
  field,
  busy,
  error,
  onErrorClear,
  onAdd,
  onOrder,
  onRemove,
}: {
  events: readonly LearningLessonEventAdmin[];
  field: EventField;
  busy: boolean;
  error: string | null;
  onErrorClear: () => void;
  /** Resolves `true` once the event stands in the lesson. */
  onAdd: (eventId: string) => Promise<boolean>;
  onOrder: (lessonEventIds: string[]) => void;
  onRemove: (lessonEventId: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const move = (index: number, delta: number) => {
    const ids = events.map((e) => e.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved!);
    onOrder(ids);
  };
  return (
    <section aria-labelledby="lesson-events-heading" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="lesson-events-heading" className="text-lg font-bold text-foreground">
          {C.heading}
        </h2>
        <p className="text-sm text-muted-foreground">{C.hint}</p>
      </div>
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground">{C.none}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {events.map(({ id, event, hiddenReason, participation }, i) => (
            <li key={id}>
              <Card>
                <CardHeader>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 flex-col items-start gap-1">
                      <p className="min-w-0 break-words font-bold text-foreground">
                        {C.line(i + 1, event.title)}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {C.facts(event.startsAt, event.kind.title, field.formatLabels[event.format])}
                      </p>
                      <Badge>{field.stateLabels[event.state]}</Badge>
                      <p className="text-sm text-foreground">{C.participation[participation]}</p>
                      <p className="text-sm text-foreground">
                        {hiddenReason
                          ? C.hiddenFrom(hiddenReason)
                          : event.state === "cancelled"
                            ? C.shownCancelled
                            : C.shown}
                      </p>
                    </div>
                    <div className="flex flex-none flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={C.upLabel(i + 1)}
                        disabled={busy || i === 0}
                        onClick={() => move(i, -1)}
                      >
                        {C.up}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={C.downLabel(i + 1)}
                        disabled={busy || i === events.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        {C.down}
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        aria-label={C.removeLabel(i + 1)}
                        disabled={busy}
                        onClick={() => onRemove(id)}
                      >
                        {C.remove}
                      </Button>
                    </div>
                  </div>
                </CardHeader>
              </Card>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-col gap-1.5">
        <Label id={`${FIELD}-label`} htmlFor={FIELD}>
          {C.field}
        </Label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            {field.picker({
              id: FIELD,
              value: picked,
              onChange: (eventId) => {
                setPicked(eventId);
                onErrorClear();
              },
              invalid: error !== null,
              labelledBy: `${FIELD}-label`,
              ...(error ? { describedBy: `${FIELD}-error` } : {}),
            })}
          </div>
          <Button
            type="button"
            size="field"
            disabled={busy || picked === null}
            onClick={() => {
              if (picked) void onAdd(picked).then((added) => (added ? setPicked(null) : undefined));
            }}
          >
            {C.add}
          </Button>
        </div>
        {error ? (
          <p id={`${FIELD}-error`} className="text-sm text-destructive-text">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}
