"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useCustomMutation } from "@refinedev/core";
import { useTranslations } from "next-intl";
import type { z } from "zod";
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
} from "@ds/design-system";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@ds/design-system/form";
import {
  type ConfigureStreamRequest,
  type EventAdminDetail,
  isStreamConfigurable,
  TYPED_STREAM_PROVIDERS,
} from "@ds/schemas";
import { StreamFacts } from "@/components/event-facts";
import { EventSaveRefusalNote } from "@/components/event-save-refusal";
import { TokenSelect } from "@/components/fields";
import {
  FORM_SYNC_RESET_OPTIONS,
  streamConfigFields,
} from "@/lib/event-form-fields";
import {
  StreamConfigFormSchema,
  type StreamConfigFields,
} from "@/lib/form-schemas";
import {
  useEventSave,
  useRenderedVersion,
  type EventCard,
} from "@/lib/use-event-card";
import { useLocalizedResolver } from "@/lib/use-localized-resolver";

/**
 * Stream-config card (EARS-3): the form, or the config read-only where the state
 * allows no change (EARS-25) — the operator picks the provider EXPLICITLY from
 * the closed enum `rutube | youtube | vk | cdnvideo` (never URL-sniffing) + an
 * embed reference. The choices are the `@ds/schemas` `TYPED_STREAM_PROVIDERS` SSOT the
 * api validates against, so an unknown provider can't even be selected here.
 * Client-side validation (#665, #1134) is derived from the same
 * `ConfigureStreamRequestSchema` SSOT via {@link StreamConfigFormSchema}: the
 * reference must match the chosen provider's real shape — a provider-scoped id for
 * rutube/youtube, the `oid_id_hash` triple for vk, or the host-allowlisted player
 * URL for cdnvideo — refused inline with a provider-named RU message (EARS-10)
 * before the round-trip. Writes via `PUT /v1/admin/events/:id/stream` through the
 * Refine custom mutation, conditional on the version the form shows (EARS-25).
 * Stock DS controls (EARS-11).
 *
 * On a `live` event the save first enters the inline confirm of EARS-16 (EARS-32):
 * the fields stay on the screen locked, so what is confirmed is what is sent.
 */
