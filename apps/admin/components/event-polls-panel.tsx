"use client";

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { useCustomMutation } from "@refinedev/core";
import { useTranslations } from "next-intl";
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
  Badge,
  Button,
  Input,
  Label,
  Radio,
  SaveRefusal,
} from "@ds/design-system";
import { FormError } from "@ds/design-system/form";
import {
  EVENT_POLL_DURATION_DEFAULT_MINUTES,
  EVENT_POLL_DURATION_MAX_MINUTES,
  EVENT_POLL_DURATION_MIN_MINUTES,
  type CreateEventPollRequest,
  type EventLifecycleState,
  type EventPollAdmin,
  type OpenEventPollRequest,
} from "@ds/schemas";
import { EventPollForm } from "@/components/event-poll-form";
import {
  POLL_DURATION_CHOICES,
  pollDurationMinutes,
  pollRefusal,
  secondsLeft,
  timeLeftText,
  type PollDurationChoice,
  type PollRefusal,
} from "@/lib/event-polls";
import { formatMskDateTime } from "@/lib/msk";
import type { EventPollsRead } from "@/lib/use-event-polls";
import { eventPollsUrl } from "@/providers/data-provider";

interface PollCommand {
  url: string;
  method: "post" | "patch" | "delete";
  values: CreateEventPollRequest | OpenEventPollRequest | Record<string, never>;
}

/** The states of the event in which polls are prepared (052 EARS-1). */
const PREPARABLE: readonly EventLifecycleState[] = [
  "draft",
  "published",
  "live",
];

/**
 * One command at a time, the refusal of the last one, and the polls read again
 * after it: the control stays busy until the screen shows what the server holds.
 */
function usePollCommand(
  refresh: () => Promise<void>,
  onEventChanged: () => void,
) {
  const { mutateAsync } = useCustomMutation();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<PollRefusal | null>(null);

  async function run(
    command: PollCommand,
    after: { done: () => void; gone?: () => void },
  ) {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      await mutateAsync(command);
      await refresh();
      after.done();
    } catch (error) {
      const next = pollRefusal(error);
      if (
        next.reason === "event-not-live" ||
        next.reason === "event-not-editable"
      )
        onEventChanged();
      if (next.reason === "gone" && after.gone) after.gone();
      else setRefusal(next);
      // With the switch off the answer would take the tab, and the reason, away.
      if (next.reason !== "polls-disabled") await refresh();
    } finally {
      setBusy(false);
    }
  }

  return { busy, refusal, clear: () => setRefusal(null), run };
}

/** The refusal of a command, next to the control that sent it. */
function Refusal({ refusal }: { refusal: PollRefusal | null }) {
  const t = useTranslations("eventPolls.refusals");
  if (!refusal) return null;
  return (
    <SaveRefusal
      attempt={refusal}
      data-testid="event-poll-refusal"
      data-reason={refusal.reason}
    >
      <span className="wrap-anywhere">
        {refusal.reason === "another-poll-open"
          ? t(refusal.reason, { question: refusal.question })
          : t(refusal.reason === "gone" ? "goneEvent" : refusal.reason)}
      </span>
    </SaveRefusal>
  );
}

/**
 * «Опросы» of the event card (052 EARS-1 to EARS-4, EARS-12): the polls in the
 * order of creation, a form for a draft, opening and closing, the results.
 *
 * A read every 3 seconds redraws only the numbers: what is being typed, the
 * chosen duration and an open confirmation live in the component of their own
 * poll, which keeps its place in the list by the poll's id.
 */
