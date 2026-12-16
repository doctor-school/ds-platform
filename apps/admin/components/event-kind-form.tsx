"use client";

import { useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "next-intl";
import type { z } from "zod";
import { Button, Checkbox, Input } from "@ds/design-system";
import { FormActions, FormSection } from "@ds/design-system/blocks";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@ds/design-system/form";
import {
  EVENT_PARTICIPATION_FORMATS,
  type EventKindAdminDetail,
  type EventParticipationFormat,
} from "@ds/schemas";
import {
  EventKindFormSchema,
  type EventKindFormFields,
} from "@/lib/form-schemas";
import {
  FORM_SAVED_RESET_OPTIONS,
  FORM_SYNC_RESET_OPTIONS,
} from "@/lib/event-form-fields";
import { useLocalizedResolver } from "@/lib/use-localized-resolver";
import { useRevealingSubmit } from "@/lib/use-revealing-submit";

/**
 * The event-kind authoring form (012 EARS-25, #2509) — the Directions form
 * («Как «Направления»», the owner's look decision) plus one section: the
 * participation formats the kind allows, a non-empty checkbox group over the
 * closed format list. There is no slug (server-derived, frozen on first
 * publish) and no storefront field: the storefront is the event's audience
 * alone (LD-12), so a kind cannot carry one.
 *
 * Narrowing the formats is the server's call: while an event of the kind
 * carries a removed format the save is refused, and the page renders that
 * refusal with the named events. The form itself never guesses.
 */
export interface EventKindFormValues {
  title: string;
  allowedFormats: EventParticipationFormat[];
}

function defaults(detail?: EventKindAdminDetail): EventKindFormFields {
  return {
    title: detail?.title ?? "",
    allowedFormats: detail ? [...detail.allowedFormats] : [],
  };
}

export function EventKindForm({
  detail,
  submitLabel,
  onSubmit,
  submitting,
  savedAt,
}: {
  detail?: EventKindAdminDetail;
  submitLabel: string;
  onSubmit: (values: EventKindFormValues) => void;
  submitting?: boolean;
  /** Bumped by the page each time a save lands: the saved values are the new baseline. */
  savedAt?: number;
}) {
  const t = useTranslations();
  const form = useForm<EventKindFormFields>({
    mode: "onTouched",
    resolver: useLocalizedResolver(
      EventKindFormSchema as unknown as z.ZodType<
        EventKindFormFields,
        EventKindFormFields
      >,
      "eventKinds.validation",
    ),
    defaultValues: defaults(detail),
    // The page re-reads the record under the mounted form. An untouched field
    // follows it, so a later save cannot undo another tab's change under the
    // fresh version; an edit in progress stays (`lib/event-form-fields.ts`).
    values: detail ? defaults(detail) : undefined,
    resetOptions: FORM_SYNC_RESET_OPTIONS,
  });
  const submitted = useRef<EventKindFormFields | null>(null);
  useEffect(() => {
    if (!savedAt || !submitted.current) return;
    form.reset(submitted.current, FORM_SAVED_RESET_OPTIONS);
  }, [savedAt, form]);

  const submit = useRevealingSubmit(form, (fields) => {
    submitted.current = fields;
    // Kept in the closed list's order, whatever order the boxes were ticked.
    onSubmit({
      title: fields.title,
      allowedFormats: EVENT_PARTICIPATION_FORMATS.filter((format) =>
        fields.allowedFormats.includes(format),
      ),
    });
  });

  return (
    <Form {...form}>
      <form
        className="flex flex-col gap-6 border-2 border-hairline bg-card p-6"
        data-testid="event-kind-form"
        noValidate
        onSubmit={submit}
      >
        <FormSection
          legend={t("eventKinds.sections.main")}
          description={t("eventKinds.sections.mainDescription")}
        >
          <FormField
            control={form.control}
            name="title"
            render={({ field }) => (
              <FormItem>
                <FormLabel htmlFor="title">
                  {t("eventKinds.fields.title")}
                </FormLabel>
                <FormControl>
                  <Input id="title" data-testid="event-kind-title" {...field} />
                </FormControl>
                <FormMessage>{t("eventKinds.fields.titleHint")}</FormMessage>
              </FormItem>
            )}
          />
        </FormSection>

        <FormSection
          legend={t("eventKinds.sections.formats")}
          description={t("eventKinds.sections.formatsDescription")}
        >
          <FormField
            control={form.control}
            name="allowedFormats"
            render={({ field }) => (
              <FormItem>
                <div
                  className="flex flex-col gap-3"
                  data-testid="event-kind-formats"
                >
                  {EVENT_PARTICIPATION_FORMATS.map((format) => (
                    <Checkbox
                      key={format}
                      id={`allowed-format-${format}`}
                      data-testid={`event-kind-format-${format}`}
                      name={field.name}
                      checked={field.value.includes(format)}
                      onBlur={field.onBlur}
                      onChange={(e) =>
                        field.onChange(
                          e.target.checked
                            ? [...field.value, format]
                            : field.value.filter((f) => f !== format),
                        )
                      }
                    >
                      {t(`events.participationFormats.${format}`)}
                    </Checkbox>
                  ))}
                </div>
                <FormMessage />
              </FormItem>
            )}
          />
        </FormSection>

        <FormActions>
          <Button
            type="submit"
            loading={submitting}
            data-testid="submit-event-kind"
          >
            {submitLabel}
          </Button>
        </FormActions>
      </form>
    </Form>
  );
}
