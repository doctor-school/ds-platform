"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { Alert } from "@ds/design-system/alert";
import { Badge } from "@ds/design-system/badge";
import { Button } from "@ds/design-system/button";
import { Checkbox } from "@ds/design-system/checkbox";
import { Radio } from "@ds/design-system/radio";

import {
  formatPollTime,
  isRoomPollClosed,
  roomPollAnnouncement,
  roomPollLateAnnouncement,
  roomPollLateText,
  roomPollSecondsLeft,
  type RoomPollLateVote,
  type RoomPollResults,
  type RoomPollTexts,
  type RoomPollView,
} from "../model/room-poll";

/**
 * 052 EARS-5 / 6 / 8 / 11 — the poll block of the room, built from the approved
 * canvas `design-source/unit-room-poll.dc.html`.
 *
 * A pure view: the poll, the choice and the state of sending come in props. The
 * block is on screen only while its tab is open, so it keeps nothing and speaks
 * nothing — the announcements are {@link RoomPollAnnouncer}'s, which stays.
 */
export interface RoomPollProps {
  poll: RoomPollView;
  copy: RoomPollTexts;
  /** The server's clock minus the device's, ms. */
  serverOffsetMs: number;
  /** The whole new choice, in the order of the options. */
  onSelect: (selected: readonly string[]) => void;
  /** «Проголосовать» and «Повторить» alike: send the choice of the state. */
  onSubmit: () => void;
}

export function RoomPoll({
  poll,
  copy,
  serverOffsetMs,
  onSelect,
  onSubmit,
}: RoomPollProps) {
  const { state } = poll;
  const { poll: text } = copy;
  const questionId = useId();
  const closed = isRoomPollClosed(state);
  const results = "results" in state ? (state.results ?? null) : null;
  const { goOnRef, formRef } = useFocusAfterVote(
    poll.id,
    state.phase === "sending",
  );

  return (
    <section
      data-testid="room-poll"
      aria-label={text.tab}
      className="flex max-h-full min-h-0 flex-col overflow-hidden bg-card text-sm leading-normal text-card-foreground"
    >
      <div className="flex flex-none items-center justify-between gap-controls bg-tint px-gutter-sm py-controls text-tint-foreground">
        {closed ? (
          <Badge variant="label">{text.closed}</Badge>
        ) : (
          // `role`: the live badge is a status region by default, and the poll
          // has one region of its own (EARS-11).
          <Badge variant="live" role="none">
            {text.live}
          </Badge>
        )}
        {!closed && poll.closesAt !== null ? (
          <TimeLeft
            closesAt={poll.closesAt}
            serverOffsetMs={serverOffsetMs}
            format={copy.pollTimeLeft}
          />
        ) : null}
      </div>
      {/* The one part that scrolls; focusable, so that the arrow keys scroll long
          results that hold no control. The focus of a viewer who has voted comes
          here from the button. */}
      <div
        ref={goOnRef}
        role="group"
        aria-labelledby={questionId}
        tabIndex={0}
        className="relative flex min-h-0 flex-col gap-stack-sm overflow-y-auto px-gutter-sm pt-stack-sm pb-inset focus-visible:shadow-focus-inset focus-visible:outline-none"
      >
        <div className="flex flex-col gap-inline">
          <p
            id={questionId}
            className="text-base leading-snug font-extrabold wrap-anywhere"
          >
            {poll.question}
          </p>
          {"selected" in state ? (
            <p className="text-muted-foreground">
              {poll.multiple ? text.chooseMany : text.chooseOne}
            </p>
          ) : null}
        </div>
        {"selected" in state ? (
          <PollOptions
            poll={poll}
            selected={state.selected}
            locked={state.phase !== "open"}
            onSelect={onSelect}
            formRef={formRef}
          />
        ) : null}
        {results ? (
          <PollResults
            poll={poll}
            results={results}
            own={"own" in state ? state.own : []}
            ownLabel={text.ownAnswer}
          />
        ) : null}
        {state.phase === "checking" ? (
          <p className="text-muted-foreground">{text.checking}</p>
        ) : null}
      </div>
      <PollFooter
        poll={poll}
        results={results}
        copy={copy}
        onSubmit={onSubmit}
        formRef={formRef}
      />
    </section>
  );
}

type FormRef = (part: HTMLElement | null) => () => void;

/**
 * EARS-11 — the answer to a vote takes the options and the button off the page. A
 * viewer whose focus was on them goes on from `goOnRef`, in the same block.
 * Only the answer to the viewer's own vote does it, and only while the focus is
 * there: a poll that changes by itself never moves the focus.
 */