export function StreamConfigForm({
  detail,
  card,
}: {
  detail: EventAdminDetail;
  card: EventCard;
}) {
  const t = useTranslations();
  const { mutateAsync, mutation } = useCustomMutation();
  const form = useForm<StreamConfigFields>({
    mode: "onTouched",
    resolver: useLocalizedResolver(
      StreamConfigFormSchema as unknown as z.ZodType<
        StreamConfigFields,
        StreamConfigFields
      >,
    ),
    defaultValues: streamConfigFields(detail),
    // Same server-follows rule as the aggregate form (#1593): a stream config
    // another operator just wrote must appear here on the page's re-read, and a
    // reference this operator is mid-way through typing must survive it.
    values: streamConfigFields(detail),
    resetOptions: FORM_SYNC_RESET_OPTIONS,
  });
  const save = useEventSave(card, detail, {
    editable: isStreamConfigurable(detail.state, detail.origin),
    closed: "events.errors.streamClosed",
    fallback: "events.errors.streamFailed",
  });
  const renderedVersion = useRenderedVersion(form, detail, streamConfigFields, {
    loaded: save.loaded,
    onEdited: save.setEdited,
  });
  const [ok, setOk] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const cancelled = useRef(false);
  useEffect(() => {
    if (confirming || !cancelled.current) return;
    cancelled.current = false;
    saveButton.current?.focus();
  }, [confirming]);

  function submit(values: StreamConfigFields) {
    setOk(false);
    if (detail.state === "live") return setConfirming(true);
    return send(values);
  }

  async function send(values: StreamConfigFields) {
    const body: ConfigureStreamRequest = {
      provider: values.provider,
      embedRef: values.embedRef.trim(),
    };
    const applied = await save.save(renderedVersion(), (version) =>
      mutateAsync({
        url: `/v1/admin/events/${detail.id}/stream`,
        method: "put",
        values: body,
        meta: { version },
      }),
    );
    if (applied === null) return;
    setConfirming(false);
    setOk(applied);
  }

  // 007 EARS-17 — a cancelled event has no stream card, unless its edit is held.
  if (!save.open && detail.state === "cancelled") return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("events.sections.stream")}</CardTitle>
      </CardHeader>
      <CardContent>
        {save.open ? (
          <Form {...form}>
            <form
              className="flex flex-col gap-4"
              data-testid="stream-form"
              noValidate
              onSubmit={form.handleSubmit(submit)}
            >
              <EventSaveRefusalNote save={save} testId="stream" />
              {ok ? (
                <Alert variant="success" data-testid="stream-ok">
                  {t("events.toast.streamConfigured")}
                </Alert>
              ) : null}
              <fieldset
                disabled={confirming}
                className="flex min-w-0 flex-col gap-4"
              >
                <FormField
                  control={form.control}
                  name="provider"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel htmlFor="provider">
                        {t("events.fields.provider")}
                      </FormLabel>
                      <FormControl>
                        <TokenSelect
                          id="provider"
                          data-testid="provider"
                          {...field}
                        >
                          {TYPED_STREAM_PROVIDERS.map((p) => (
                            <option key={p} value={p}>
                              {t(`events.providers.${p}`)}
                            </option>
                          ))}
                        </TokenSelect>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="embedRef"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel htmlFor="embedRef">
                        {t("events.fields.embedRef")}
                      </FormLabel>
                      <FormControl>
                        <Input
                          id="embedRef"
                          data-testid="embed-ref"
                          {...field}
                        />
                      </FormControl>
                      {/* The reference shape differs per provider (id vs VK triple vs the
                    cdnvideo player URL, #1134) — the hint tracks the selected one. */}
                      <FormMessage>
                        {t(
                          `events.fields.embedRefHint.${form.watch("provider")}`,
                        )}
                      </FormMessage>
                    </FormItem>
                  )}
                />
              </fieldset>
              {confirming ? (
                <StreamChangeConfirm
                  pending={mutation.isPending}
                  onCancel={() => {
                    cancelled.current = true;
                    setConfirming(false);
                  }}
                  onConfirm={() => void form.handleSubmit(send)()}
                />
              ) : (
                <div>
                  <Button
                    ref={saveButton}
                    type="submit"
                    loading={mutation.isPending}
                    data-testid="save-stream"
                  >
                    {t("events.action.configureStream")}
                  </Button>
                </div>
              )}
            </form>
          </Form>
        ) : (
          <StreamFacts detail={detail} />
        )}
      </CardContent>
    </Card>
  );
}

/**
 * 007 EARS-32 — the confirmation of a change on a `live` event, by the rules of
 * EARS-16: it takes the focus, Esc cancels, and the second click of a double-click
 * on the save, or the repeats of an Enter held down there, which land on the confirm
 * button, do not confirm.
 */
function StreamChangeConfirm({
  pending,
  onCancel,
  onConfirm,
}: {
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations();
  const textId = useId();
  const confirmButton = useRef<HTMLButtonElement>(null);
  useEffect(() => confirmButton.current?.focus(), []);
  return (
    <div
      role="group"
      aria-label={t("events.streamChange.confirm")}
      className="flex flex-col gap-3"
      data-testid="stream-confirm"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || pending) return;
        event.preventDefault();
        onCancel();
      }}
    >
      <p id={textId} className="text-sm font-bold">
        {t("events.streamChange.warning")}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button
          ref={confirmButton}
          type="button"
          loading={pending}
          aria-describedby={textId}
          data-testid="stream-confirm-submit"
          onKeyDown={(event) => {
            if (event.repeat) event.preventDefault();
          }}
          onClick={(event) => {
            if (event.detail > 1) return;
            onConfirm();
          }}
        >
          {t("events.streamChange.confirm")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          data-testid="stream-confirm-cancel"
          onClick={onCancel}
        >
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}
