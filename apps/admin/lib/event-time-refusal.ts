import { EVENT_TIME_REFUSALS, type EventTimeRefusal } from "@ds/schemas";
import type { TaxonomyHttpError } from "@/providers/data-provider";

/** A city, a zone, a start or a length the server refused, and the form field it belongs to. */
export interface EventTimeRefused {
  field: "startsAt" | "endsAt" | "durationMin" | "venueCity" | "venueTimeZone";
  reason: EventTimeRefusal;
}

const FIELD_OF: Record<string, EventTimeRefused["field"]> = {
  startsAtLocal: "startsAt",
  startsAtMsk: "startsAt",
  startsAt: "startsAt",
  endsAtLocal: "endsAt",
  durationMin: "durationMin",
  settlementId: "venueCity",
  venueCity: "venueCity",
  venueTimeZone: "venueTimeZone",
};

/** The catalog key of the sentence at the field: a long event is named in its own unit. */
export function eventTimeRefusalKey({
  field,
  reason,
}: EventTimeRefused): string {
  return field === "durationMin" && reason === "tooLong"
    ? "events.validation.durationMax"
    : `events.city.refused.${reason}`;
}

/** The refusal in an event write's 400 (`issues[].params.reason`), or `null`. */
export function eventTimeRefusal(error: unknown): EventTimeRefused | null {
  for (const issue of (error as TaxonomyHttpError | null)?.issues ?? []) {
    const field = FIELD_OF[String(issue.path[0])];
    const reason = EVENT_TIME_REFUSALS.find(
      (known) => known === issue.params?.reason,
    );
    if (field && reason) return { field, reason };
  }
  return null;
}