export function EventPollsPanel({
  eventId,
  eventState,
  read,
  onEventChanged,
}: {
  eventId: string;
  eventState: EventLifecycleState;
  read: EventPollsRead;
  /** The server saw the event in another state than this page shows. */
  onEventChanged: () => void;
}) {
  const t = useTranslations("eventPolls");
  const { polls, refresh } = read;
  const panel = useRef<HTMLDivElement>(null);
  const create = usePollCommand(refresh, onEventChanged);
  const [creating, setCreating] = useState(false);
  const [status, setStatus] = useState("");
  const [gone, setGone] = useState<{ question: string } | null>(null);
  const preparable = PREPARABLE.includes(eventState);

  // The tab may be opened long after the card was.
  useEffect(() => {
    void refresh();
  }, []);

  function closeForm() {
    setCreating(false);
    create.clear();
    panel.current?.focus();
  }

  return (
    <div
      ref={panel}
      tabIndex={-1}
      role="group"
      aria-label={t("title")}
      className="flex flex-col gap-6 focus-visible:outline-none"
      data-testid="event-polls-panel"
    >
      {preparable || polls.length > 0 ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="event-polls-description"
        >
          {t(preparable ? "description" : "descriptionPast")}
        </p>
      ) : null}
      <p className="sr-only" role="status" data-testid="event-polls-status">
        {status}
      </p>

      {read.stale ? (
        <Alert variant="danger" data-testid="event-polls-stale">
          {t("stale")}
        </Alert>
      ) : null}
      {gone ? (
        <SaveRefusal attempt={gone} data-testid="event-polls-gone">
          <span className="wrap-anywhere">
            {t("refusals.gone", { question: gone.question })}
          </span>
        </SaveRefusal>
      ) : null}

      {polls.length > 0 ? (
        <ol className="flex flex-col gap-4" data-testid="event-polls-list">
          {polls.map((poll) => (
            <PollCard
              key={poll.id}
              eventId={eventId}
              eventState={eventState}
              poll={poll}
              read={read}
              onEventChanged={onEventChanged}
              onDone={(message) => {
                setGone(null);
                setStatus(message);
              }}
              onDeleted={() => {
                setGone(null);
                setStatus(t("done.deleted"));
                panel.current?.focus();
              }}
              onGone={() => setGone({ question: poll.question })}
            />
          ))}
        </ol>
      ) : creating ? null : (
        <p
          className="border-2 border-dashed border-border p-4 text-sm text-muted-foreground"
          data-testid="event-polls-empty"
        >
          {t(preparable ? "empty" : "emptyPast")}
        </p>
      )}

      {creating ? (
        <div className="flex flex-col gap-4 border-2 border-border p-4">
          <Refusal refusal={create.refusal} />
          <EventPollForm
            busy={create.busy}
            onCancel={closeForm}
            onSubmit={(values) =>
              void create.run(
                {
                  url: eventPollsUrl.collection(eventId),
                  method: "post",
                  values,
                },
                {
                  done: () => {
                    closeForm();
                    setGone(null);
                    setStatus(t("done.saved"));
                  },
                },
              )
            }
          />
        </div>
      ) : preparable ? (
        <div>
          <Button
            type="button"
            size="sm"
            data-testid="event-poll-add"
            onClick={() => setCreating(true)}
          >
            {t("add")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The second press of a double click must not answer the control that replaced the first. */
function onSinglePress(action: () => void) {
  return (event: MouseEvent) => {
    if (event.detail <= 1) action();
  };
}

/** The draft was opened by somebody else while it was being changed here. */
const OPENED_MEANWHILE: PollRefusal = { reason: "poll-not-draft" };

function PollCard({
  eventId,
  eventState,
  poll,
  read,
  onEventChanged,
  onDone,
  onDeleted,
  onGone,
}: {
  eventId: string;
  eventState: EventLifecycleState;
  poll: EventPollAdmin;
  read: EventPollsRead;
  onEventChanged: () => void;
  onDone: (message: string) => void;
  onDeleted: () => void;
  onGone: () => void;
}) {
  const t = useTranslations("eventPolls");
  const { busy, refusal, clear, run } = usePollCommand(
    read.refresh,
    onEventChanged,
  );
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // The pressed control goes away with the state it belonged to.
  const headingNext = useRef(false);
  useEffect(() => {
    if (!headingNext.current || !heading.current) return;
    headingNext.current = false;
    heading.current.focus();
  });

  const draft = poll.state === "draft";
  const live = eventState === "live";

  // «Close that one first» is out of date as soon as that one has closed.
  const someOpen = read.polls.some(({ state }) => state === "open");
  useEffect(() => {
    if (!someOpen && refusal?.reason === "another-poll-open") clear();
    // Only the closing asks for this.
  }, [someOpen]);

  function finish(message: string) {
    setEditing(false);
    headingNext.current = true;
    onDone(message);
  }

  function send(
    action: "open" | "close",
    values: OpenEventPollRequest | Record<string, never>,
  ) {
    setEditing(false);
    void run(
      { url: eventPollsUrl[action](eventId, poll.id), method: "post", values },
      {
        done: () =>
          finish(t(action === "open" ? "done.opened" : "done.closed")),
        gone: onGone,
      },
    );
  }

  return (
    <li
      className="flex flex-col gap-4 border-2 border-border p-4"
      data-testid="event-poll"
      data-poll-id={poll.id}
      data-state={poll.state}
    >
      <Refusal
        refusal={refusal ?? (editing && !draft ? OPENED_MEANWHILE : null)}
      />
      {editing && draft ? (
        <EventPollForm
          poll={poll}
          busy={busy}
          onCancel={() => {
            clear();
            setEditing(false);
            headingNext.current = true;
          }}
          onSubmit={(values) =>
            void run(
              {
                url: eventPollsUrl.one(eventId, poll.id),
                method: "patch",
                values,
              },
              { done: () => finish(t("done.saved")), gone: onGone },
            )
          }
        />
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              <PollBadge state={poll.state} />
              <span>{t(`kinds.${poll.kind}`)}</span>
              <PollTime poll={poll} serverNow={read.serverNow} />
            </div>
            <h3
              ref={heading}
              tabIndex={-1}
              className="text-base font-extrabold text-foreground wrap-anywhere focus-visible:shadow-focus focus-visible:outline-none"
              data-testid="event-poll-question"
            >
              {poll.question}
            </h3>
          </div>

          <PollOptions poll={poll} />

          {poll.state === "open" ? (
            <div>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={onSinglePress(() => send("close", {}))}
                data-testid="event-poll-close"
              >
                {t("actions.close")}
              </Button>
            </div>
          ) : live ? (
            <OpenControls
              reopen={!draft}
              busy={busy}
              onOpen={(durationMinutes) => send("open", { durationMinutes })}
            />
          ) : draft ? (
            <p
              className="text-sm text-muted-foreground"
              data-testid="event-poll-not-live"
            >
              {t(
                PREPARABLE.includes(eventState)
                  ? "notLive.before"
                  : eventState === "cancelled"
                    ? "notLive.cancelled"
                    : "notLive.after",
              )}
            </p>
          ) : null}

          {draft && PREPARABLE.includes(eventState) ? (
            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  clear();
                  setEditing(true);
                }}
                data-testid="event-poll-edit"
              >
                {t("actions.edit")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirming(true)}
                data-testid="event-poll-delete"
              >
                {t("actions.delete")}
              </Button>
            </div>
          ) : null}
        </>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent data-testid="event-poll-delete-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("confirmDelete.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="wrap-anywhere">
                {t("confirmDelete.body", { question: poll.question })}
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("confirmDelete.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="event-poll-delete-submit"
              onClick={() =>
                void run(
                  {
                    url: eventPollsUrl.one(eventId, poll.id),
                    method: "delete",
                    values: {},
                  },
                  { done: onDeleted, gone: onGone },
                )
              }
            >
              {t("confirmDelete.submit")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

function PollBadge({ state }: { state: EventPollAdmin["state"] }) {
  const t = useTranslations("eventPolls.states");
  return (
    <Badge
      variant={state === "open" ? "live" : "label"}
      data-testid="event-poll-state"
    >
      {t(state)}
    </Badge>
  );
}

/** When an open poll closes, or who or what closed it and when. */
function PollTime({
  poll,
  serverNow,
}: {
  poll: EventPollAdmin;
  serverNow: () => number;
}) {
  const t = useTranslations();
  if (poll.state === "closed" && poll.closedBy && poll.closedAt)
    return (
      <span data-testid="event-poll-closed-by">
        {t(`eventPolls.closed.${poll.closedBy}`, {
          at: formatMskDateTime(poll.closedAt),
          zone: t("events.mskSuffix"),
        })}
      </span>
    );
  if (poll.state !== "open") return null;
  return (
    <span className="font-bold text-foreground" data-testid="event-poll-time">
      {poll.closesAt ? (
        <TimeLeft closesAt={poll.closesAt} serverNow={serverNow} />
      ) : (
        t("eventPolls.noLimit")
      )}
    </span>
  );
}

function TimeLeft({
  closesAt,
  serverNow,
}: {
  closesAt: string;
  serverNow: () => number;
}) {
  const t = useTranslations("eventPolls");
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(timer);
  }, []);
  const seconds = secondsLeft(closesAt, serverNow());
  return seconds > 0
    ? t("timeLeft", { time: timeLeftText(seconds) })
    : t("timeUp");
}

/** The options in their order; from the first vote on, with the numbers. */
function PollOptions({ poll }: { poll: EventPollAdmin }) {
  const t = useTranslations("eventPolls.results");
  const voters = poll.voters ?? 0;
  return (
    <div className="flex flex-col gap-3" data-testid="event-poll-results">
      <ol className="flex flex-col divide-y divide-hairline border-y border-hairline">
        {poll.options.map((option) => (
          <li
            key={option.id}
            className="flex flex-col gap-x-6 gap-y-1 py-2 text-sm text-foreground sm:flex-row sm:justify-between"
            data-testid="event-poll-result"
          >
            <span className="min-w-0 wrap-anywhere">{option.label}</span>
            {voters > 0 ? (
              // Fixed widths: every row is a flex box of its own, and the
              // columns must meet across the rows.
              <span className="flex shrink-0 gap-2 tabular-nums">
                <span className="font-bold sm:w-12 sm:text-right">
                  {t("percent", { percent: option.percent ?? 0 })}
                </span>
                <span className="text-muted-foreground sm:w-28">
                  {t.rich("votes", {
                    count: option.votes ?? 0,
                    number: (chunks) => (
                      <span className="sm:inline-block sm:w-10 sm:text-right">
                        {chunks}
                      </span>
                    ),
                  })}
                </span>
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      {poll.state === "draft" ? null : (
        <p className="text-sm font-bold text-foreground">
          <span data-testid="event-poll-voters">
            {voters > 0
              ? t("voters", { count: voters })
              : t(poll.state === "open" ? "noneYet" : "none")}
          </span>
        </p>
      )}
      {voters > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t(`percentNote.${poll.kind}`)}
        </p>
      ) : null}
    </div>
  );
}

/** 052 EARS-2 — for how long, and «Открыть» or «Открыть снова». */
function OpenControls({
  reopen,
  busy,
  onOpen,
}: {
  reopen: boolean;
  busy: boolean;
  onOpen: (durationMinutes: number | null) => void;
}) {
  const t = useTranslations("eventPolls");
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [choice, setChoice] = useState<PollDurationChoice>("default");
  const [entered, setEntered] = useState("");
  const [refused, setRefused] = useState(false);
  const minutes = pollDurationMinutes(choice, entered);
  const error = refused && minutes === undefined;

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col">
        <legend className="mb-2.5 text-xs font-bold text-foreground">
          {t("duration.legend")}
        </legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2.5">
          {POLL_DURATION_CHOICES.map((value) => (
            <Radio
              key={value}
              name={`${id}-duration`}
              value={value}
              checked={choice === value}
              onChange={() => {
                setChoice(value);
                setRefused(false);
              }}
              data-testid={`event-poll-duration-${value}`}
            >
              {t(`duration.${value}`, {
                count: EVENT_POLL_DURATION_DEFAULT_MINUTES,
              })}
            </Radio>
          ))}
        </div>
        {choice === "custom" ? (
          <div className="mt-3 flex flex-col gap-1.5">
            <Label htmlFor={`${id}-minutes`}>{t("duration.customLabel")}</Label>
            <div className="flex items-center gap-2 text-sm text-foreground">
              <div className="w-24">
                <Input
                  ref={field}
                  id={`${id}-minutes`}
                  inputMode="numeric"
                  autoComplete="off"
                  value={entered}
                  onChange={(event) => setEntered(event.target.value)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${id}-minutes-error` : undefined}
                  data-testid="event-poll-duration-minutes"
                />
              </div>
              {minutes ? (
                <span aria-hidden="true">
                  {t("duration.minutes", { count: minutes })}
                </span>
              ) : null}
            </div>
            {error ? (
              <FormError
                id={`${id}-minutes-error`}
                data-testid="event-poll-duration-error"
              >
                {t("duration.error", {
                  min: EVENT_POLL_DURATION_MIN_MINUTES,
                  max: EVENT_POLL_DURATION_MAX_MINUTES,
                })}
              </FormError>
            ) : null}
          </div>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={onSinglePress(() => {
            if (minutes === undefined) {
              setRefused(true);
              field.current?.focus();
            } else onOpen(minutes);
          })}
          data-testid="event-poll-open"
        >
          {t(reopen ? "actions.reopen" : "actions.open")}
        </Button>
        {reopen ? (
          <p className="text-sm text-muted-foreground">
            {t("actions.reopenHint")}
          </p>
        ) : null}
      </div>
    </div>
  );
}
