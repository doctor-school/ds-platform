"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useCustomMutation } from "@refinedev/core";
import { useTranslations } from "next-intl";
import { Alert, Button, Checkbox, Input, Label } from "@ds/design-system";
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
 * on the new draft's page; a refusal keeps the form open with its reason.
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
          setOpen(true);
        }}
      >
        {t("events.copy.open")}
      </Button>
    );
  }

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
      setError(t("events.copy.errors.required"));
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
        <Input
          id="eventCopyStartsAt"
          type="datetime-local"
          required
          value={startsAt}
          onChange={(e) => setStartsAt(e.target.value)}
          data-testid="event-copy-starts-at"
        />
        <p className="text-sm text-muted-foreground">{t("events.copy.hint")}</p>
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
          }}
          data-testid="event-copy-cancel"
        >
          {t("events.copy.cancel")}
        </Button>
      </div>
    </form>
  );
}
