"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Authenticated, useUpdate } from "@refinedev/core";
import { useTranslations } from "next-intl";
import {
  Alert,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Link as DsLink,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@ds/design-system";
import {
  isEventEditable,
  isStreamConfigurable,
  type EventAdminDetail,
} from "@ds/schemas";
import { AppShell } from "@/components/app-shell";
import { BackToList } from "@/components/back-to-list";
import { EventCancellationPanel } from "@/components/event-cancellation-panel";
import { EventCopyAction } from "@/components/event-copy-action";
import { EventExpertsPanel } from "@/components/event-experts-panel";
import { EventFacts, StreamFacts } from "@/components/event-facts";
import { EventForm } from "@/components/event-form";
import { EventPollsPanel } from "@/components/event-polls-panel";
import { EventSaveRefusalNote } from "@/components/event-save-refusal";
import { StreamConfigForm } from "@/components/stream-config-form";
import { LifecycleActions } from "@/components/lifecycle-actions";
import { LifecycleGraph } from "@/components/lifecycle-graph";
import { RecordingsPanel } from "@/components/recordings-panel";
import { EventProjectsPanel } from "@/components/event-projects-panel";
import { EventDirectionsPanel } from "@/components/event-directions-panel";
import { ProjectPartnersPanel } from "@/components/project-partners-panel";
import { StateBadge } from "@/components/state-badge";
import { eventSaveRefusal, type EventSaveRefusal } from "@/lib/event-save";
import {
  type EventSpecialtyRefused,
  eventSpecialtyRefusal,
} from "@/lib/event-specialty-refusal";
import { eventUpdateVars } from "@/lib/event-update-vars";
import { formatMskDateTime } from "@/lib/msk";
import { useAdminAccess } from "@/lib/use-admin-access";
import { useEventCard } from "@/lib/use-event-card";
import { useEventPolls } from "@/lib/use-event-polls";

/**
 * Event edit page (design §8) — the single detail surface carrying the aggregate
 * edit (EARS-2, incl. program-PDF replace), the stream config (EARS-3), and the
 * lifecycle action bar (EARS-4/5/6/7). It reads the full `EventAdminDetail` — the
 * single source of truth (EARS-9): the state badge, the МСК air time (EARS-10),
 * the offered transitions, and the current stream config all resolve from one
 * `EventLifecycleState`/aggregate. Mutations re-fetch the detail so the offered
 * transitions + badge stay exactly what the server just wrote.
 *
 * The page renders ONE machine's vocabulary at a time (014 EARS-27): the bar
 * derives its buttons from the server's per-`origin` `validTransitions`, and the
 * stream-config card — a platform-only affordance — is withheld on a `legacy`
 * эфир, which was broadcast off-platform and has no room to configure.
 */
export default function EventEditPage() {
  const t = useTranslations();
  const params = useParams();
  const id = String(params.id);
  // 049 EARS-8 — a broadcast director sees this card without the roster /
  // intake / submissions links, the recordings tab and the legacy commands:
  // those surfaces belong to the platform administrator alone.
  const full = useAdminAccess()?.full === true;
  const card = useEventCard(id);
  const { detail, isLoading } = card;
  const refetch = () => void card.reload();
  const { mutate: update, mutation: updateMutation } =
    useUpdate<EventAdminDetail>();
  const updating = updateMutation.isPending;
  const [specialtyRefusal, setSpecialtyRefusal] =
    useState<EventSpecialtyRefused | null>(null);
  const [editRefusal, setEditRefusal] = useState<EventSaveRefusal | null>(null);
  const [editOk, setEditOk] = useState(false);
  // A save refused because the event left its editable states: the re-read that
  // follows must not take the form, its input and the reason off the screen.
  const [closedUnderEdit, setClosedUnderEdit] = useState(false);
  // Bumped on each landed save so the form can re-baseline itself clean (#1593)
  // — the mutation lives here, so success is this page's fact to report — and
  // when the operator loads the current data after a refusal (EARS-25).
  const [loaded, setLoaded] = useState(0);
  // 007 EARS-17/18 — `cancelled` is terminal: no edit, no stream change. The
  // page shows the cancellation, and no stream card at all.
  const cancelled = detail?.state === "cancelled";
  // 007 EARS-25 — where the server refuses an edit by state, the card shows the
  // data and the reason instead of a form, from the server's own predicates.
  const editable =
    detail && (closedUnderEdit || isEventEditable(detail.state, detail.origin));
  const streamEditable =
    detail && isStreamConfigurable(detail.state, detail.origin);
  const [tab, setTab] = useState("main");
  const polls = useEventPolls(id, detail, refetch);

  return (
    <Authenticated key="events-edit" redirectOnFail="/login">
      <AppShell>
        {isLoading || !detail ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : (
          <div className="flex flex-col gap-6">
            <BackToList />
            {/* Narrow viewports stack the state badge under the title block;
                the single-row `justify-between` only holds from `sm` up, where
                the (potentially long) event title and the badge no longer
                compete for the same line (#1399, adopting the #1387/#1222
                list-header pattern). */}
            <div
              className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between"
              data-testid="event-detail-header"
            >
              <div>
                <h1 className="text-xl font-extrabold text-foreground">
                  {detail.title}
                </h1>
                <p className="text-sm text-muted-foreground">
                  {formatMskDateTime(detail.startsAt)} {t("events.mskSuffix")}
                </p>
                {/* 044 EARS-21 — the platform administrator's way into the
                    event's registrations; view-only, like the roster itself. */}
                {full ? (
                  <div
                    className="flex flex-wrap gap-x-4 gap-y-1"
                    data-testid="event-staff-links"
                  >
                    <DsLink asChild variant="standalone" size="sm">
                      <Link
                        href={`/events/${id}/roster`}
                        data-testid="event-roster-link"
                      >
                        {t("congressRoster.entryLink")}
                      </Link>
                    </DsLink>
                    {/* 046 EARS-2 — the event's congress intake settings, beside
                      its roster; platform administrator only. */}
                    <DsLink asChild variant="standalone" size="sm">
                      <Link
                        href={`/events/${id}/congress-intake`}
                        data-testid="event-congress-intake-link"
                      >
                        {t("congressIntake.entryLink")}
                      </Link>
                    </DsLink>
                    {/* 046 EARS-31 — the event's congress submissions registry,
                      beside its intake settings. */}
                    <DsLink asChild variant="standalone" size="sm">
                      <Link
                        href={`/events/${id}/submissions`}
                        data-testid="event-submissions-link"
                      >
                        {t("congressSubmissions.entryLink")}
                      </Link>
                    </DsLink>
                  </div>
                ) : null}
              </div>
              {/* 007 EARS-22 — «Копировать» sits beside the state badge, OUTSIDE
                  the lifecycle bar: a copy moves no state of this event.
                  Platform administrator only (049 EARS-7/EARS-8): CopyEvent is
                  not a director row, so a director is not offered it. */}
              <div className="flex flex-col items-start gap-3 sm:items-end">
                <StateBadge state={detail.state} />
                {full ? (
                  <EventCopyAction
                    sourceId={id}
                    sourceState={detail.state}
                    sourceVersion={detail.version}
                  />
                ) : null}
              </div>
            </div>

            {/* Without a read of the polls (052 EARS-12) there is no «Опросы»
                tab, so its value falls back to the main one. */}
            <Tabs
              value={tab === "polls" && !polls ? "main" : tab}
              onValueChange={setTab}
            >
              <TabsList>
                <TabsTrigger value="main" data-testid="tab-main">
                  {t("events.tabs.main")}
                </TabsTrigger>
                {full ? (
                  <TabsTrigger value="recordings" data-testid="tab-recordings">
                    {t("events.tabs.recordings")}
                  </TabsTrigger>
                ) : null}
                {/* 012 EARS-7 (#1289) — the event↔expert link editor lives on the
                    event, per 012-design §7 («relationship editors embedded in
                    the existing 007 event form»), in the Stage-A tabbed
                    composition the owner picked (#1282, option B). */}
                <TabsTrigger value="experts" data-testid="tab-experts">
                  {t("events.tabs.experts")}
                </TabsTrigger>
                <TabsTrigger value="projects" data-testid="tab-projects">
                  {t("events.tabs.projects")}
                </TabsTrigger>
                <TabsTrigger value="directions" data-testid="tab-directions">
                  {t("events.tabs.directions")}
                </TabsTrigger>
                {/* ADR-0016 design §2.17 (#4609): an архивный эфир carries no
                    partners (014-design §3.1), so the tab is not offered there. */}
                {detail.origin === "legacy" ? null : (
                  <TabsTrigger value="partners" data-testid="tab-partners">
                    {t("events.tabs.partners")}
                  </TabsTrigger>
                )}
                {polls ? (
                  <TabsTrigger value="polls" data-testid="tab-polls">
                    {t("events.tabs.polls")}
                  </TabsTrigger>
                ) : null}
              </TabsList>

              <TabsContent value="main" className="flex flex-col gap-6">
                {/* Lifecycle actions — only the currently-valid transitions (EARS-7). */}
                <Card>
                  <CardHeader>
                    <CardTitle>{t("events.sections.lifecycle")}</CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-4">
                    {/* 007 EARS-15 — the event's own machine + the current-state hint. */}
                    <LifecycleGraph detail={detail} />
                    <LifecycleActions
                      detail={detail}
                      refetch={refetch}
                      onApplied={card.wrote}
                      legacy={full}
                    />
                  </CardContent>
                </Card>

                {/* 007 EARS-18 — category, public text and replacement, read-only. */}
                {cancelled && detail.cancellation ? (
                  <Card>
                    <CardHeader>
                      <CardTitle>{t("events.cancellation.title")}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <EventCancellationPanel
                        cancellation={detail.cancellation}
                      />
                    </CardContent>
                  </Card>
                ) : null}

                {/* Stream config (EARS-3) — platform эфир only (014 EARS-27).
                    An off-platform (`legacy`) эфир never went live through the
                    006 room and never will: it is an archived recording that
                    already happened elsewhere. Offering it «настроить
                    трансляцию» would put the platform machine's vocabulary on a
                    screen that runs the legacy one, which is exactly what
                    EARS-27 forbids. */}
                {detail.origin === "legacy" || cancelled ? null : (
                  <Card>
                    <CardHeader>
                      <CardTitle>{t("events.sections.stream")}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      {streamEditable ? (
                        <StreamConfigForm detail={detail} card={card} />
                      ) : (
                        <StreamFacts detail={detail} />
                      )}
                    </CardContent>
                  </Card>
                )}

                {/* Aggregate edit + program-PDF replace (EARS-2). */}
                <Card>
                  <CardHeader>
                    <CardTitle>
                      {t(
                        editable ? "events.editTitle" : "events.readOnly.title",
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {editable ? (
                      <>
                        {editRefusal ? (
                          <EventSaveRefusalNote
                            refusal={editRefusal}
                            testId="edit"
                            className="mb-4"
                            onReload={async () => {
                              if (!(await card.reload())) return false;
                              setEditRefusal(null);
                              setClosedUnderEdit(false);
                              setLoaded((n) => n + 1);
                              return true;
                            }}
                          />
                        ) : null}
                        {editOk ? (
                          <Alert
                            variant="success"
                            className="mb-4"
                            data-testid="edit-ok"
                          >
                            {t("events.toast.updated")}
                          </Alert>
                        ) : null}
                        <EventForm
                          detail={detail}
                          submitLabel={t("common.save")}
                          submitting={updating}
                          loaded={loaded}
                          specialtyRefusal={specialtyRefusal}
                          onSubmit={(values, rendered) => {
                            setEditRefusal(null);
                            setEditOk(false);
                            const version = card.versionToSend(rendered);
                            // The body is projected by `eventUpdateVars`, which owns
                            // the one branch that is a contract and not a rename: an
                            // архивный эфир may legitimately have no «Школа / серия»,
                            // and `UpdateEventRequest.school` is `.min(1).optional()`
                            // — so the key is OMITTED rather than sent empty (014
                            // EARS-24). `origin` is the server's fact, which is why
                            // it comes from the detail and not from the form.
                            const vars = eventUpdateVars(values, {
                              legacy: detail.origin === "legacy",
                              version,
                            });
                            update(
                              { resource: "events", id, values: vars },
                              {
                                onSuccess: ({ data }) => {
                                  card.wrote(version, data);
                                  setEditOk(true);
                                  setLoaded((n) => n + 1);
                                  refetch();
                                },
                                onError: (error) => {
                                  setSpecialtyRefusal(
                                    eventSpecialtyRefusal(error),
                                  );
                                  const refusal = eventSaveRefusal(error, {
                                    closed: "events.errors.saveClosed",
                                    fallback: "events.errors.updateFailed",
                                  });
                                  setEditRefusal(refusal);
                                  setClosedUnderEdit(
                                    refusal.stateKey !== undefined,
                                  );
                                },
                              },
                            );
                          }}
                        />
                      </>
                    ) : (
                      <EventFacts detail={detail} />
                    )}
                  </CardContent>
                </Card>
              </TabsContent>

              {/* «Записи» (014 EARS-1/EARS-2) — the recordings panel and the
                  event-level readiness date. It re-fetches the event detail on a
                  readiness-date save so the badge/aggregate above stays the one
                  the server just wrote (EARS-9). */}
              {full ? (
                <TabsContent value="recordings">
                  <Card>
                    <CardHeader>
                      <CardTitle>{t("recordings.title")}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <RecordingsPanel event={detail} card={card} />
                    </CardContent>
                  </Card>
                </TabsContent>
              ) : null}

              {/* «Эксперты» (012 EARS-7) — the event↔expert link editor. */}
              <TabsContent value="experts">
                <Card>
                  <CardHeader>
                    <CardTitle>{t("eventExperts.title")}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <EventExpertsPanel mode="event" entityId={id} />
                  </CardContent>
                </Card>
              </TabsContent>

              {/* «Проекты» (012 EARS-6, 012-design §7) — the relationship editor
                  is embedded in the existing 007 event form rather than living on
                  a page of its own: a link is authored while looking at the event
                  it belongs to, and a separate screen would make the operator
                  hold both ends in their head. */}
              <TabsContent value="projects">
                <Card>
                  <CardHeader>
                    <CardTitle>{t("eventProjects.title")}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <EventProjectsPanel mode="event" entityId={id} />
                  </CardContent>
                </Card>
              </TabsContent>

              {/* «Направления» (012 EARS-11, 012-design §5.1/§7) — the event↔direction
                  editor sits beside the projects tab for the same reason: the
                  «event form» EARS-11 names is this detail surface, and a direction
                  is chosen while looking at the event it classifies. Only
                  already-created, non-retired directions are offerable — the picker
                  authors links, never taxonomy. */}
              <TabsContent value="directions">
                <Card>
                  <CardHeader>
                    <CardTitle>{t("eventDirections.title")}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <EventDirectionsPanel mode="event" entityId={id} />
                  </CardContent>
                </Card>
              </TabsContent>

              {/* «Партнёры» (ADR-0016 design §2.17, #4609) — the event's partner
                  organisations, picked from «Организации» with a role, a level,
                  a note and the primary mark. The same relationship editor as a
                  project's «Организации», with the event as the fixed endpoint;
                  it replaces the free-text «Спонсор / партнёр» field. */}
              {detail.origin === "legacy" ? null : (
                <TabsContent value="partners">
                  <Card>
                    <CardHeader>
                      <CardTitle>{t("eventPartners.title")}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ProjectPartnersPanel mode="event" entityId={id} />
                    </CardContent>
                  </Card>
                </TabsContent>
              )}

              {/* «Опросы» (052) — for the platform administrator and the
                  broadcast director alike (EARS-13). */}
              {polls ? (
                <TabsContent value="polls">
                  <Card>
                    <CardHeader>
                      <CardTitle>{t("eventPolls.title")}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <EventPollsPanel
                        eventId={id}
                        eventState={detail.state}
                        read={polls}
                        onEventChanged={refetch}
                      />
                    </CardContent>
                  </Card>
                </TabsContent>
              ) : null}
            </Tabs>
          </div>
        )}
      </AppShell>
    </Authenticated>
  );
}
