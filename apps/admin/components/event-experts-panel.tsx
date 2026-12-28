"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { useCustom, useCustomMutation, useOne } from "@refinedev/core";
import { useTranslations } from "next-intl";
import type { z } from "zod";
import {
  Alert,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Link as DsLink,
  NativeSelect,
  Switch,
  SaveRefusal,
} from "@ds/design-system";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@ds/design-system/form";
import { Combobox } from "@ds/design-system/blocks";
import {
  ADMIN_LIST_PAGE_SIZE_MAX,
  EVENT_EXPERT_PROGRAM_ROLE_LABELS,
  EVENT_EXPERT_PROGRAM_ROLES,
  EventExpertProgramRoleSchema,
  type CreateEventExpertRequest,
  type EventAdminDetail,
  type EventExpertAdminList,
  type EventExpertAdminListItem,
  type ExpertAdminDetail,
  type UpdateEventExpertRequest,
} from "@ds/schemas";
import {
  EventExpertFormSchema,
  type EventExpertFormFields,
} from "@/lib/form-schemas";
import { canAccessPath } from "@/lib/admin-access";
import { useAdminAccess } from "@/lib/use-admin-access";
import { taxonomyErrorKey } from "@/lib/taxonomy-errors";
import { useLocalizedResolver } from "@/lib/use-localized-resolver";
import { useRevealingSubmit } from "@/lib/use-revealing-submit";
import { eventExpertsUrl } from "@/providers/data-provider";
import { RelationshipEndpointPicker } from "@/components/relationship-endpoint-picker";
import { useRelationshipCombobox } from "@/lib/use-relationship-combobox";

/**
 * The 012 EARS-7 event↔expert link editor (#1289), embedded from either endpoint.
 *
 * PLACEMENT comes from 012-design §7: «the admin owns four resource
 * lists/details/forms plus relationship editors EMBEDDED IN THE EXISTING 007
 * EVENT FORM and the endpoint details». It is not a fifth top-level resource
 * list: the same panel authors «who speaks at this event» from the event or
 * expert currently in context. It extends the tab composition the Stage-A owner
 * pick settled (#1282, option B).
 *
 * NO DELETE, anywhere (012-design §5.1). Retire frees the slot in the merged
 * speaker projection and keeps the row addressable; restore brings it back. The
 * panel says that in plain RU rather than leaving the operator to guess whether
 * «отозвать» destroys anything.
 *
 * THE ENDPOINTS ARE NOT PATCHABLE. Re-pointing a link at another expert or event
 * would rewrite a row the audit ledger already attributes, so the edit dialog
 * renders the expert as a FACT and offers only role, caption + slot; changing the expert
 * is a retire plus a new link, and the copy says so.
 *
 * Every write rides the provider's `custom` path, which owns the EARS-16/17
 * protocol headers: a fresh `Idempotency-Key` per call, and `If-Match` built from
 * the `version` this panel rendered the row from. A stale version comes back as
 * 412 and is SHOWN («связь изменилась в другом окне») — never applied blindly.
 */
