import type { ReactNode } from "react";
import type { EventLifecycleState, EventParticipationFormat } from "@ds/schemas";

/**
 * 024 EARS-61 — what the host lends the events of a lesson: its server-backed
 * event picker (whose options name the date and the state besides the title)
 * and its own words for an event's state and format.
 */
export interface EventField {
  picker: (props: {
    id: string;
    value: string | null;
    onChange: (value: string) => void;
    /** The last write refused this field. */
    invalid: boolean;
    /** The id of the field error that describes the control, when one shows. */
    describedBy?: string;
    /** The id of the visible label. */
    labelledBy: string;
  }) => ReactNode;
  stateLabels: Record<EventLifecycleState, string>;
  formatLabels: Record<EventParticipationFormat, string>;
}
