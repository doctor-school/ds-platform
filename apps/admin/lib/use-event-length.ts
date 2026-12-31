import { useCallback, useEffect, useRef } from "react";
import type { UseFormReturn } from "react-hook-form";
import { EVENT_LENGTH_MAX_MINUTES, wallClockOfEnd } from "@ds/schemas";
import {
  startMoment,
  type StoredEventTime,
  typedLength,
  type TypedTime,
  typingZone,
} from "@/lib/event-time";
import type { EventFormFields } from "@/lib/form-schemas";

/**
 * 007 EARS-27, EARS-28 — keeps «Окончание» and the minutes of the event form in
 * step. The length is what stays: when the start, the city or the format changes,
 * the end follows it by the clock of the city, through a change of the clocks too.
 *
 * An end that gives no length (before the start, over 14 days) is refused at its
 * field and is not moved, so what was typed can be corrected on either side; once
 * the start is left with a valid pair, the end follows again.
 *
 * An end typed before the zone is known has hours and no length yet: both typed
 * times stay, through a change of the format too, and the length is taken once the
 * zone is chosen.
 */
export function useEventLength(
  form: UseFormReturn<EventFormFields>,
  detail: StoredEventTime | undefined,
  typed: TypedTime,
  /** `false` while the zone the time is typed in is still to be chosen. */
  zoneKnown: boolean,
  /** Bumped when the form takes the event as it is stored. */
  loaded: number,
) {
  const follows = useRef(true);
  const endAwaitsZone = useRef(false);
  const zone = typingZone(typed);
  const inPerson = typed.participationFormat === "offline";
  const minutes = Number(form.watch("durationMin"));

  /** Take the length the pair gives now; the end follows only a valid one. */
  const measure = useCallback(
    (time: TypedTime) => {
      const length = typedLength(time, detail);
      follows.current = typeof length === "number";
      if (typeof length === "number") {
        form.setValue("durationMin", length, { shouldDirty: true });
      }
    },
    [form, detail],
  );

  useEffect(() => {
    follows.current = true;
    endAwaitsZone.current = false;
  }, [loaded]);

  useEffect(() => {
    if (inPerson && zoneKnown && endAwaitsZone.current) {
      endAwaitsZone.current = false;
      measure(typed);
      void form.trigger("endsAt");
      return;
    }
    const start = startMoment(typed, detail);
    const known =
      Number.isInteger(minutes) &&
      minutes > 0 &&
      (minutes <= EVENT_LENGTH_MAX_MINUTES.offline ||
        minutes === detail?.durationMin);
    if (follows.current && start && known) {
      const end = wallClockOfEnd(start, minutes, zone);
      if (end !== form.getValues("endsAt").slice(0, 16)) {
        form.setValue("endsAt", end, { shouldDirty: true });
      }
    }
    if (form.getFieldState("endsAt").error) void form.trigger("endsAt");
  }, [typed.startsAt, zone, minutes, zoneKnown, inPerson]);

  return {
    /** The operator typed the end. */
    endTyped: (endsAt: string) => {
      endAwaitsZone.current = !zoneKnown && endsAt !== "";
      measure({ ...typed, endsAt });
    },
    /** The operator left the start. */
    startLeft: () => {
      if (!follows.current) measure(typed);
    },
    /** The operator typed the minutes: they are the length again. */
    minutesTyped: () => {
      endAwaitsZone.current = false;
      follows.current = true;
    },
  };
}