export function EventExpertsPanel({
  mode,
  entityId,
}: {
  mode: "event" | "expert";
  entityId: string;
}) {
  const t = useTranslations();
  const [showRetired, setShowRetired] = useState(false);
  // An object, so a repeated refusal of the same kind is a new one (#4753).
  const [refusal, setRefusal] = useState<{ messageKey: string } | null>(null);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);

  // One read for both halves of the surface: the retired rows are not a separate
  // resource, they are the same list without the default filter, and fetching
  // them only when the toggle flips would make «показать отозванные» a spinner
  // instead of a reveal.
  const { query } = useCustom<EventExpertAdminList>({
    url: eventExpertsUrl.collection({
      ...(mode === "event" ? { eventId: entityId } : { expertId: entityId }),
      includeRetired: true,
      pageSize: ADMIN_LIST_PAGE_SIZE_MAX,
    }),
    method: "get",
    // EARS-32 — the operator leaves for the expert's card, publishes it and comes
    // back, by a link or from another browser tab: the warning must not outlive that.
    queryOptions: { staleTime: 0, refetchOnWindowFocus: true },
  });

  function announce(toastKey: string) {
    setRefusal(null);
    setNoticeKey(toastKey);
    void query.refetch();
  }

  /** The re-read a refused edit asks for; the banners of older answers go. */
  function reload() {
    setRefusal(null);
    setNoticeKey(null);
    void query.refetch();
  }

  function fail(error: unknown, fallbackKey: string) {
    setNoticeKey(null);
    setRefusal({ messageKey: taxonomyErrorKey(error, fallbackKey) });
  }

  if (query.isLoading) {
    return (
      <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
    );
  }

  // The QUERY is the source of presence, not `result`: Refine's `result.data`
  // substitutes a frozen `{}` when the query has no answer, so a check against it
  // reads "loaded" for a failed read and then trips over `list.data`.
  const list = query.data?.data;
  if (!list) {
    return (
      <Alert variant="danger" data-testid="event-experts-error">
        {t("eventExperts.errors.loadFailed")}
      </Alert>
    );
  }

  const active = list.data.filter((row) => row.status === "active");
  const retired = list.data.filter((row) => row.status === "retired");

  return (
    <div className="flex flex-col gap-6" data-testid="event-experts-panel">
      <p className="text-sm text-muted-foreground">
        {t(`eventExperts.description.${mode}`)}
      </p>

      {refusal ? (
        <SaveRefusal
          attempt={refusal}
          data-testid="event-experts-command-error"
        >
          {t(refusal.messageKey)}
        </SaveRefusal>
      ) : noticeKey ? (
        <Alert variant="success" data-testid="event-experts-notice">
          {t(noticeKey)}
        </Alert>
      ) : null}

      <div>
        <LinkDialog
          mode={mode}
          entityId={entityId}
          linkedEventIds={list.data.map((row) => row.eventId)}
          row={null}
          onDone={announce}
          onReload={reload}
          onError={fail}
        />
      </div>

      {active.length === 0 ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="event-experts-empty"
        >
          {t(`eventExperts.empty.${mode}`)}
        </p>
      ) : (
        <div className="flex flex-col gap-3" data-testid="event-experts-active">
          {active.map((row) => (
            <LinkRow
              key={row.id}
              mode={mode}
              entityId={entityId}
              row={row}
              onDone={announce}
              onReload={reload}
              onError={fail}
            />
          ))}
        </div>
      )}

      <div className="flex flex-col gap-3 border-t-2 border-border pt-6">
        {/* The DS Switch wraps its own <label>, so the visible text is its
            child — a sibling <label htmlFor> would name the control twice. */}
        <Switch
          id="event-experts-show-retired"
          data-testid="event-experts-show-retired"
          checked={showRetired}
          onChange={(event) => setShowRetired(event.target.checked)}
        >
          {t("eventExperts.showRetired")}
        </Switch>
        {showRetired ? (
          <div
            className="flex flex-col gap-3"
            data-testid="event-experts-retired"
          >
            {retired.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("eventExperts.retiredEmpty")}
              </p>
            ) : (
              retired.map((row) => (
                <LinkRow
                  key={row.id}
                  mode={mode}
                  entityId={entityId}
                  row={row}
                  onDone={announce}
                  onReload={reload}
                  onError={fail}
                />
              ))
            )}
          </div>
        ) : null}
      </div>

      <p className="text-sm text-muted-foreground">
        {t("eventExperts.noDeleteNote")}
      </p>
    </div>
  );
}

type DoneHandler = (toastKey: string) => void;
type ErrorHandler = (error: unknown, fallbackKey: string) => void;

/**
 * One link — the expert, the programme role and caption, the slot it holds in
 * the event's speaker projection, and the actions its CURRENT status allows
 * (retire on an active row, restore on a retired one; never both).
 */
