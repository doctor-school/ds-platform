import {
  RECORDING_KINDS,
  TYPED_STREAM_PROVIDERS,
  type EventAdminDetail,
} from "@ds/schemas";
import type { EventFormFields, StreamConfigFields } from "@/lib/form-schemas";
import { eventCityFields } from "@/lib/event-city";
import { endFieldValue, startFieldValue } from "@/lib/event-time";

/**
 * The server aggregate → form fields projection for the event detail surface
 * (007 EARS-2 aggregate edit, EARS-3 stream config).
 *
 * This lives beside the forms rather than inside them because it is not a
 * mount-time default: since #1593 the detail page re-reads the event on every
 * mutation AND on every refused lifecycle command, and the forms must FOLLOW that
 * re-read. The stale-refusal copy the owner approved states, in so many words,
 * that «данные на этой странице уже обновлены до актуального состояния» — a
 * promise the badge and the action bar already kept and the two forms did not,
 * because react-hook-form seeds `defaultValues` once and never again. Projecting
 * here and handing the result to react-hook-form's `values` prop makes the
 * promise true for the fields as well.
 *
 * Being a pure function of the DTO also keeps it in the admin's node unit tier,
 * where the projection is asserted without rendering React.
 */
export function eventFormFields(detail?: EventAdminDetail): EventFormFields {
  return {
    title: detail?.title ?? "",
    school: detail?.school ?? "",
    // 007 EARS-26 — the hours on the wall of the hall in person, МСК otherwise.
    startsAt: detail ? startFieldValue(detail) : "",
    // 007 EARS-27 — the end is the length by the same clock; the form shows it in
    // person and the minutes otherwise, and keeps the two in step.
    endsAt: detail ? endFieldValue(detail) : "",
    ...eventCityFields(detail),
    durationMin: detail?.durationMin ?? 60,
    description: detail?.description ?? "",
    venue: detail?.venue ?? "",
    // Copied, not aliased: the field array mutates these rows in place, and a
    // projection that shared them with the fetched DTO would let an edit leak
    // into the cached detail (and back out on the next re-projection).
    specialtiesText: (detail?.specialties ?? []).join(", "),
    specialtyLinks: (detail?.specialtyLinks ?? []).map((link) => ({ ...link })),
    // 014 EARS-24 — «Это архивный эфир». On CREATE this is the checkbox the
    // operator ticks; on EDIT it is not a choice at all but the server's own
    // `origin`, projected so the edit form renders the same field variant the
    // эфир was authored in (no partner, no PDF, a held-at date).
    legacy: detail?.origin === "legacy",
    // Always the empty source triple: a recording is authored WITH the эфир and
    // afterwards belongs to the «Записи» tab, so there is nothing on the event
    // aggregate to project back into these boxes.
    recording: {
      kind: RECORDING_KINDS[0],
      provider: TYPED_STREAM_PROVIDERS[0]!,
      embedRef: "",
    },
    // 012 EARS-26/29 — the event's kind, format and audience. On CREATE all
    // three are empty: the editor chooses them, and only a linked project's
    // default prefills the audience (EARS-30) — never a platform-wide default.
    kindId: detail?.kind.id ?? "",
    participationFormat: detail?.participationFormat ?? "",
    audience: detail?.audience ?? "",
    // The project link is a create-time choice; on EDIT the «Проекты» tab owns it.
    projectId: "",
    // 007 EARS-12 (#2913, #3479) — «Скрыть число записавшихся»: the event's own
    // state, ticked on CREATE (hidden unless the operator turns it off). No
    // admin read carries the registrant count itself.
    hideSignUpCount: detail?.hideSignUpCount ?? true,
    // 007 EARS-13 (#2911) — «Показывать зрителям число участников»: the event's
    // own state, off on CREATE. No admin read carries the presence count itself.
    showPresenceCount: detail?.showPresenceCount ?? false,
  };
}

/** The stream-config half of the same projection (007 EARS-3). */
export function streamConfigFields(
  detail: EventAdminDetail,
): StreamConfigFields {
  return {
    // The form offers the typed providers only (024 EARS-44); a stream config
    // is never written with `kinescope`, so a stored one is always among them.
    provider:
      TYPED_STREAM_PROVIDERS.find((p) => p === detail.streamConfig?.provider) ??
      TYPED_STREAM_PROVIDERS[0]!,
    embedRef: detail.streamConfig?.embedRef ?? "",
  };
}

/**
 * How a refetched projection is applied to a form the operator may be typing in.
 *
 * `keepDirtyValues` is the whole point: a concurrent write from another operator
 * must correct the fields nobody here has touched, and must NOT throw away the
 * ones this operator has. Without it the honest re-read would be a data-loss bug
 * dressed as a fix — the operator's half-typed description would vanish the
 * moment somebody else saved the same event.
 */
export const FORM_SYNC_RESET_OPTIONS = { keepDirtyValues: true } as const;

/**
 * How a form re-baselines itself once its OWN save has landed.
 *
 * The counterpart to {@link FORM_SYNC_RESET_OPTIONS}, and the reason it is a
 * separate constant: "dirty" means "differs from the baseline the operator is
 * working against", and after a successful save that baseline IS the saved
 * values. Without this re-baseline every field the operator ever touched stays
 * dirty for the life of the mounted page, so `keepDirtyValues` would protect it
 * forever — and a colleague's later change to that same field would be silently
 * dropped by the very mechanism meant to keep the page current. Clearing the
 * dirty set on save is what keeps the protection scoped to edits actually still
 * in flight.
 */
export const FORM_SAVED_RESET_OPTIONS = { keepDirtyValues: false } as const;