function useFocusAfterVote(
  id: string,
  isSending: boolean,
): {
  goOnRef: RefObject<HTMLDivElement | null>;
  /** For each part of the form. */
  formRef: FormRef;
} {
  const goOnRef = useRef<HTMLDivElement>(null);
  const focusLeft = useRef(false);
  // The clean-up of a ref runs before the element leaves the page: later the
  // browser has dropped the focus already.
  const formRef = useCallback<FormRef>(
    (part) => () => {
      if (part?.contains(document.activeElement)) focusLeft.current = true;
    },
    [],
  );
  const sending = isSending ? id : null;
  const wasSending = useRef<string | null>(null);
  useEffect(() => {
    if (focusLeft.current && wasSending.current === id)
      goOnRef.current?.focus();
    focusLeft.current = false;
    wasSending.current = sending;
  });
  return { goOnRef, formRef };
}

function PollOptions({
  poll,
  selected,
  locked,
  onSelect,
  formRef,
}: {
  poll: RoomPollView;
  selected: readonly string[];
  locked: boolean;
  onSelect: (selected: readonly string[]) => void;
  formRef: FormRef;
}) {
  const name = useId();
  const pick = (id: string) => {
    if (locked) return;
    if (!poll.multiple) return onSelect([id]);
    onSelect(
      poll.options
        .map((option) => option.id)
        .filter((other) => selected.includes(other) !== (other === id)),
    );
  };
  return (
    <div ref={formRef} className="flex flex-col gap-controls">
      {poll.options.map((option) => {
        const on = selected.includes(option.id);
        const Control = poll.multiple ? Checkbox : Radio;
        return (
          <div
            key={option.id}
            className={
              on
                ? "relative flex min-h-12 items-center border-2 border-primary-action bg-tint"
                : "relative flex min-h-12 items-center border-2 border-hairline bg-card"
            }
          >
            <Control
              className="w-full px-3 py-2"
              name={name}
              checked={on}
              // The chosen one is locked without `disabled`, which would grey it
              // out: the choice stays readable while it is sent or not confirmed.
              disabled={locked && !on}
              aria-disabled={locked || undefined}
              onChange={() => pick(option.id)}
            >
              <span
                className={
                  // A radio label is regular text already; a checkbox label is not.
                  poll.multiple
                    ? "text-sm leading-normal font-normal wrap-anywhere"
                    : "wrap-anywhere"
                }
              >
                {option.text}
              </span>
            </Control>
          </div>
        );
      })}
    </div>
  );
}

