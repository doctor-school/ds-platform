import type { EventFormValues } from "@/components/event-form";
import { eventCityVars } from "@/lib/event-city";
import type { CreateEventVars } from "@/providers/data-provider";

/**
 * The start in the one field of the format, and the city (007 EARS-26): the
 * server reads the typed hours in the zone of the city, or in МСК.
 */
export function eventStartVars(values: EventFormValues) {
  return {
    ...(values.participationFormat === "offline"
      ? { startsAtLocal: values.startsAt.slice(0, 16) }
      : { startsAtMsk: values.startsAt }),
    ...eventCityVars(values.city, values.participationFormat),
  };
}

/**
 * The create form's values → multipart `POST /v1/admin/events` variables
 * (007 EARS-1, EARS-12; 012 EARS-26/29).
 *
 * The PLATFORM create only: an архивный эфир goes to the legacy route with its
 * own body (014 EARS-24). The project link is not part of the event body — the
 * page links it right after the create (012 EARS-30).
 */
export function eventCreateVars(values: EventFormValues): CreateEventVars {
  return {
    title: values.title,
    school: values.school,
    ...eventStartVars(values),
    durationMin: values.durationMin,
    description: values.description,
    specialties: values.specialties,
    specialtyLinks: values.specialtyLinks,
    venue: values.venue,
    programPdf: values.programPdf,
    kindId: values.kindId,
    participationFormat: values.participationFormat,
    audience: values.audience,
    // 007 EARS-12 (#2913, #3479) — «Скрыть число записавшихся», on (ticked) by default.
    hideSignUpCount: values.hideSignUpCount,
    // 007 EARS-13 (#2911) — «Показывать зрителям число участников», default off.
    showPresenceCount: values.showPresenceCount,
  };
}
