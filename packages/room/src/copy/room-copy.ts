/**
 * 006 EARS-10 — the room's copy contract (D19 / D22).
 *
 * The shared room unit renders no catalogue: it is `next-intl`-free by
 * construction (`../purity.test.ts`) because the doctor storefront has neither
 * `next-intl` nor a messages catalogue. Every user-facing string the room paints
 * is therefore INJECTED by its host, and this module is the whole surface of that
 * injection.
 *
 * Two shapes, one contract:
 *
 * - {@link RoomCopyStrings} — plain strings only. This is what a SERVER component
 *   may pass across the RSC boundary (D14), so a host's server page passes the
 *   package default `ROOM_COPY_RU` (`./room-copy-ru`), with only its `brandHome`
 *   label overridden, to its `"use client"` wrapper untouched.
 * - {@link RoomCopy} — `RoomCopyStrings` plus the ICU-parameterised values,
 *   which are FUNCTIONS because their arguments are live client state (a presence
 *   push, an unread tally, the elapsed live minutes, the start in the viewer's
 *   zone, the doctor's own name). They
 *   cannot be pre-rendered server-side, and a function cannot cross the RSC
 *   boundary — so the host's client wrapper adds them (`ROOM_FORMATTERS_RU`).
 *
 * Deliberately ABSENT (D22): `room.accessGuidance.*`. Those two keys are read by
 * the EVENT page (`?from=room`, EARS-10 guidance), never by the room composition;
 * pulling them in would force a host to author copy for a screen it does not
 * render.
 *
 * `errors.*` (D18) is not room copy at all: it is the shared display-name
 * validation wording, so the room's prompt takes those four strings explicitly
 * (`ROOM_COPY_RU.errors`) rather than treating them as room sentences.
 */

/** Display-name prompt copy (006 EARS-14) — the JIT «Имя и фамилия» step. */
export interface RoomDisplayNamePromptCopy {
  title: string;
  description: string;
  label: string;
  placeholder: string;
  submit: string;
  /** The SUBMIT-FAILURE string — not a validation message (those are `errors.*`). */
  error: string;
}

/**
 * D18 — the display-name VALIDATION strings. They key off the zod issue
 * code/shape of `SetDisplayNameRequestSchema`, mirroring the Academy's own
 * `translateIssue` mapping, so the prompt never falls back to a generic message
 * where a specific one exists.
 */
export interface RoomValidationCopy {
  /** Empty / whitespace-only name. */
  displayNameRequired: string;
  /** Over 100 characters. */
  displayNameTooLong: string;
  /** A missing required value with no more specific mapping. */
  required: string;
  /** The last-resort message for an unmapped issue. */
  fallback: string;
}

/** The poll in the room (052 EARS-5, 6, 8, 11). */
export interface RoomPollCopy {
  /** The tab label, and the name of the block. */
  tab: string;
  /** What the dot of an open poll says; follows the tab label after a comma. */
  tabOpen: string;
  /** The line above the tabs and the badge of an open poll. */
  live: string;
  closed: string;
  // The button of the line, by what the tab holds for this viewer.
  answer: string;
  showPoll: string;
  showResults: string;
  chooseOne: string;
  chooseMany: string;
  submit: string;
  sending: string;
  retry: string;
  /** Said before sending: the answer cannot be changed. */
  finalNote: string;
  unconfirmed: string;
  /** Another choice refused; the stored one counts. */
  refused: string;
  /** The vote came after the closing. */
  notCounted: string;
  /** Beside the end card (EARS-7): the vote came too late. */
  lateNotCounted: string;
  accepted: string;
  notVoted: string;
  /** A closed poll that nobody answered. */
  noAnswers: string;
  ownAnswer: string;
  /** Several answers only: percents are of voters and may add up to over 100. */
  percentNote: string;
  /** Opened again, the viewer's own vote not known yet. */
  checking: string;
  resultsLater: string;
  /** Spoken only, when a closed poll opens again. */
  reopened: string;
}

/**
 * The SERIALIZABLE half of the room copy contract — every string the room paints
 * that carries no runtime argument.
 */
export interface RoomCopyStrings {
  // Header bar (EARS-2 / EARS-11 / EARS-12 / EARS-15).
  liveBadge: string;
  brandHome: string;
  exit: string;
  /** Rendered by the HOST inside the injected `userCluster`, never by the package. */
  themeToggle: string;
  // Room body (EARS-2 / EARS-9 / EARS-11 / EARS-18).
  onAir: string;
  /** The mobile eyebrow before the scheduled start (EARS-10). */
  notStarted: string;
  chatTab: string;
  infoTab: string;
  chatHeading: string;
  chatCollapse: string;
  chatExpand: string;
  chatUnavailable: string;
  unavailableTitle: string;
  unavailableBody: string;
  playerTitle: string;
  playerRefresh: string;
  playerFailedTitle: string;
  playerFailedBody: string;
  playerEmbeddingDisabled: string;
  playerUnavailable: string;
  playerRetrying: string;
  playerSuspectedBody: string;
  playerRestart: string;
  programNow: string;
  /** The player region before the scheduled start, with no picture yet (EARS-23). */
  waitingBeforeTitle: string;
  /** The same after it, and when the signal was lost for long (EARS-23). */
  waitingSignalTitle: string;
  waitingSignalBody: string;
  // 006 EARS-7 — the ENDED phase an already-open room degrades into once a gated
  // request is refused with the event no longer `live`. `endedBadge` is reused by
  // both the header pill and the mobile slim-bar eyebrow (one wording, one key).
  endedTitle: string;
  endedBody: string;
  /**
   * The words of `endedBody` that link to the host's «Мои события» page — a part
   * of the sentence, not new text (#3468): the card renders `endedBody` whole and
   * turns this one occurrence into the link.
   */
  endedBodyLink: string;
  endedBadge: string;
  chatEnded: string;
  // Chat panel (EARS-3).
  moderatorPin: string;
  chatLoading: string;
  chatEmpty: string;
  /**
   * The ended room's empty-ledger line (#3468): a closed room with no messages
   * must not promise that the chat «откроется» — it never will.
   */
  chatEmptyEnded: string;
  chatParticipant: string;
  chatYou: string;
  chatNewMessages: string;
  chatSendError: string;
  chatReconnecting: string;
  chatDisconnected: string;
  composerPlaceholder: string;
  composerSend: string;
  // Nested groups.
  poll: RoomPollCopy;
  displayNamePrompt: RoomDisplayNamePromptCopy;
  errors: RoomValidationCopy;
}

