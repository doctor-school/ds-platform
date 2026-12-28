import {
  EVENT_SPECIALTY_REFUSALS,
  type EventSpecialtyRefusal,
} from "@ds/schemas";
import type { TaxonomyHttpError } from "@/providers/data-provider";

/** A specialty choice the server refused, and the form field it belongs to. */
export interface EventSpecialtyRefused {
  field: "specialtyLinks" | "specialtiesText";
  reason: EventSpecialtyRefusal;
}

/**
 * The specialty refusal in an event write's 400 (`issues[].params.reason`), or
 * `null` when the server refused something else.
 */
export function eventSpecialtyRefusal(
  error: unknown,
): EventSpecialtyRefused | null {
  for (const issue of (error as TaxonomyHttpError | null)?.issues ?? []) {
    const field =
      issue.path[0] === "specialtyLinks"
        ? "specialtyLinks"
        : issue.path[0] === "specialties"
          ? "specialtiesText"
          : null;
    const reason = EVENT_SPECIALTY_REFUSALS.find(
      (known) => known === issue.params?.reason,
    );
    if (field && reason) return { field, reason };
  }
  return null;
}