function LinkRow({
  mode,
  entityId,
  row,
  onDone,
  onReload,
  onError,
}: {
  mode: "event" | "expert";
  entityId: string;
  row: EventExpertAdminListItem;
  onDone: DoneHandler;
  onReload: () => void;
  onError: ErrorHandler;
}) {
  const t = useTranslations();
  const access = useAdminAccess();
  const retiredRow = row.status === "retired";
  const expertCardHref = `/experts/${row.expertId}`;

  return (
    <section
      className="flex flex-col gap-3 border-2 border-border p-4"
      data-testid={`event-expert-row-${row.id}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-base font-extrabold text-foreground">
          {mode === "event" ? (
            <ExpertName expertId={row.expertId} />
          ) : (
            <EventName eventId={row.eventId} />
          )}
        </h3>
        {/* Only a retired link names its status: every row of the main list is
            active, so a badge there would tell the operator nothing. */}
        {retiredRow ? (
          <Badge variant="label" data-testid={`event-expert-status-${row.id}`}>
            {t("eventExperts.statuses.retired")}
          </Badge>
        ) : null}
      </div>

      {/* EARS-32 — the site shows only published experts, so an active link to
          any other one says why the expert is missing there. A note, not the
          variant's live region: several rows of static content would all
          announce themselves. The card is offered only to a role that may open
          it: a broadcast director may not (049 EARS-8). */}
      {mode === "event" && !retiredRow && row.expertStatus !== "published" ? (
        <Alert
          variant="warn"
          role="note"
          data-testid={`event-expert-not-published-${row.id}`}
        >
          <p>{t("eventExperts.expertNotVisible")}</p>
          {access && canAccessPath(access, expertCardHref) ? (
            <DsLink asChild variant="inline" size="sm">
              <Link
                href={expertCardHref}
                data-testid={`event-expert-card-link-${row.id}`}
              >
                {t("eventExperts.openExpertCard")}
              </Link>
            </DsLink>
          ) : null}
        </Alert>
      ) : null}

      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Fact label={t("eventExperts.columns.programRole")}>
          <span data-testid={`event-expert-program-role-${row.id}`}>
            {EVENT_EXPERT_PROGRAM_ROLE_LABELS[row.programRole]}
          </span>
        </Fact>
        <Fact label={t("eventExperts.columns.role")}>
          {/* The caption above the name is optional (EARS-31), and §2.4's
              editorial removal also clears it (#1306); either way the row still
              holds its slot, so it renders labelled rather than blank. */}
          <span data-testid={`event-expert-role-${row.id}`}>
            {row.role ?? t("common.notSet")}
          </span>
        </Fact>
        <Fact label={t("eventExperts.columns.position")}>
          <span data-testid={`event-expert-position-${row.id}`}>
            {String(row.position)}
          </span>
        </Fact>
      </dl>

      <div className="flex flex-wrap gap-2">
        {retiredRow ? null : (
          <LinkDialog
            mode={mode}
            entityId={entityId}
            linkedEventIds={[]}
            row={row}
            onDone={onDone}
            onReload={onReload}
            onError={onError}
          />
        )}
        <CommandButton
          row={row}
          command={retiredRow ? "restore" : "retire"}
          onDone={onDone}
          onError={onError}
        />
      </div>
    </section>
  );
}

/**
 * The expert's name, resolved per rendered row.
 *
 * The join list item carries of the expert its `expertId` and publication status
 * and no name (012-design §5.1), and an id is not something an operator can
 * recognise. Resolving here rather than pre-loading an expert index is what
 * keeps it CORRECT at any roster size: exactly the handful of experts actually
 * linked to this event are fetched, instead of one bounded page that would
 * silently fail to name anyone past its last row.
 */
function ExpertName({ expertId }: { expertId: string }) {
  const t = useTranslations();
  const { result, query } = useOne<ExpertAdminDetail>({
    resource: "experts",
    id: expertId,
  });

  if (query.isLoading) return <>{t("common.loading")}</>;
  if (!result) return <>{t("eventExperts.unknownExpert")}</>;
  // A null name means the expert was editorially removed (#1306, §2.4).
  return <>{result.name ?? t("experts.removedName")}</>;
}

/** Resolve the opposite event endpoint when the panel is mounted on an expert. */
function EventName({ eventId }: { eventId: string }) {
  const t = useTranslations();
  const { result, query } = useOne<EventAdminDetail>({
    resource: "events",
    id: eventId,
  });

  if (query.isLoading) return <>{t("common.loading")}</>;
  if (!result) return <>{t("eventExperts.unknownEvent")}</>;
  return <>{result.title}</>;
}

function Fact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground">{children}</dd>
    </div>
  );
}

/**
 * Retire or restore, behind a modal that must be ANSWERED.
 *
 * `AlertDialog`, not `Dialog`: retire pulls an expert out of the speaker list
 * every doctor sees on the event page and frees their slot; restore puts them
 * back and can be refused when the slot was taken meanwhile. Neither is a
 * walk-away action. The refusal is shown by keeping the modal's owner mounted —
 * the panel banner — rather than swallowed on close.
 */
function CommandButton({
  row,
  command,
  onDone,
  onError,
}: {
  row: EventExpertAdminListItem;
  command: "retire" | "restore";
  onDone: DoneHandler;
  onError: ErrorHandler;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const { mutate, mutation } = useCustomMutation();
  const testId = `event-expert-${row.id}-${command}`;

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" data-testid={testId}>
          {t(`eventExperts.action.${command}`)}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent data-testid={`${testId}-confirm`}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t(`eventExperts.confirm.${command}Title`)}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t(`eventExperts.confirm.${command}Body`)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            data-testid={`${testId}-submit`}
            disabled={mutation.isPending}
            onClick={(event) => {
              event.preventDefault();
              mutate(
                {
                  url: eventExpertsUrl.command(row.id, command),
                  method: "post",
                  values: {},
                  meta: { version: row.version },
                },
                {
                  onSuccess: () => {
                    setOpen(false);
                    onDone(
                      command === "retire"
                        ? "eventExperts.toast.retired"
                        : "eventExperts.toast.restored",
                    );
                  },
                  onError: (error) => {
                    setOpen(false);
                    onError(error, "eventExperts.errors.commandFailed");
                  },
                },
              );
            }}
          >
            {t(`eventExperts.action.${command}`)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The form's values for a stored link, or an empty form for a new one. */
function linkFields(
  row: EventExpertAdminListItem | null,
  expertId: string,
): EventExpertFormFields {
  return {
    expertId: row?.expertId ?? expertId,
    // No preselected role on create: the operator chooses (EARS-31).
    programRole: row?.programRole ?? "",
    role: row?.role ?? "",
    positionText: row ? String(row.position) : "",
  };
}

/**
 * Create a link (no row) or edit one (row present) — one form, because both
 * author the same pair of editorial values.
 *
 * `Dialog`, not `AlertDialog`: a half-filled form the operator changes their mind
 * about is exactly the walk-away case.
 *
 * A refused write keeps the dialog and everything typed (#1978): a taken
 * position is said at its field, any other reason above the form, and the
 * corrected form is sent again from where it stands. The panel re-reads its list
 * under an open dialog, so nothing here is keyed to that list: an edit takes the
 * row — its values and its version — at the moment it is opened.
 */
function LinkDialog({
  mode,
  entityId,
  linkedEventIds,
  row: current,
  onDone,
  onReload,
  onError,
}: {
  mode: "event" | "expert";
  entityId: string;
  linkedEventIds: string[];
  row: EventExpertAdminListItem | null;
  onDone: DoneHandler;
  onReload: () => void;
  onError: ErrorHandler;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  // Read when an answer arrives, long after the render that sent the write.
  const opened = useRef(false);
  const [row, setRow] = useState(current);
  const [refusal, setRefusal] = useState<{
    messageKey: string;
    stale: boolean;
  } | null>(null);
  const [selectedEventId, setSelectedEventId] = useState("");
  const { mutate, mutation } = useCustomMutation();
  const form = useForm<EventExpertFormFields>({
    mode: "onTouched",
    resolver: useLocalizedResolver(
      EventExpertFormSchema as unknown as z.ZodType<
        EventExpertFormFields,
        EventExpertFormFields
      >,
      "eventExperts.validation",
    ),
    defaultValues: linkFields(current, mode === "expert" ? entityId : ""),
  });

  function changeOpen(next: boolean) {
    opened.current = next;
    if (next && current) {
      setRow(current);
      form.reset(linkFields(current, current.expertId));
    }
    if (!next) {
      setRefusal(null);
      form.clearErrors();
    }
    setOpen(next);
  }

  function done(toastKey: string) {
    opened.current = false;
    setOpen(false);
    setSelectedEventId("");
    form.reset(linkFields(null, mode === "expert" ? entityId : ""));
    onDone(toastKey);
  }

  function refuse(error: unknown, fallbackKey: string) {
    // Closed meanwhile: the panel says it, or nobody would.
    if (!opened.current) return onError(error, fallbackKey);
    const messageKey = taxonomyErrorKey(error, fallbackKey);
    if (messageKey === "eventExperts.errors.positionOccupied") {
      form.setError(
        "positionText",
        { type: "server", message: t(messageKey) },
        { shouldFocus: true },
      );
      return;
    }
    setRefusal({
      messageKey,
      stale: messageKey === "eventExperts.errors.stale",
    });
  }

  function submit(values: EventExpertFormFields) {
    setRefusal(null);
    const position = Number(values.positionText.trim());
    // The resolver has refused `""`, so only a closed-set value reaches here.
    const programRole = EventExpertProgramRoleSchema.parse(values.programRole);
    // A blank caption is no caption; on an edit `null` clears a stored one.
    const caption = values.role.trim();
    const role = caption.length > 0 ? caption : null;
    if (row) {
      const body: UpdateEventExpertRequest = {
        programRole,
        role,
        position,
      };
      mutate(
        {
          url: eventExpertsUrl.row(row.id),
          method: "patch",
          values: body,
          meta: { version: row.version },
        },
        {
          onSuccess: () => done("eventExperts.toast.updated"),
          onError: (error) => refuse(error, "eventExperts.errors.updateFailed"),
        },
      );
      return;
    }

    const body: CreateEventExpertRequest = {
      eventId: mode === "event" ? entityId : selectedEventId,
      expertId: mode === "expert" ? entityId : values.expertId,
      programRole,
      role,
      position,
    };
    mutate(
      { url: eventExpertsUrl.collection(), method: "post", values: body },
      {
        onSuccess: () => done("eventExperts.toast.added"),
        onError: (error) => refuse(error, "eventExperts.errors.addFailed"),
      },
    );
  }

  const onFormSubmit = useRevealingSubmit(form, submit);

  const triggerLabel = row
    ? t("eventExperts.edit")
    : t(`eventExperts.add.${mode}`);
  const testId = row ? `event-expert-edit-${row.id}` : "event-expert-add";

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button
          variant={row ? "outline" : "default"}
          size="sm"
          data-testid={testId}
        >
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent data-testid={`${testId}-dialog`}>
        <DialogHeader>
          <DialogTitle>
            {row
              ? t("eventExperts.editTitle")
              : t(`eventExperts.addTitle.${mode}`)}
          </DialogTitle>
          <DialogDescription>
            {row
              ? t("eventExperts.editDescription")
              : t(`eventExperts.addDescription.${mode}`)}
          </DialogDescription>
        </DialogHeader>
        {refusal ? (
          <SaveRefusal attempt={refusal} data-testid={`${testId}-error`}>
            <div className="flex flex-col gap-2">
              <span>{t(refusal.messageKey)}</span>
              {refusal.stale ? (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid={`${testId}-reload`}
                    onClick={() => {
                      changeOpen(false);
                      onReload();
                    }}
                  >
                    {t("eventExperts.action.reload")}
                  </Button>
                </div>
              ) : null}
            </div>
          </SaveRefusal>
        ) : null}
        <Form {...form}>
          <form
            className="flex flex-col gap-4"
            data-testid={`${testId}-form`}
            noValidate
            onSubmit={onFormSubmit}
          >
            {row ? (
              // The endpoints are not patchable, so on an edit the expert is a
              // FACT, not a control: a disabled dropdown would invite an operator
              // to try, and the honest answer — «retire and link again» — is what
              // the dialog description says instead.
              <Fact
                label={t(
                  mode === "event"
                    ? "eventExperts.fields.expert"
                    : "eventExperts.fields.event",
                )}
              >
                <span data-testid={`${testId}-endpoint`}>
                  {mode === "event" ? (
                    <ExpertName expertId={row.expertId} />
                  ) : (
                    <EventName eventId={row.eventId} />
                  )}
                </span>
              </Fact>
            ) : mode === "event" ? (
              <ExpertPicker
                value={form.watch("expertId")}
                onChange={(next) =>
                  form.setValue("expertId", next, { shouldValidate: true })
                }
              />
            ) : (
              <RelationshipEndpointPicker
                endpoint="event"
                excludedIds={linkedEventIds}
                value={selectedEventId}
                onChange={setSelectedEventId}
                testIdPrefix="event-expert-event"
                copy={{
                  search: t("eventExperts.eventSearchLabel"),
                  searchPlaceholder: t("eventExperts.eventSearchPlaceholder"),
                  select: t("eventExperts.fields.event"),
                  selectPlaceholder: t("eventExperts.eventPlaceholder"),
                  noOptions: t("eventExperts.eventsEmpty"),
                }}
              />
            )}
            {row ? null : (
              <FormField
                control={form.control}
                name="expertId"
                render={() => (
                  <FormItem>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            {/* EARS-31 — the programme role is a closed two-value set, so it is
                the admin's closed-vocabulary select (as the 017 «Вид связи»
                box), never free text; its labels come from the SSOT map. */}
            <FormField
              control={form.control}
              name="programRole"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor={`${testId}-program-role`}>
                    {t("eventExperts.fields.programRole")}
                  </FormLabel>
                  <FormControl>
                    <NativeSelect
                      id={`${testId}-program-role`}
                      data-testid={`${testId}-program-role`}
                      {...field}
                    >
                      <option value="">
                        {t("eventExperts.fields.programRolePlaceholder")}
                      </option>
                      {EVENT_EXPERT_PROGRAM_ROLES.map((value) => (
                        <option key={value} value={value}>
                          {EVENT_EXPERT_PROGRAM_ROLE_LABELS[value]}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormControl>
                  <FormMessage>
                    {t("eventExperts.fields.programRoleHint")}
                  </FormMessage>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="role"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor={`${testId}-role`}>
                    {t("eventExperts.fields.role")}
                  </FormLabel>
                  <FormControl>
                    <Input
                      id={`${testId}-role`}
                      data-testid={`${testId}-role`}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage>{t("eventExperts.fields.roleHint")}</FormMessage>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="positionText"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor={`${testId}-position`}>
                    {t("eventExperts.fields.position")}
                  </FormLabel>
                  <FormControl>
                    <Input
                      id={`${testId}-position`}
                      data-testid={`${testId}-position`}
                      inputMode="numeric"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage>
                    {t("eventExperts.fields.positionHint")}
                  </FormMessage>
                </FormItem>
              )}
            />

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => changeOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="submit"
                loading={mutation.isPending}
                disabled={
                  !row && mode === "expert" && selectedEventId.length === 0
                }
                data-testid={`${testId}-submit`}
              >
                {row
                  ? t("eventExperts.action.save")
                  : t("eventExperts.action.add")}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Choose the expert to link through the canonical closed, server-searchable
 * relationship Combobox.
 *
 * The search runs on the api (`GET /v1/admin/experts?q=`), not over a page held
 * in the browser: an expert roster grows without bound, and a dropdown listing
 * only the first page would silently make the rest of the roster unlinkable.
 * `includeRetired` stays false — 012-design §7: «selectors exclude retired
 * rows» — while the detail routes can still open a retired expert for restore.
 *
 * Search lives only inside the open panel; typing can never create a value.
 */
function ExpertPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const t = useTranslations();
  const picker = useRelationshipCombobox({
    resource: "experts",
    excludedIds: [],
    value,
    removedLabel: t("experts.removedName"),
    // EARS-32 — said before linking; such an expert stays selectable.
    describe: (expert) =>
      expert.status === "published"
        ? undefined
        : t("eventExperts.expertNotPublished"),
  });

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="text-sm text-foreground"
        htmlFor="event-expert-combobox"
      >
        {t("eventExperts.fields.expert")}
      </label>
      <Combobox
        id="event-expert-combobox"
        options={picker.options}
        value={value || null}
        onValueChange={(next) => {
          picker.select(next);
          onChange(next);
        }}
        onSearchChange={picker.search}
        onLoadMore={picker.loadMore}
        hasMore={picker.hasMore}
        loadingMore={picker.loadingMore}
        loadMoreError={picker.loadMoreError}
        loadMoreLabel={t("relationshipEndpointPicker.loadMore")}
        loadingMoreLabel={t("relationshipEndpointPicker.loadingMore")}
        loadMoreErrorLabel={t("relationshipEndpointPicker.retryLoadMore")}
        placeholder={t("common.notSet")}
        searchLabel={t("eventExperts.expertSearchLabel")}
        searchPlaceholder={t("eventExperts.expertSearchHint")}
        emptyLabel={
          picker.isLoading
            ? t("common.loading")
            : picker.isError
              ? t("eventExperts.errors.expertsLoadFailed")
              : t("eventExperts.expertsEmpty")
        }
        showSearch
        aria-label={t("eventExperts.fields.expert")}
      />
    </div>
  );
}