function PollResults({
  poll,
  results,
  own,
  ownLabel,
}: {
  poll: RoomPollView;
  results: RoomPollResults;
  own: readonly string[];
  ownLabel: string;
}) {
  return (
    <ul className="flex flex-col gap-inset">
      {poll.options.map((option) => {
        const percent = results.percents[option.id] ?? 0;
        const mine = own.includes(option.id);
        return (
          <li key={option.id} className="flex flex-col gap-inline">
            <span className="flex items-baseline gap-gutter-sm leading-snug">
              <span className="min-w-0 flex-1 wrap-anywhere">
                {option.text}
              </span>
              <span className="flex-none text-base leading-snug font-extrabold tabular-nums">
                {percent}%
              </span>
            </span>
            <span aria-hidden="true" className="block h-2 bg-muted">
              <span
                className={
                  mine
                    ? "block h-full bg-primary-action"
                    : "block h-full bg-elevation-soft"
                }
                style={{ width: `${percent}%` }}
              />
            </span>
            {mine ? (
              <span className="flex items-center gap-1.5 text-xs leading-normal font-bold text-primary-action">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  className="size-3"
                >
                  <path d="M1.5 6.5l3 3 6-7" />
                </svg>
                {ownLabel}
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** The part under the scroll: the outcome, the button, what to know about them. */
function PollFooter({
  poll,
  results,
  copy,
  onSubmit,
  formRef,
}: {
  poll: RoomPollView;
  results: RoomPollResults | null;
  copy: RoomPollTexts;
  onSubmit: () => void;
  formRef: FormRef;
}) {
  const { state } = poll;
  const { poll: text } = copy;
  const tooLate = state.phase === "closed" && state.vote === "refused";

  let lead: string | null = null;
  if (state.phase === "closed" && state.results === null) lead = text.noAnswers;
  else if (state.phase === "voted") lead = text.accepted;
  else if (state.phase === "closed" && state.vote === "counted")
    lead = text.accepted;
  else if (state.phase === "closed" && state.vote === "none")
    lead = text.notVoted;
  const voters = results?.voters ?? null;

  let note: string | null = null;
  if ("selected" in state) note = text.finalNote;
  else if (state.phase === "checking") note = text.resultsLater;
  else if (results && poll.multiple) note = text.percentNote;

  return (
    <div className="flex flex-none flex-col gap-controls border-t-2 border-hairline p-gutter-sm">
      {/* `role="none"`: a warning Alert is assertive by default, and the words are
          spoken by the one polite region (EARS-11). */}
      {state.phase === "unconfirmed" ? (
        <Alert variant="warn" role="none">
          {text.unconfirmed}
        </Alert>
      ) : null}
      {state.phase === "refused" ? (
        <Alert variant="info" role="none">
          {text.refused}
        </Alert>
      ) : null}
      {tooLate ? (
        <Alert variant="danger" role="none">
          {text.notCounted}
        </Alert>
      ) : null}
      {"selected" in state ? (
        <div ref={formRef}>
          <Button
            type="button"
            size="sm"
            disabled={state.phase === "sending" || state.selected.length === 0}
            // Pressed, it keeps the focus through the sending to «Повторить».
            focusableWhenDisabled={state.phase === "sending"}
            onClick={onSubmit}
          >
            {state.phase === "sending"
              ? text.sending
              : state.phase === "unconfirmed"
                ? text.retry
                : text.submit}
          </Button>
        </div>
      ) : null}
      {lead !== null || voters !== null ? (
        <div className="flex flex-col gap-1">
          {lead !== null ? <b className="font-extrabold">{lead}</b> : null}
          {voters !== null ? <span>{copy.pollVoters(voters)}</span> : null}
        </div>
      ) : null}
      {note !== null ? (
        <p className="text-xs leading-normal text-muted-foreground">{note}</p>
      ) : null}
    </div>
  );
}

const LATE_ALERT = {
  sending: "warn",
  unconfirmed: "warn",
  refused: "danger",
  otherChoice: "info",
} as const satisfies Record<
  Exclude<RoomPollLateVote["phase"], "accepted">,
  string
>;

/**
 * 052 EARS-7 — what became of a vote that was not confirmed when the broadcast
 * ended; it stands under the player beside the end card (canvas
 * `design-source/unit-room-frame.dc.html`). Seen only: {@link RoomPollAnnouncer}
 * speaks.
 */
export function RoomPollLateLine({
  vote,
  copy,
  onSubmit,
}: {
  vote: RoomPollLateVote;
  copy: RoomPollTexts;
  /** «Повторить». */
  onSubmit: () => void;
}) {
  const sending = vote.phase === "sending";
  const { goOnRef, formRef } = useFocusAfterVote("late", sending);
  return (
    <div
      ref={goOnRef}
      data-testid="room-poll-late"
      tabIndex={-1}
      className="flex flex-none flex-col gap-controls bg-card px-5 py-3 focus-visible:shadow-focus-inset focus-visible:outline-none"
    >
      {vote.phase === "accepted" ? (
        <b className="text-sm leading-normal font-extrabold text-foreground">
          {roomPollLateText(vote, copy)}
        </b>
      ) : (
        <Alert variant={LATE_ALERT[vote.phase]} role="none">
          {roomPollLateText(vote, copy)}
        </Alert>
      )}
      {sending || vote.phase === "unconfirmed" ? (
        <div ref={formRef}>
          <Button
            type="button"
            size="sm"
            disabled={sending}
            focusableWhenDisabled={sending}
            onClick={onSubmit}
          >
            {sending ? copy.poll.sending : copy.poll.retry}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const TICK_MS = 250;

function subscribeToTicks(onTick: () => void): () => void {
  const timer = setInterval(onTick, TICK_MS);
  return () => clearInterval(timer);
}

/** The countdown re-renders alone, once a second; nothing on the server's paint. */
function TimeLeft({
  closesAt,
  serverOffsetMs,
  format,
}: {
  closesAt: number;
  serverOffsetMs: number;
  format: (time: string) => string;
}) {
  const seconds = useSyncExternalStore(
    subscribeToTicks,
    useCallback(
      () => roomPollSecondsLeft(closesAt, serverOffsetMs, Date.now()),
      [closesAt, serverOffsetMs],
    ),
    () => null,
  );
  if (seconds === null) return null;
  return (
    <span className="font-bold whitespace-nowrap tabular-nums">
      {format(formatPollTime(seconds))}
    </span>
  );
}

/**
 * 052 EARS-11 — the one polite live region of the poll. Mounted for as long as the
 * room is, poll or no poll: a region that appears together with its words is not
 * read out, and the viewer may be on any tab.
 */
export function RoomPollAnnouncer({
  poll,
  lateVote,
  copy,
}: {
  poll: RoomPollView | null;
  lateVote: RoomPollLateVote | null;
  copy: RoomPollTexts;
}) {
  const [heard, setHeard] = useState({ poll, lateVote, words: "" });
  if (heard.poll !== poll || heard.lateVote !== lateVote) {
    setHeard({
      poll,
      lateVote,
      words:
        roomPollLateAnnouncement(heard.lateVote, lateVote, copy) ??
        (heard.poll === poll
          ? null
          : roomPollAnnouncement(heard.poll, poll, copy)) ??
        heard.words,
    });
  }
  return (
    <p role="status" aria-live="polite" className="sr-only">
      {heard.words}
    </p>
  );
}
