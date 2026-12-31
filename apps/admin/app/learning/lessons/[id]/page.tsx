"use client";

import { useParams } from "next/navigation";
import { Authenticated } from "@refinedev/core";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  EVENT_LIFECYCLE_STATES,
  EVENT_PARTICIPATION_FORMATS,
  STREAM_PROVIDERS,
  type EventLifecycleState,
  type EventParticipationFormat,
  type StreamProvider,
} from "@ds/schemas";
import { LessonCompositionScreen } from "@ds/learning/admin";
import { AppShell } from "@/components/app-shell";
import { BackToList } from "@/components/back-to-list";
import { LearningPartnerField } from "@/components/learning-partner-field";
import { LearningRelationPicker } from "@/components/learning-relation-picker";
import { adminQueryClient, adminSessionQuery } from "@/lib/admin-session-cache";
import { learningAdminTransport } from "@/lib/learning-admin-transport";
import { formatAdminEventTime } from "@/lib/event-time";

/**
 * One lesson's composition (024 EARS-28, #4011): steps of the catalog's types,
 * order, removal and publication — the shared `@ds/learning/admin` screen over
 * this host's transport. Provider names reuse the event broadcast labels; a
 * step's partner is picked with the course page's partner field, an event of the
 * lesson with the course page's event picker.
 */
export default function LearningLessonPage() {
  const t = useTranslations();
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  // As on the rules page: the roles only decide what is drawn, the server refuses.
  const session = useQuery(adminSessionQuery, adminQueryClient);
  const providerLabels = Object.fromEntries(
    STREAM_PROVIDERS.map((provider) => [
      provider,
      t(`events.providers.${provider}`),
    ]),
  ) as Record<StreamProvider, string>;
  const stateLabels = Object.fromEntries(
    EVENT_LIFECYCLE_STATES.map((state) => [state, t(`events.state.${state}`)]),
  ) as Record<EventLifecycleState, string>;
  const formatLabels = Object.fromEntries(
    EVENT_PARTICIPATION_FORMATS.map((format) => [
      format,
      t(`events.participationFormats.${format}`),
    ]),
  ) as Record<EventParticipationFormat, string>;
  return (
    <Authenticated key={`learning-lesson-${id}`} redirectOnFail="/login">
      <AppShell>
        <div className="flex flex-col gap-6">
          <BackToList href="/learning" label={t("learning.backToList")} />
          <LessonCompositionScreen
            lessonId={id}
            transport={learningAdminTransport}
            providerLabels={providerLabels}
            staffRoles={session.data?.roles ?? []}
            rulesHref={(kind, scopeId) => `/learning/rules/${kind}/${scopeId}`}
            eventField={{
              stateLabels,
              formatLabels,
              picker: (field) => (
                <LearningRelationPicker
                  {...field}
                  resource="events"
                  placeholder={t("learning.schools.pick.club")}
                  // Two dates of one seminar, or a cancelled event and its
                  // replacement, share a title (024 EARS-61).
                  optionLabel={(row) =>
                    [
                      row.title,
                      row.startsAt &&
                        row.participationFormat &&
                        formatAdminEventTime({
                          startsAt: row.startsAt,
                          participationFormat: row.participationFormat,
                          venueTimeZone: row.venueTimeZone ?? null,
                        }),
                      row.state && stateLabels[row.state],
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  }
                />
              ),
            }}
            partnerField={(field) => (
              <LearningPartnerField
                {...field}
                label={t("learning.stepPartner")}
              />
            )}
          />
        </div>
      </AppShell>
    </Authenticated>
  );
}
