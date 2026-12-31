"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useCustomMutation } from "@refinedev/core";
import { useTranslations } from "next-intl";
import {
  Alert,
  Button,
  Checkbox,
  DateTimeInput,
  dateTimeProblem,
  Label,
} from "@ds/design-system";
import { FormError } from "@ds/design-system/form";
import type { EventAdminDetail } from "@ds/schemas";
import { eventCopyErrorKey, eventCopyRequest } from "@/lib/event-copy";

/**
 * 007 EARS-22 (#4432) — «Копировать»: the event page's way to start the next
 * occasion of an event from this one, in any state of either machine.
 *
 * It sits in the page header, OUTSIDE the lifecycle bar: copying moves no
 * state of this event, so it is not a transition and must not read as one. The
 * button opens an inline form with the one required input — the copy's date and
 * time, in МСК or, for an in-person source, by the clock of its city (007
 * EARS-26); the start is never carried over. On success the operator lands
 * on the new draft's page; a refusal keeps the form open with its reason: of the
 * typed time at its field, of the server above the form.
 *
 * 007 EARS-23 (#4433) — on a `cancelled` source (and only there) the form also
 * offers «Это замена отменённого мероприятия»; checked, the copy is marked as
 * the cancelled event's replacement under the version this page rendered.
 */
export function EventCopyAction({
  sourceId,
  source,
}: {
  sourceId: string;
  source: Pick<
    EventAdminDetail,
    "state" | "version" | "participationFormat" | "venueCity"
  >;
}) {
  const t = useTranslations();
  const router = useRouter();
  const { mutate, mutation } = useCustomMutation<EventAdminDetail>();
  const [open, setOpen] = useState(false);
  const [startsAt, setStartsAt] = useState("");
  const [asReplacement, setAsReplacement] = useState(false);
  const replaceable = source.state === "cancelled";
  const inPerson = source.participationFormat === "offline";
  const city = inPerson ? source.venueCity : null;
  const [error, setError] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const pending = mutation.isPending;

  if (!open) {
    return (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        data-testid="event-copy-open"
        onClick={() => {
          setError(null);
          setStartError(null);
          setOpen(true);
        }}
      >
        {t("events.copy.open")}
      </Button>
    );
  }

  /** Why the typed start is refused at its field, `null` for an empty or a real one. */
  const typedRefusal = () => {
    const problem = dateTimeProblem(startsAt);
    if (!problem) return null;
    return problem === "impossible"
      ? t("events.validation.dateTimeImpossible")
      : t("events.validation.dateTimeUnfinished");
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const request = eventCopyRequest(
      sourceId,
      { typed: startsAt, inPerson },
      {
        asReplacement: replaceable && asReplacement,
        sourceVersion: source.version,
      },
    );
    if (!request) {
      setError(null);
      setStartError(typedRefusal() ?? t("events.copy.errors.required"));
      startRef.current?.focus();
      return;
    }
    setError(null);
    mutate(request, {
      onSuccess: ({ data }) => router.push(`/events/${data.id}`),
      onError: (failure) => setError(t(eventCopyErrorKey(failure))),
    });
  };

  return (
    <form
      className="flex w-full flex-col gap-3 sm:max-w-sm"
      data-testid="event-copy-form"
      onSubmit={submit}
      noValidate
    >
      {error ? (
        <Alert variant="danger" data-testid="event-copy-error">
          {error}
        </Alert>
      ) : null}
      <div className="flex flex-col gap-2">
        <Label htmlFor="eventCopyStartsAt">
          {city
            ? t("events.copy.startsAtLocal", { city })
            : t("events.copy.startsAtMsk")}
        </Label>
        <DateTimeInput
          id="eventCopyStartsAt"
          ref={startRef}
          required
          calendarLabel={t("events.copy.startsAtCalendar")}
          value={startsAt}
          onChange={(typed) => {
            setStartsAt(typed);
            setStartError(null);
          }}
          onBlur={() => setStartError((shown) => typedRefusal() ?? shown)}
          aria-invalid={startError !== null}
          aria-describedby={`${startError ? "eventCopyStartsAtError " : ""}eventCopyHint`}
          data-testid="event-copy-starts-at"
        />
        <FormError
          id="eventCopyStartsAtError"
          data-testid="event-copy-starts-at-error"
        >
          {startError}
        </FormError>
        <p id="eventCopyHint" className="text-sm text-muted-foreground">
          {t("events.copy.hint")}
        </p>
      </div>
      {replaceable ? (
        <Checkbox
          checked={asReplacement}
          onChange={(e) => setAsReplacement(e.target.checked)}
          data-testid="event-copy-as-replacement"
        >
          {t("events.copy.asReplacement")}
        </Checkbox>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          disabled={pending}
          data-testid="event-copy-submit"
        >
          {t("events.copy.submit")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={() => {
            setOpen(false);
            setError(null);
            setStartError(null);
          }}
          data-testid="event-copy-cancel"
        >
          {t("events.copy.cancel")}
        </Button>
      </div>
    </form>
  );
}