/**
 * The FULL copy contract the room composition consumes — the strings plus the
 * ICU-parameterised values as callbacks (D22).
 */
export interface RoomCopy extends RoomCopyStrings {
  /** «N врачей в комнате» — Russian plural over the live presence aggregate. */
  presenceCount: (count: number) => string;
  /** «· N мин» — whole minutes since the scheduled start (EARS-10). */
  liveDuration: (minutes: number) => string;
  /** «Начало в 19:00 МСК» — the pill before the scheduled start (EARS-10). */
  startsAt: (time: string) => string;
  /** The same on a narrow header, where the full wording does not fit. */
  startsAtShort: (time: string) => string;
  /** The «О эфире» text before the scheduled start, in place of `programNow` (EARS-10). */
  programBefore: (time: string) => string;
  /** The text under `waitingBeforeTitle` (EARS-23). */
  waitingBeforeBody: (time: string) => string;
  /** «Ваш профиль: <name>» — the host renders it inside `userCluster`. */
  avatarLabel: (name: string) => string;
  /** «N новых сообщений» — the collapsed-chat unread tally. */
  chatUnread: (count: number) => string;
  /** «Проголосовали 143 человека». */
  pollVoters: (count: number) => string;
  /** «Осталось 2:41». */
  pollTimeLeft: (time: string) => string;
  /** Spoken only, when a poll opens. */
  pollOpened: (question: string) => string;
}

/**
 * Every key of {@link RoomCopyStrings}, dotted for the nested groups.
 *
 * A host's copy suite asserts EXHAUSTIVENESS against this list: a key added to
 * the contract but never mapped by a host is a silently-blank string in the room,
 * which no render test catches (`undefined` renders as nothing).
 */
export const ROOM_COPY_KEYS = [
  "liveBadge",
  "brandHome",
  "exit",
  "themeToggle",
  "onAir",
  "notStarted",
  "chatTab",
  "infoTab",
  "chatHeading",
  "chatCollapse",
  "chatExpand",
  "chatUnavailable",
  "unavailableTitle",
  "unavailableBody",
  "playerTitle",
  "playerRefresh",
  "playerFailedTitle",
  "playerFailedBody",
  "playerEmbeddingDisabled",
  "playerUnavailable",
  "playerRetrying",
  "playerSuspectedBody",
  "playerRestart",
  "programNow",
  "waitingBeforeTitle",
  "waitingSignalTitle",
  "waitingSignalBody",
  "endedTitle",
  "endedBody",
  "endedBodyLink",
  "endedBadge",
  "chatEnded",
  "moderatorPin",
  "chatLoading",
  "chatEmpty",
  "chatEmptyEnded",
  "chatParticipant",
  "chatYou",
  "chatNewMessages",
  "chatSendError",
  "chatReconnecting",
  "chatDisconnected",
  "composerPlaceholder",
  "composerSend",
  "poll.tab",
  "poll.tabOpen",
  "poll.live",
  "poll.closed",
  "poll.answer",
  "poll.showPoll",
  "poll.showResults",
  "poll.chooseOne",
  "poll.chooseMany",
  "poll.submit",
  "poll.sending",
  "poll.retry",
  "poll.finalNote",
  "poll.unconfirmed",
  "poll.refused",
  "poll.notCounted",
  "poll.lateNotCounted",
  "poll.accepted",
  "poll.notVoted",
  "poll.noAnswers",
  "poll.ownAnswer",
  "poll.percentNote",
  "poll.checking",
  "poll.resultsLater",
  "poll.reopened",
  "displayNamePrompt.title",
  "displayNamePrompt.description",
  "displayNamePrompt.label",
  "displayNamePrompt.placeholder",
  "displayNamePrompt.submit",
  "displayNamePrompt.error",
  "errors.displayNameRequired",
  "errors.displayNameTooLong",
  "errors.required",
  "errors.fallback",
] as const;

/** The ICU-parameterised members of {@link RoomCopy} (D22). */
export const ROOM_COPY_CALLBACK_KEYS = [
  "presenceCount",
  "liveDuration",
  "startsAt",
  "startsAtShort",
  "programBefore",
  "waitingBeforeBody",
  "avatarLabel",
  "chatUnread",
  "pollVoters",
  "pollTimeLeft",
  "pollOpened",
] as const;

/** Read a dotted {@link ROOM_COPY_KEYS} path out of a copy object. */
export function readRoomCopyKey(
  copy: RoomCopyStrings,
  key: (typeof ROOM_COPY_KEYS)[number],
): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, segment) =>
        (node as Record<string, unknown> | undefined)?.[segment],
      copy,
    );
}
