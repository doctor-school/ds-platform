"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useList, useOne } from "@refinedev/core";
import { useForm, type UseFormReturn } from "react-hook-form";
import { useTranslations } from "next-intl";
import type { z } from "zod";
import {
  Alert,
  Button,
  Checkbox,
  DateTimeInput,
  Input,
  Label,
  Link,
  NativeSelect,
} from "@ds/design-system";
import {
  Form,
  FormControl,
  FormError,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@ds/design-system/form";
import { eventPageDateLine } from "@ds/design-system/blocks";
import {
  ADMIN_LIST_PAGE_SIZE_MAX,
  type AttachRecordingRequest,
  EVENT_AUDIENCES,
  type EventAdminDetail,
  type EventAudience,
  type EventKindAdminListItem,
  type EventParticipationFormat,
  type EventSpecialtyLinksInput,
  eventDayCount,
  type ProjectAdminDetail,
  RECORDING_KINDS,
} from "@ds/schemas";
import { EventCityField } from "@/components/event-city-field";
import { EventSpecialtiesField } from "@/components/event-specialties-field";
import { TokenSelect, TokenTextarea } from "@/components/fields";
import { RecordingSourceFieldSet } from "@/components/recording-source-fields";
import {
  RelationshipEndpointPicker,
  relationshipEndpointPickerId,
} from "@/components/relationship-endpoint-picker";
import { cityIsOptional, type EventCityFields } from "@/lib/event-city";
import {
  FORM_SYNC_RESET_OPTIONS,
  eventFormFields,
} from "@/lib/event-form-fields";
import {
  eventEditFormSchema,
  EventFormSchema,
  type EventFormFields,
} from "@/lib/form-schemas";
import type { EventSpecialtyRefused } from "@/lib/event-specialty-refusal";
import { showsRescheduleHint } from "@/lib/event-reschedule-hint";
import {
  type EventTimeRefused,
  eventTimeRefusalKey,
} from "@/lib/event-time-refusal";
import {
  cityTimeOf,
  moscowTimeOf,
  startMoment,
  typedAs,
  typedLength,
  type TypedTime,
  typingZone,
} from "@/lib/event-time";
import { useEventLength } from "@/lib/use-event-length";
import { useRenderedVersion } from "@/lib/use-event-card";
import { useLocalizedResolver } from "@/lib/use-localized-resolver";
import { useRevealingSubmit } from "@/lib/use-revealing-submit";

/**
 * The authored payload the form emits (007 EARS-1/2). The start is the raw
 * wall-clock value (`YYYY-MM-DDTHH:mm`) the api folds into one canonical
 * instant, read by the clock of the city in person and as МСК otherwise; `specialties` is the parsed comma list of labels; `programPdf` is the optional
 * file part (a create upload or an edit replacement).
 */
export interface EventFormValues {
  title: string;
  school: string;
  startsAt: string;
  /** The end of an in-person event, typed the same way (007 EARS-27). */
  endsAt: string;
  /** 007 EARS-26 — the city as the form holds it. */
  city: EventCityFields;
  /** The length of any other event. */
  durationMin: number;
  description: string;
  /** «Для кого» of an event for `experts`; empty for `doctors`. */
  specialties: string[];
  /** «Специальности» of an event for `doctors`; empty for `experts` (#2612). */
  specialtyLinks: EventSpecialtyLinksInput;
  /** «Место проведения» (#2517) — trimmed; null when left empty. */
  venue: string | null;
  programPdf: File | null;
  /**
   * 014 EARS-24 — «Это архивный эфир». The page picks the ROUTE off this flag
   * (`POST /v1/admin/legacy-broadcasts` vs the ordinary multipart create); the
   * form never sends `origin`, which is server-assigned.
   */
  legacy: boolean;
  /**
   * The recording an архивный эфир is created WITH — `null` for a platform
   * event, which carries no recording at authoring time. Already normalized to
   * the API shape (empty optional boxes dropped, seconds parsed).
   */
  recording: AttachRecordingRequest | null;
  /** 012 EARS-26 — the event kind (a published kind, or the event's current one). */
  kindId: string;
  /** 012 EARS-26 / 020 EARS-1 — one of the formats the kind allows. */
  participationFormat: EventParticipationFormat;
  /** 012 EARS-29 — the storefront selector. */
  audience: EventAudience;
  /**
   * 012 EARS-30 — CREATE only: the project the new event is linked to after it
   * is created (`null` = no project). The edit form never sends one: the
   * «Проекты» tab owns the links of an existing event.
   */
  projectId: string | null;
  /**
   * 007 EARS-12 (#2913) — «Скрыть число записавшихся». Public reads then serve
   * `signUpCount: null` (019 EARS-19). Not part of the legacy-эфир create body.
   */
  hideSignUpCount: boolean;
  /**
   * 007 EARS-13 (#2911) — «Показывать зрителям число участников». Off: viewers
   * receive no live presence count (006 EARS-19); staff always see it.
   */
  showPresenceCount: boolean;
}

const PDF_MIME = "application/pdf";

/**
 * The legacy half of the submitted payload (014 EARS-24).
 *
 * Split out of `submit` because it is where the checkbox stops being a
 * rendering concern and becomes a CONTRACT one: an unchecked form emits exactly
 * what it emitted before this feature existed, and a checked one emits the
 * `LegacyBroadcastCreateBody` shape — no sponsor, no programme file, and a
 * recording that is required rather than optional (the resolver has already
 * refused an empty one by the time this runs).
 */
function legacySubmission(
  values: EventFormFields,
): Pick<
  EventFormValues,
  "legacy" | "recording" | "venue" | "programPdf"
> | null {
  if (!values.legacy) return null;
  return {
    legacy: true,
    venue: null,
    programPdf: null,
    recording: {
      kind: values.recording.kind,
      provider: values.recording.provider,
      embedRef: values.recording.embedRef.trim(),
      // No poster and no duration: both are OPTIONAL in the SSOT body, and the
      // owner refused authoring them by hand on Stage B (2026-09-03) — a poster
      // is a file to upload and a duration is a fact to read off the recording's
      // metadata, delivered by #1611 (EARS-20). Omitted keys, not empty ones.
    },
  };
}

/**
 * The shared create/edit aggregate form (design §4, §8). Client-side validation
 * (#665) is DERIVED from the `@ds/schemas` SSOT via {@link EventFormSchema} and
 * rendered as inline RU messages (EARS-10) through the design-system `<FormMessage>`
 * — required / bounds (the start, the end or the minutes, field lengths, per-token
 * specialty length). The server Zod DTO stays the authority; this only surfaces the
 * error before the round-trip. Validation fires on blur (`mode: onTouched`) so it
 * never nags mid-typing. 012 EARS-24 (#1607): the form carries NO speaker list —
 * since the cutover an эфир's speakers are `event_experts` links, authored in the
 * «Эксперты мероприятия» panel, so a free-text box here would be a second,
 * disagreeing source of the same public fact.
 * Every label/hint is from the RU catalog (EARS-10). `onSubmit` receives
 * the assembled {@link EventFormValues} — the page wires it to the Refine mutation.
 */
export function EventForm({
  detail,
  submitLabel,
  onSubmit,
  submitting,
  loaded = 0,
  specialtyRefusal = null,
  timeRefusal = null,
  onEdited,
  offerLegacy = false,
}: {
  detail?: EventAdminDetail;
  submitLabel: string;
  /**
   * 049 EARS-8 — draw the «Это архивный эфир» create option. Only a platform
   * administrator creates an архивный эфир; a broadcast director never sees it.
   */
  offerLegacy?: boolean;
  /** `rendered` — the event version the form shows (007 EARS-25); 0 on create. */
  onSubmit: (values: EventFormValues, rendered: number) => void;
  submitting?: boolean;
  /**
   * Bumped by the page each time a save LANDS (#1593) and each time the operator
   * asks for the current data (007 EARS-25). The form owns no mutation, so both
   * are the page's facts to report; the form then takes `detail` as it is and
   * holds no edit any more, which is the only thing that keeps `keepDirtyValues`
   * scoped to edits still in flight rather than to every field ever touched on
   * this mount.
   */
  loaded?: number;
  /** The specialty choice the last save was refused for, marked at its field. */
  specialtyRefusal?: EventSpecialtyRefused | null;
  /** The city, zone, start, end or length the last save was refused for. */
  timeRefusal?: EventTimeRefused | null;
  /** Told whether the form holds an unsaved edit (007 EARS-25). */
  onEdited?: (edited: boolean) => void;
}) {
  const t = useTranslations();
  const schema = useMemo(
    () => (detail ? eventEditFormSchema(detail) : EventFormSchema),
    [detail],
  );
  const form = useForm<EventFormFields>({
    mode: "onTouched",
    // Create and edit author the same aggregate, but only the create form
    // carries the «Запись» block — so only it may require one (#1849 review
    // BLOCKER: the edit form of an архивный эфир refused to save against a
    // recording it does not render).
    resolver: useLocalizedResolver(
      schema as unknown as z.ZodType<EventFormFields, EventFormFields>,
    ),
    defaultValues: eventFormFields(detail),
    // The form FOLLOWS the server aggregate (#1593). The detail page re-reads the
    // event after every mutation and after every refused lifecycle command, and
    // until now only the badge and the action bar acted on that re-read — the
    // fields stayed frozen at whatever the mount saw, which made the approved
    // stale-refusal sentence («данные на этой странице уже обновлены…») false
    // about everything the operator was actually looking at. `values` re-projects
    // on each refetched detail; `keepDirtyValues` means the correction lands on
    // untouched fields only and never eats an edit in progress.
    values: detail ? eventFormFields(detail) : undefined,
    resetOptions: FORM_SYNC_RESET_OPTIONS,
  });
  // The program PDF is a File (not a JSON field), so it is validated here rather
  // than by the resolver — a non-PDF is refused with the RU catalog message.
  const [programPdf, setProgramPdf] = useState<File | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  // A chosen file is an edit the fields do not show.
  const renderedVersion = useRenderedVersion(form, detail, eventFormFields, {
    loaded,
    held: programPdf !== null,
    onEdited,
  });
  // Which FIELD VARIANT this form renders (014 EARS-24). On CREATE it follows
  // the checkbox live; on EDIT it is the эфир's server-assigned `origin`, which
  // no control can change — an архивный эфир cannot become a platform broadcast
  // and vice versa, so the edit form reads the fact rather than offering it.
  const legacyChecked = form.watch("legacy");
  const legacyVariant = detail ? detail.origin === "legacy" : legacyChecked;
  // The recording block exists only while the эфир is being CREATED: after that
  // its recordings belong to the «Записи» tab, which owns publish/retire too.
  const isCreateLegacy = !detail && legacyChecked;
  // 007 EARS-19 — a changed start on a published event is a reschedule, and
  // its registrants get a letter about the new time (EARS-20).
  const typedTime: TypedTime = {
    startsAt: form.watch("startsAt"),
    endsAt: form.watch("endsAt"),
    // An архивный эфир is authored in МСК whatever its format (014 EARS-24).
    participationFormat: legacyVariant ? "" : form.watch("participationFormat"),
    venueTimeZone: form.watch("venueTimeZone"),
  };
  const inPerson = typedTime.participationFormat === "offline";
  // 007 EARS-26 — a named city whose zone is still to be chosen: the hours are
  // that city's, but no moment is known yet.
  const awaitsZone =
    inPerson &&
    typedTime.venueTimeZone === "" &&
    form.watch("venueCity").trim() !== "";
  const localStart = inPerson && (typedTime.venueTimeZone !== "" || awaitsZone);
  const rescheduleHint = !awaitsZone && showsRescheduleHint(detail, typedTime);
  const moscowTime = moscowTimeOf(typedTime);
  const cityTime = cityTimeOf(typedTime);
  // 007 EARS-27 — the end is typed in person and the minutes otherwise; the days
  // and the line of the site are read off a pair that can be saved.
  // Without a zone the hours are МСК only for an event that may stay without a city.
  const zoneKnown =
    !inPerson ||
    typedTime.venueTimeZone !== "" ||
    (!awaitsZone && cityIsOptional(detail));
  const eventLength = useEventLength(
    form,
    detail,
    typedTime,
    zoneKnown,
    loaded,
  );
  const start = startMoment(typedTime, detail);
  const length = typedLength(typedTime, detail);
  const inPersonEvent =
    inPerson && !awaitsZone && start && typeof length === "number"
      ? {
          startsAt: start.toISOString(),
          durationMin: length,
          format: "offline" as const,
          participationFormat: "offline" as const,
          venueTimeZone: typedTime.venueTimeZone || null,
        }
      : null;
  // 007 EARS-28 — another zone keeps the hours and moves the moment.
  const hoursKept =
    detail !== undefined &&
    !awaitsZone &&
    typingZone(typedTime) !== typingZone(typedAs(detail));

  const audience = form.watch("audience");
  const losesSpecialties =
    detail !== undefined &&
    detail.specialtyLinks.length > 0 &&
    audience === "experts";

  useEffect(() => {
    if (!loaded) return;
    setProgramPdf(null);
    setPdfError(null);
  }, [loaded]);

  useEffect(() => {
    if (!specialtyRefusal) return;
    form.setError(specialtyRefusal.field, {
      type: "server",
      message: t(`events.specialties.refused.${specialtyRefusal.reason}`),
    });
  }, [specialtyRefusal, form, t]);

  useEffect(() => {
    if (!timeRefusal) return;
    form.setError(timeRefusal.field, {
      type: "server",
      message: t(eventTimeRefusalKey(timeRefusal)),
    });
  }, [timeRefusal, form, t]);

  function submit(fieldsValue: EventFormFields) {
    const values: EventFormValues = {
      title: fieldsValue.title,
      school: fieldsValue.school,
      startsAt: fieldsValue.startsAt,
      endsAt: fieldsValue.endsAt,
      city: {
        cityTyped: fieldsValue.cityTyped,
        settlementId: fieldsValue.settlementId,
        venueCity: fieldsValue.venueCity,
        venueTimeZone: fieldsValue.venueTimeZone,
      },
      durationMin: Number(fieldsValue.durationMin),
      description: fieldsValue.description,
      specialties: fieldsValue.specialtiesText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      specialtyLinks: fieldsValue.specialtyLinks.map(
        ({ specialtyId, isPrimary }) => ({ specialtyId, isPrimary }),
      ),
      // The legacy branch OVERRIDES these with nothing on purpose: an архивный
      // эфир has neither a venue nor a programme file in its API body, and the
      // boxes it does not render must not smuggle values a `.strict()` schema
      // would refuse. Toggling the checkbox back restores whatever was typed.
      // #2517 — an emptied box clears the venue (null), never stores "".
      venue: fieldsValue.venue.trim() ? fieldsValue.venue.trim() : null,
      programPdf,
      legacy: false,
      recording: null,
      kindId: fieldsValue.kindId,
      participationFormat:
        fieldsValue.participationFormat as EventParticipationFormat,
      audience: fieldsValue.audience as EventAudience,
      projectId: detail ? null : fieldsValue.projectId || null,
      hideSignUpCount: fieldsValue.hideSignUpCount,
      showPresenceCount: fieldsValue.showPresenceCount,
      // Only on CREATE: the route choice and the recording are authoring
      // facts, and the detail page's update never carries either.
      ...(detail ? null : legacySubmission(fieldsValue)),
    };
    onSubmit(values, renderedVersion());
  }

  const onFormSubmit = useRevealingSubmit(form, submit, {
    blocked: Boolean(pdfError),
  });

  return (
    <Form {...form}>
      <form
        className="flex flex-col gap-5"
        data-testid="event-form"
        noValidate
        onSubmit={onFormSubmit}
      >
        <h2 className="text-sm font-extrabold uppercase tracking-micro text-muted-foreground">
          {t("events.sections.details")}
        </h2>

        {/* 014 EARS-24 — the ONE decision that shapes the rest of the form. On
            create it is the operator's checkbox; on edit it is the server's
            `origin`, which is not editable (an эфир cannot become a broadcast),
            so the edit form states it as a fact instead of offering a control. */}
        {detail ? (
          detail.origin === "legacy" ? (
            <p
              className="text-sm font-bold text-foreground"
              data-testid="legacy-badge"
            >
              {t("events.legacyBadge")}
            </p>
          ) : null
        ) : offerLegacy ? (
          <FormField
            control={form.control}
            name="legacy"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Checkbox
                    id="legacy"
                    data-testid="legacy-toggle"
                    checked={field.value}
                    name={field.name}
                    onBlur={field.onBlur}
                    onChange={(e) => field.onChange(e.target.checked)}
                    ref={field.ref}
                  >
                    {t("events.fields.legacyToggle")}
                  </Checkbox>
                </FormControl>
                <FormMessage>{t("events.fields.legacyToggleHint")}</FormMessage>
              </FormItem>
            )}
          />
        ) : null}

        <FormField
          control={form.control}
          name="title"
          render={({ field }) => (
            <FormItem>
              <FormLabel htmlFor="title">{t("events.fields.title")}</FormLabel>
              <FormControl>
                <Input id="title" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="school"
          render={({ field }) => (
            <FormItem>
              <FormLabel htmlFor="school">
                {t("events.fields.school")}
              </FormLabel>
              <FormControl>
                <Input id="school" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <EventClassificationFields
          form={form}
          detail={detail}
          offerCity={!isCreateLegacy}
        />

        {/* 007 EARS-12 (#2913) — a public-display option, beside the audience.
            Same design-system checkbox as «Это архивный эфир». Not offered while
            an архивный эфир is being CREATED: the legacy create body has no such
            key, so a ticked box there would be a value silently dropped. */}
        {isCreateLegacy ? null : (
          <FormField
            control={form.control}
            name="hideSignUpCount"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Checkbox
                    id="hideSignUpCount"
                    data-testid="hide-sign-up-count"
                    checked={field.value}
                    name={field.name}
                    onBlur={field.onBlur}
                    onChange={(e) => field.onChange(e.target.checked)}
                    ref={field.ref}
                  >
                    {t("events.fields.hideSignUpCount")}
                  </Checkbox>
                </FormControl>
                <FormMessage>
                  {t("events.fields.hideSignUpCountHint")}
                </FormMessage>
              </FormItem>
            )}
          />
        )}

        {/* 007 EARS-13 (#2911) — the second public-display option, styled and
            gated exactly like «Скрыть число записавшихся»: the legacy create
            body has no such key, and an архивный эфир has no live room. */}
        {isCreateLegacy ? null : (
          <FormField
            control={form.control}
            name="showPresenceCount"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Checkbox
                    id="showPresenceCount"
                    data-testid="show-presence-count"
                    checked={field.value}
                    name={field.name}
                    onBlur={field.onBlur}
                    onChange={(e) => field.onChange(e.target.checked)}
                    ref={field.ref}
                  >
                    {t("events.fields.showPresenceCount")}
                  </Checkbox>
                </FormControl>
                <FormMessage>
                  {t("events.fields.showPresenceCountHint")}
                </FormMessage>
              </FormItem>
            )}
          />
        )}

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="startsAt"
            render={({ field }) => (
              <FormItem>
                <FormLabel htmlFor="startsAt">
                  {inPerson
                    ? t("events.fields.startsAtLocal")
                    : legacyVariant
                      ? t("events.fields.heldAtMsk")
                      : t("events.fields.startsAtMsk")}
                </FormLabel>
                <FormControl>
                  <DateTimeInput
                    id="startsAt"
                    calendarLabel={t("events.fields.startsAtCalendar")}
                    {...field}
                    onBlur={() => {
                      field.onBlur();
                      eventLength.startLeft();
                    }}
                  />
                </FormControl>
                {/* One helper element per field (one description id): the
                    EARS-19 reschedule line joins the МСК helper. */}
                <FormMessage>
                  {awaitsZone
                    ? t("events.fields.startsAtAwaitsZoneHint")
                    : localStart
                      ? t("events.fields.startsAtLocalHint")
                      : t("events.fields.startsAtHint")}
                  {moscowTime && (
                    <span className="block" data-testid="event-moscow-time">
                      {t("events.fields.moscowTime", { time: moscowTime })}
                    </span>
                  )}
                  {cityTime && (
                    <span className="block" data-testid="event-city-time">
                      {t("events.fields.cityTime", { time: cityTime })}
                    </span>
                  )}
                  {hoursKept && (
                    <span className="block" data-testid="event-hours-kept">
                      {t("events.fields.hoursKept")}
                    </span>
                  )}
                  {rescheduleHint && (
                    <span className="block">
                      {t("events.fields.rescheduleHint")}
                    </span>
                  )}
                </FormMessage>
              </FormItem>
            )}
          />
          {inPerson ? (
            <FormField
              control={form.control}
              name="endsAt"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor="endsAt">
                    {t("events.fields.endsAtLocal")}
                  </FormLabel>
                  <FormControl>
                    <DateTimeInput
                      id="endsAt"
                      calendarLabel={t("events.fields.endsAtCalendar")}
                      {...field}
                      onChange={(endsAt) => {
                        field.onChange(endsAt);
                        eventLength.endTyped(endsAt);
                      }}
                    />
                  </FormControl>
                  <FormMessage>
                    {t("events.fields.endsAtLocalHint")}
                    {inPersonEvent && (
                      <>
                        <span className="block" data-testid="event-days">
                          {t("events.fields.days", {
                            count: eventDayCount(inPersonEvent),
                          })}
                        </span>
                        {/* What the event page says now, by its own function:
                            minutes until #4986 brings the range of days. */}
                        <span className="block" data-testid="event-site-line">
                          {t("events.fields.siteLine", {
                            line: eventPageDateLine(inPersonEvent),
                          })}
                        </span>
                      </>
                    )}
                  </FormMessage>
                </FormItem>
              )}
            />
          ) : (
            <FormField
              control={form.control}
              name="durationMin"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor="durationMin">
                    {t("events.fields.durationMin")}
                  </FormLabel>
                  <FormControl>
                    <Input
                      id="durationMin"
                      type="number"
                      inputMode="numeric"
                      {...field}
                      onChange={(e) => {
                        field.onChange(e);
                        eventLength.minutesTyped();
                      }}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
        </div>

        <FormField
          control={form.control}
          name="description"
          render={({ field }) => (
            <FormItem>
              <FormLabel htmlFor="description">
                {t("events.fields.description")}
              </FormLabel>
              <FormControl>
                <TokenTextarea id="description" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {/* #2612 — one field, chosen by the audience: the specialties of the
            book for doctors, the text labels for the Academy (until #5130). */}
        {audience === "doctors" ? <EventSpecialtiesField form={form} /> : null}
        {losesSpecialties ? (
          <Alert variant="warn" data-testid="event-specialties-lost">
            {t("events.specialties.audienceChange", {
              names: detail.specialtyLinks.map((link) => link.name).join(", "),
            })}
          </Alert>
        ) : null}
        {audience === "experts" ? (
          <FormField
            control={form.control}
            name="specialtiesText"
            render={({ field }) => (
              <FormItem>
                <FormLabel htmlFor="specialties">
                  {t("events.fields.forWhom")}
                </FormLabel>
                <FormControl>
                  <Input id="specialties" {...field} />
                </FormControl>
                <FormMessage>{t("events.fields.forWhomHint")}</FormMessage>
              </FormItem>
            )}
          />
        ) : null}

        {/* «Место проведения» (#2517) — optional for every platform event; the
            congress confirmation email names it (044 EARS-13). Not on an
            архивный эфир: the legacy body has no `venue` either. */}
        {legacyVariant ? null : (
          <FormField
            control={form.control}
            name="venue"
            render={({ field }) => (
              <FormItem>
                <FormLabel htmlFor="venue">
                  {t("events.fields.venue")}
                </FormLabel>
                <FormControl>
                  <Input id="venue" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}

        {/* No programme file on an архивный эфир either — same reason as the
            sponsor slot: the legacy body carries no `programPdf` part. */}
        {legacyVariant ? null : (
          <>
            {/* Program PDF (EARS-1/2) — replaceable object-storage upload. */}
            <h2 className="text-sm font-extrabold uppercase tracking-micro text-muted-foreground">
              {t("events.sections.program")}
            </h2>
            {/* Not an RHF-controlled field (a File part, validated locally), so this is
              a plain labelled block — `FormItem`/`FormLabel` require a `<FormField>`
              context (`useFormField`) and throw outside one. */}
            <div className="flex flex-col gap-2.5">
              <Label htmlFor="programPdf">
                {t("events.fields.programPdf")}
              </Label>
              {detail?.programPdfUrl ? (
                <p
                  className="text-xs text-muted-foreground"
                  data-testid="program-current"
                >
                  {t("events.fields.programPdfCurrent")}:{" "}
                  <Link asChild>
                    <a
                      href={detail.programPdfUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {detail.programPdfRef}
                    </a>
                  </Link>
                </p>
              ) : null}
              <Input
                // A new box after a load: the browser keeps the chosen file.
                key={loaded}
                id="programPdf"
                type="file"
                accept={PDF_MIME}
                data-testid="program-pdf"
                aria-invalid={pdfError ? true : undefined}
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  if (file && file.type !== PDF_MIME) {
                    setProgramPdf(null);
                    setPdfError(t("events.errors.invalidPdf"));
                    return;
                  }
                  setProgramPdf(file);
                  setPdfError(null);
                }}
              />
              {pdfError ? (
                <FormError
                  data-submit-problem=""
                  data-testid="program-pdf-error"
                >
                  {pdfError}
                </FormError>
              ) : detail?.programPdfUrl ? (
                <p className="text-xs text-muted-foreground">
                  {t("events.fields.programPdfReplaceHint")}
                </p>
              ) : null}
            </div>
          </>
        )}

        {/* The recording an архивный эфир exists to carry (014 EARS-24). It
            rides the SAME request as the event, so it is a section of this form
            rather than a follow-up step — a create that could succeed without
            one would leave an эфир that can never be archived. Only on CREATE:
            once the эфир exists, the «Записи» tab owns its recordings. */}
        {isCreateLegacy ? (
          <>
            <h2 className="text-sm font-extrabold uppercase tracking-micro text-muted-foreground">
              {t("events.sections.recording")}
            </h2>
            <div className="flex flex-col gap-5" data-testid="legacy-recording">
              <FormField
                control={form.control}
                name="recording.kind"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel htmlFor="legacy-recording-kind">
                      {t("events.fields.recordingKind")}
                    </FormLabel>
                    <FormControl>
                      <TokenSelect
                        id="legacy-recording-kind"
                        data-testid="legacy-recording-kind"
                        {...field}
                      >
                        {RECORDING_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {t(`recordings.kinds.${kind}`)}
                          </option>
                        ))}
                      </TokenSelect>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <RecordingSourceFieldSet
                control={form.control}
                names={{
                  provider: "recording.provider",
                  embedRef: "recording.embedRef",
                }}
                fields="source"
                provider={form.watch("recording.provider")}
                idPrefix="legacy-recording"
              />
            </div>
          </>
        ) : null}

        <div>
          <Button type="submit" loading={submitting} data-testid="submit-event">
            {submitLabel}
          </Button>
        </div>
      </form>
    </Form>
  );
}

/**
 * 012 EARS-26/29/30 (#2509) — the event's classification: its kind, the
 * participation format, the audience and (on create) the linked project.
 * Standard design-system selects inside the existing form, per the owner's look
 * decision («Как «Направления»»: no bespoke element).
 *
 * - **Kind** offers the published kinds; the event's own kind stays offered on
 *   edit even once retired (the reference is retained, EARS-28), labelled so.
 * - **Format** offers ONLY the formats the chosen kind allows — the owner rule
 *   «если таксономия не матчится, то и не должно быть возможности выбора
 *   несовместимых типов». Changing the kind to one that disallows the current
 *   format clears it (a kind allowing exactly one format selects it). The
 *   server refuses a disallowed pair anyway; this keeps it unchoosable.
 * - **Audience** has no default. A project chosen on create prefills it from
 *   the project's default audience (EARS-30); the editor may still change it,
 *   and a later project-default change never rewrites the event.
 */
function EventClassificationFields({
  form,
  detail,
  offerCity,
}: {
  form: UseFormReturn<EventFormFields>;
  detail?: EventAdminDetail;
  /** The body of a new архивный эфир has no city (014 EARS-24). */
  offerCity: boolean;
}) {
  const t = useTranslations();
  const { result: kindPage, query: kindQuery } =
    useList<EventKindAdminListItem>({
      resource: "event-kinds",
      pagination: { currentPage: 1, pageSize: ADMIN_LIST_PAGE_SIZE_MAX },
      // Retired rows are read too, so the event's own retired kind still
      // resolves its allowed formats; only published kinds are OFFERED.
      filters: [{ field: "includeRetired", operator: "eq", value: true }],
    });
  const kinds = (kindPage.data ?? []) as EventKindAdminListItem[];
  const kindsLoaded = kindQuery.isSuccess;
  const currentKindId = detail?.kind.id;
  const offeredKinds = kinds.filter(
    (kind) => kind.status === "published" || kind.id === currentKindId,
  );

  const kindId = form.watch("kindId");
  const format = form.watch("participationFormat");
  const allowedFormats =
    kinds.find((kind) => kind.id === kindId)?.allowedFormats ?? [];
  const allowedKey = allowedFormats.join(",");

  useEffect(() => {
    if (!kindsLoaded || !kindId) return;
    const current = form.getValues("participationFormat");
    if (current && allowedFormats.includes(current)) return;
    const next = allowedFormats.length === 1 ? allowedFormats[0]! : "";
    if (next === current) return;
    form.setValue("participationFormat", next, {
      shouldDirty: true,
      shouldValidate: current !== "",
    });
    // Keyed on the kind and its format set, not on `allowedFormats` (a new
    // array each render): re-running on every render would fight the select.
  }, [kindId, allowedKey, kindsLoaded, form]);

  const projectId = form.watch("projectId");
  const { result: project } = useOne<ProjectAdminDetail>({
    resource: "projects",
    id: projectId,
    queryOptions: { enabled: Boolean(projectId) },
  });
  // The project whose default was last applied: the prefill happens once per
  // chosen project, so the editor's override is never clobbered by a refetch.
  const prefilledFor = useRef("");
  useEffect(() => {
    if (!projectId) {
      prefilledFor.current = "";
      return;
    }
    if (!project || project.id !== projectId) return;
    if (prefilledFor.current === projectId) return;
    prefilledFor.current = projectId;
    form.setValue("audience", project.defaultAudience, {
      shouldDirty: true,
      shouldValidate: true,
    });
  }, [projectId, project, form]);

  return (
    <div className="flex flex-col gap-5" data-testid="event-classification">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <FormField
          control={form.control}
          name="kindId"
          render={({ field }) => (
            <FormItem>
              <FormLabel htmlFor="kindId">{t("events.fields.kind")}</FormLabel>
              <FormControl>
                <NativeSelect id="kindId" data-testid="event-kind" {...field}>
                  <option value="">
                    {kindsLoaded
                      ? t("events.fields.kindPlaceholder")
                      : t("common.loading")}
                  </option>
                  {offeredKinds.map((kind) => (
                    <option key={kind.id} value={kind.id}>
                      {kind.status === "retired"
                        ? `${kind.title} (${t("events.fields.kindRetiredSuffix")})`
                        : kind.title}
                    </option>
                  ))}
                </NativeSelect>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="participationFormat"
          render={({ field }) => (
            <FormItem>
              <FormLabel htmlFor="participationFormat">
                {t("events.fields.participationFormat")}
              </FormLabel>
              <FormControl>
                <NativeSelect
                  id="participationFormat"
                  data-testid="event-participation-format"
                  disabled={!kindId}
                  {...field}
                >
                  <option value="">
                    {t("events.fields.participationFormatPlaceholder")}
                  </option>
                  {allowedFormats.map((format) => (
                    <option key={format} value={format}>
                      {t(`events.participationFormats.${format}`)}
                    </option>
                  ))}
                </NativeSelect>
              </FormControl>
              <FormMessage>
                {kindId
                  ? t("events.fields.participationFormatHint")
                  : t("events.fields.participationFormatNeedsKind")}
              </FormMessage>
            </FormItem>
          )}
        />
      </div>

      {offerCity && (format === "offline" || format === "hybrid") ? (
        <EventCityField form={form} detail={detail} />
      ) : null}

      {detail ? null : (
        <FormField
          control={form.control}
          name="projectId"
          render={() => (
            <FormItem data-testid="event-project">
              <FormLabel
                htmlFor={relationshipEndpointPickerId("event-project")}
              >
                {t("events.fields.project")}
              </FormLabel>
              <RelationshipEndpointPicker
                endpoint="project"
                excludedIds={[]}
                value={projectId}
                onChange={(next) =>
                  form.setValue("projectId", next, { shouldDirty: true })
                }
                testIdPrefix="event-project"
                labelMode="external"
                copy={{
                  search: t("events.fields.projectSearch"),
                  searchPlaceholder: t(
                    "events.fields.projectSearchPlaceholder",
                  ),
                  select: t("events.fields.project"),
                  selectPlaceholder: t("events.fields.projectPlaceholder"),
                  noOptions: t("events.fields.projectNoOptions"),
                }}
              />
              <FormMessage>{t("events.fields.projectHint")}</FormMessage>
            </FormItem>
          )}
        />
      )}

      <FormField
        control={form.control}
        name="audience"
        render={({ field }) => (
          <FormItem>
            <FormLabel htmlFor="audience">
              {t("events.fields.audience")}
            </FormLabel>
            <FormControl>
              <NativeSelect
                id="audience"
                data-testid="event-audience"
                {...field}
              >
                <option value="">
                  {t("events.fields.audiencePlaceholder")}
                </option>
                {EVENT_AUDIENCES.map((audience) => (
                  <option key={audience} value={audience}>
                    {t(`events.audiences.${audience}`)}
                  </option>
                ))}
              </NativeSelect>
            </FormControl>
            <FormMessage>{t("events.fields.audienceHint")}</FormMessage>
          </FormItem>
        )}
      />
    </div>
  );
}
