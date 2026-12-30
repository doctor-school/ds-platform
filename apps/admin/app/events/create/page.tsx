"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Authenticated, useCreate, useCustomMutation } from "@refinedev/core";
import { useTranslations } from "next-intl";
import NextLink from "next/link";
import { Link, SaveRefusal } from "@ds/design-system";
import type { CreateEventProjectRequest, EventAdminDetail } from "@ds/schemas";
import { AppShell } from "@/components/app-shell";
import { BackToList } from "@/components/back-to-list";
import { EventForm } from "@/components/event-form";
import { eventCreateVars } from "@/lib/event-create-vars";
import {
  type EventSpecialtyRefused,
  eventSpecialtyRefusal,
} from "@/lib/event-specialty-refusal";
import {
  type EventTimeRefused,
  eventTimeRefusal,
} from "@/lib/event-time-refusal";
import { useAdminAccess } from "@/lib/use-admin-access";
import {
  type CreateLegacyBroadcastVars,
  eventProjectsUrl,
} from "@/providers/data-provider";

/**
 * Create-event page (EARS-1) — the operator authors a `draft` event with the full
 * field set + program PDF; on success it routes to the event's edit page (where
 * the stream config + lifecycle actions live). Stock DS form (EARS-11), RU copy
 * (EARS-10). The multipart create rides `dataProvider.create`.
 *
 * 014 EARS-24 — with «Это архивный эфир» checked the same form emits a legacy
 * body instead: JSON to `POST /v1/admin/legacy-broadcasts`, no PDF and no
 * partner, the recording included. Both routes land on the same detail page.
 *
 * 012 EARS-26/29/30 (#2509) — both bodies carry the kind, the participation
 * format and the audience. A project chosen in the form (which prefilled the
 * audience) is linked right after the create through the ordinary
 * event↔project link command; if that link is refused the event exists
 * without it, so the page says so and links the event instead of moving on.
 */
export default function CreateEventPage() {
  const t = useTranslations();
  // 049 EARS-8 — «Это архивный эфир» is the platform administrator's option.
  const access = useAdminAccess();
  const router = useRouter();
  const { mutate: create, mutation } = useCreate();
  const { mutate: link, mutation: linking } = useCustomMutation();
  const [error, setError] = useState<string | null>(null);
  const [specialtyRefusal, setSpecialtyRefusal] =
    useState<EventSpecialtyRefused | null>(null);
  const [timeRefusal, setTimeRefusal] = useState<EventTimeRefused | null>(null);
  const [unlinked, setUnlinked] = useState<string | null>(null);

  return (
    <Authenticated key="events-create" redirectOnFail="/login">
      <AppShell>
        <div className="mb-4">
          <BackToList />
        </div>
        <h1 className="mb-6 text-xl font-extrabold text-foreground">
          {t("events.createTitle")}
        </h1>
        {error ? (
          <SaveRefusal className="mb-4" data-testid="create-error">
            {error}
          </SaveRefusal>
        ) : null}
        {unlinked ? (
          <SaveRefusal className="mb-4" data-testid="project-link-error">
            <p>{t("events.errors.projectLinkFailed")}</p>
            <Link asChild>
              <NextLink href={`/events/${unlinked}`}>
                {t("events.errors.openCreated")}
              </NextLink>
            </Link>
          </SaveRefusal>
        ) : null}
        <EventForm
          submitLabel={t("common.save")}
          specialtyRefusal={specialtyRefusal}
          timeRefusal={timeRefusal}
          offerLegacy={access?.full === true}
          submitting={mutation.isPending || linking.isPending}
          onSubmit={(values) => {
            setError(null);
            setUnlinked(null);
            const classification = {
              kindId: values.kindId,
              participationFormat: values.participationFormat,
              audience: values.audience,
            };
            const onSuccess = (data: { data: unknown }) => {
              const created = data.data as EventAdminDetail;
              const open = () => router.push(`/events/${created.id}`);
              if (!values.projectId) return open();
              const body: CreateEventProjectRequest = {
                eventId: created.id,
                projectId: values.projectId,
              };
              link(
                {
                  url: eventProjectsUrl.collection(),
                  method: "post",
                  values: body,
                },
                { onSuccess: open, onError: () => setUnlinked(created.id) },
              );
            };
            if (values.legacy && values.recording) {
              const legacyVars: CreateLegacyBroadcastVars = {
                title: values.title,
                school: values.school,
                heldAtMsk: values.startsAt,
                durationMin: values.durationMin,
                description: values.description,
                specialties: values.specialties,
                specialtyLinks: values.specialtyLinks,
                recording: values.recording,
                ...classification,
              };
              create(
                { resource: "legacy-broadcasts", values: legacyVars },
                {
                  onSuccess,
                  onError: (refused) => {
                    setSpecialtyRefusal(eventSpecialtyRefusal(refused));
                    setError(t("events.errors.createLegacyFailed"));
                  },
                },
              );
              return;
            }
            create(
              { resource: "events", values: eventCreateVars(values) },
              {
                onSuccess,
                onError: (refused) => {
                  setSpecialtyRefusal(eventSpecialtyRefusal(refused));
                  setTimeRefusal(eventTimeRefusal(refused));
                  setError(t("events.errors.createFailed"));
                },
              },
            );
          }}
        />
      </AppShell>
    </Authenticated>
  );
}
