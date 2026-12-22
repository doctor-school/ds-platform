import {
  EVENT_CANCELLATION_REASONS,
  type CancelledFrom,
  type EventCancellationReason,
  type EventLifecycleState,
  type EventOrigin,
} from "@ds/schemas";
import type { TaxonomyHttpError } from "@/providers/data-provider";
import { taxonomyErrorKey } from "./taxonomy-errors";

/**
 * The admin lifecycle-action model (007 EARS-5/6/7, design §2, §8). The admin UI
 * offers ONLY the transitions valid from the current
 * state — and it derives that offer from the server's
 * `EventAdminDetail.validTransitions`, which the server computes from the SAME
 * closed map (`@ds/schemas` `LIFECYCLE_TRANSITIONS`) its guard enforces, so the
 * UI offer and the API refusal can never drift. This module maps each legal edge
 * to the named command endpoint + the message-catalog key for its button label;
 * it invents no transition the schema does not permit.
 */

/**
 * 007 EARS-17/18 — the `CancelEvent` request body as sent on the wire (the
 * schema's INPUT shape: `publicText` omitted when there is none; the server's
 * `CancelEventRequestSchema` trims and validates it).
 */
export interface CancelCommandBody {
  readonly reason: EventCancellationReason;
  readonly publicText?: string;
}

/** The named transition command a legal `(from, to)` edge fires (design §5, §7). */
export interface LifecycleAction {
  /** The origin `EventLifecycleState` this action is offered from. */
  readonly from: EventLifecycleState;
  /** The target `EventLifecycleState` this action moves the event to. */
  readonly to: EventLifecycleState;
  /**
   * The command path segment under `/v1/admin/events/:id/` (design §7, and 014
   * design §3.1 for the two `*-legacy` commands of the second machine).
   */
  readonly command:
    | "publish"
    | "open"
    | "close"
    | "hide"
    | "cancel"
    | "archive-legacy"
    | "hide-legacy";
  /** The message-catalog key (under `events.action.*`) for the button label. */
  readonly labelKey: string;
  /** A stable test id / data attribute so the e2e can address the button. */
  readonly testId: string;
  /**
   * The bar button's `@ds/design-system` variant: the forward step is the
   * primary `default`; cancel is a destructive branch, so it stands beside it as
   * the secondary `outline` (007-design §Admin UI).
   */
  readonly variant: "default" | "outline";
}

/**
 * The single table from a legal forward EDGE to its named command (007 design §2
 * + 014-design §3.1). Keyed on the `(from, to)` PAIR, not on the target alone.
 *
 * Only `live → ended` (`CloseRoom`) lands on `ended` today — 014 EARS-23 moved the
 * off-platform эфир onto its OWN machine (`hidden ⇄ in_archive`, origin `legacy`),
 * so the `published → ended` `MarkEventEnded` fork is gone from the 007 machine
 * entirely. The pair key stays: it is the honest key for an edge→command table
 * (the origin state is always known on the admin surface via
 * `EventAdminDetail.state`), and it keeps a second command landing on an already
 * occupied target from silently reintroducing the ambiguity.
 *
 * Since 014 EARS-25 (#1741) the table carries BOTH machines' edges: the two
 * `legacy` rows (`hidden → in_archive` = `ArchiveLegacyBroadcast`,
 * `in_archive → hidden` = `HideLegacyBroadcast`) sit beside the four `platform`
 * rows. They cannot leak into each other's bar, and that is a property of the
 * derivation rather than a branch anyone has to remember: `validTransitions` is
 * computed per-`origin` on the SERVER, so a platform event never lists
 * `hidden → in_archive` and a legacy one never lists `draft → published` —
 * {@link actionsFor} therefore names a legacy command only on a legacy event and
 * a platform command only on a platform one (EARS-27, the two vocabularies never
 * appear together on one screen). An `origin` test in the UI would be a SECOND
 * copy of that rule, free to drift from the server's; there is deliberately none.
 *
 * This is the ONLY place an edge is turned into a command — there is no second
 * table to drift.
 */
const ACTIONS: readonly LifecycleAction[] = [
  {
    from: "draft",
    to: "published",
    command: "publish",
    labelKey: "events.action.publish",
    testId: "action-publish",
    variant: "default",
  },
  {
    from: "published",
    to: "live",
    command: "open",
    labelKey: "events.action.open",
    testId: "action-open",
    variant: "default",
  },
  {
    from: "live",
    to: "ended",
    command: "close",
    labelKey: "events.action.close",
    testId: "action-close",
    variant: "default",
  },
  {
    from: "ended",
    to: "hidden",
    command: "hide",
    labelKey: "events.action.hide",
    testId: "action-hide",
    variant: "default",
  },
  // ── 007 EARS-17/18: the two cancel edges into the terminal `cancelled` ─────
  // Branches off the main line, never a step of it: {@link lifecycleSteps}
  // walks the main line without them and draws «Отменено» only for an event
  // that is cancelled. Listed after the forward rows; the bar's order is the
  // server's `validTransitions` order, which lists the forward edge first.
  {
    from: "draft",
    to: "cancelled",
    command: "cancel",
    labelKey: "events.action.cancel",
    testId: "action-cancel",
    variant: "outline",
  },
  {
    from: "published",
    to: "cancelled",
    command: "cancel",
    labelKey: "events.action.cancel",
    testId: "action-cancel",
    variant: "outline",
  },
  // ── 014 EARS-25: the legacy (off-platform) эфир machine ────────────────────
  {
    from: "hidden",
    to: "in_archive",
    command: "archive-legacy",
    labelKey: "events.action.archiveLegacy",
    testId: "action-archive-legacy",
    variant: "default",
  },
  {
    from: "in_archive",
    to: "hidden",
    command: "hide-legacy",
    labelKey: "events.action.hideLegacy",
    testId: "action-hide-legacy",
    variant: "default",
  },
];

/**
 * Derive the lifecycle actions the admin surface offers from the event's current
 * state plus the server-supplied `validTransitions` (never from a UI-local
 * guess). An empty list (a terminal `hidden` event) yields no actions — the UI
 * presents no transition the current state disallows (EARS-7). An edge absent
 * from {@link ACTIONS} names no command and is simply never offered.
 *
 * No control here needs a client-side precondition check: the server computes
 * `validTransitions` from the same closed map its guard enforces (and, since 014
 * EARS-23, for the event's own `origin`), so a control appears exactly when the
 * command would succeed — one authority, not a second copy of the rule in the
 * browser (014-design §3.1).
 */
export function actionsFor(
  state: EventLifecycleState,
  validTransitions: readonly EventLifecycleState[],
  /**
   * 049 EARS-8 — `legacy: false` withholds the platform-administrator-only
   * commands: the legacy machine's («Архивировать» / «Скрыть» of an архивный
   * эфир) and 007 EARS-18's `CancelEvent` — a broadcast director is not
   * admitted to them (049 EARS-7 «Director reach»), so its bar never offers them.
   */
  opts: { legacy?: boolean } = {},
): LifecycleAction[] {
  return validTransitions
    .map((to) => ACTIONS.find((a) => a.from === state && a.to === to))
    .filter((a): a is LifecycleAction => a !== undefined)
    .filter(
      (a) => opts.legacy !== false || !ADMIN_ONLY_COMMANDS.has(a.command),
    );
}

const LEGACY_COMMANDS: ReadonlySet<LifecycleAction["command"]> = new Set([
  "archive-legacy",
  "hide-legacy",
]);

/** The commands whose route admits `platform_admin` only (049 EARS-7). */
const ADMIN_ONLY_COMMANDS: ReadonlySet<LifecycleAction["command"]> = new Set([
  ...LEGACY_COMMANDS,
  "cancel",
]);

/**
 * Build the `useCustomMutation` request for one named lifecycle command
 * (007 EARS-7, 014 EARS-17).
 *
 * Since #1593 every named command is CONDITIONAL: the server refuses one that
 * carries no `If-Match` validator with `428 PRECONDITION_REQUIRED`, and the data
 * provider (`providers/data-provider.ts` → `custom`) derives that header from
 * `meta.version` alone. So the version the operator's screen was rendered from
 * is part of the request, not of the button — and it is passed EXPLICITLY from
 * the detail the caller holds rather than re-read at click time, because the
 * whole point of the precondition is that a command applies to the state the
 * operator actually saw. A concurrently changed event answers 412 and the bar
 * surfaces the refusal; it never silently overwrites the other operator.
 */
export function lifecycleCommandRequest(
  // The structural `{ id, version }` shape rather than `EventAdminDetail` is
  // DELIBERATE: it is what keeps this builder (and `lifecycleErrorOutcome`
  // below) in the pure node tier, testable without React. Do not tighten it back
  // to the full DTO.
  detail: { readonly id: string; readonly version: number },
  command: LifecycleAction["command"],
  /** 007 EARS-17/18 — the `CancelEvent` body; every other command has none. */
  body?: CancelCommandBody,
): {
  url: string;
  method: "post";
  values: CancelCommandBody | Record<string, never>;
  meta: { version: number };
} {
  return {
    url: `/v1/admin/events/${detail.id}/${command}`,
    method: "post",
    values: body ?? {},
    meta: { version: detail.version },
  };
}

/**
 * 007 EARS-18 — the cancel confirm is enabled only once a category of the
 * closed set is picked (the select starts on an empty placeholder).
 */
export function cancelConfirmReady(
  reason: string,
): reason is EventCancellationReason {
  return (EVENT_CANCELLATION_REASONS as readonly string[]).includes(reason);
}

/**
 * 007 EARS-17/18 — the `CancelEvent` body from the confirm's two fields: the
 * category, and the public text trimmed with a blank one omitted (the server
 * reads a blank text as none too; omitting it keeps the request honest).
 */
export function cancelRequestBody(
  reason: EventCancellationReason,
  publicText: string,
): CancelCommandBody {
  const text = publicText.trim();
  return text ? { reason, publicText: text } : { reason };
}

/** The message-catalog key of a cancellation reason category's RU label. */
export function cancellationReasonKey(reason: EventCancellationReason): string {
  return `events.cancellation.reason.${reason}`;
}

/** What the action bar does with one refused lifecycle command. */
export interface LifecycleErrorOutcome {
  /** The RU message-catalog key the alert renders. */
  readonly messageKey: string;
  /** Whether the screen must re-read the event before the operator retries. */
  readonly refetch: boolean;
}

/**
 * Explain and recover from a refused lifecycle command (#1593).
 *
 * A conditional command has two refusal families, and they need different
 * words: a precondition refusal (412 `PRECONDITION_FAILED`, 428
 * `PRECONDITION_REQUIRED`) says the operator's screen is behind the row and
 * gets the shipped `errors.stale` sentence, while a domain refusal (409
 * `INVALID_TRANSITION`) keeps its own cause. Both families
 * refetch: a domain refusal on a held page is very often ALSO a symptom of the
 * event having moved in another window (publish pressed on an event someone
 * else already published), so leaving the screen on its stale state after the
 * refusal strands the operator with wrong status and wrong actions — the owner
 * hit exactly that dead end at Stage-B (2026-09-01, #1593). Only a refusal the
 * server never classified (no mapped code — transport failure, unknown shape)
 * skips the refetch, because there is no evidence the row is readable at all.
 * `EVENT_NOT_FINISHED` (#1815 review NIT D) joins the refetching family for the
 * same reason as the domain refusal: it can only be answered to a command built
 * from a detail whose state has already moved on the row, so the screen the
 * operator is reading is exactly the thing that must be replaced.
 * Sentences resolve through the same `taxonomyErrorKey` mapper every other
 * admin surface keys off, not a second copy of the code table — with the ONE
 * documented exception below, `EVENT_NOT_FINISHED`, whose shared mapping is a
 * recordings-publishing sentence that says nothing true on this bar.
 */
export function lifecycleErrorOutcome(error: unknown): LifecycleErrorOutcome {
  const code = (error as TaxonomyHttpError | undefined)?.errorCode;

  return {
    messageKey:
      code === "EVENT_NOT_FINISHED"
        ? // Same sentence as the other stale-detail refusals, NOT the recordings
          // one. `EVENT_NOT_FINISHED` reaches the BAR only through a detail whose
          // row has already moved (the server filters the edge on the recording
          // precondition before it ever offers the command), so what the operator
          // needs to read is "your screen was behind, it has been re-read" — the
          // recordings panel's «Эфир ещё не завершён. Опубликовать запись…» is
          // about publishing a recording and names neither the cause nor the fix
          // here. Keyed locally rather than in `taxonomyErrorKey`, so the
          // recordings surface keeps its own sentence for the same code.
          "events.errors.stale"
        : code === "RESOURCE_BUSY"
          ? // Nothing changed and nothing is stale: the same click may be repeated.
            "events.errors.busy"
          : taxonomyErrorKey(error, "events.errors.transitionRefused"),
    refetch:
      code === "PRECONDITION_FAILED" ||
      code === "PRECONDITION_REQUIRED" ||
      code === "INVALID_TRANSITION" ||
      code === "EVENT_NOT_FINISHED",
  };
}

/**
 * How long a refusal alert stays on screen AFTER the re-read it triggered has
 * replaced the state it was describing (#1593, owner Stage-B 2026-09-01).
 *
 * Not zero: the sentence is the only explanation the operator gets for why their
 * click did nothing, and yanking it the instant the refetch resolves — often
 * within a few hundred ms — would make the refusal invisible. Not infinite
 * either, which is the bug: the alert used to be cleared ONLY by the next button
 * click, so it sat beside an already-corrected badge and an already-corrected
 * action bar, still claiming a refusal about a version nobody was looking at.
 * Six seconds is a full read of either RU sentence with room to spare.
 */
export const REFUSAL_DISMISS_MS = 6_000;

/**
 * A stable identity for the lifecycle facts a refusal alert is ABOUT — the state
 * on the badge, the actions on the bar, and the version the commands are built
 * from. The alert is raised against the signature the screen held at click time;
 * once the refetch lands on a different one, the alert has outlived its subject
 * and {@link REFUSAL_DISMISS_MS} later it goes.
 *
 * `version` is part of it deliberately: the 412 family changes NOTHING visible —
 * same state, same offered actions — and only spends the validator, so a
 * signature over the visible fields alone would leave the stale-read alert
 * permanent in exactly the case it was written for.
 */
export function lifecycleSignature(detail: {
  readonly state: EventLifecycleState;
  readonly validTransitions: readonly EventLifecycleState[];
  readonly version: number;
}): string {
  return `${detail.state}|${detail.validTransitions.join(",")}|${detail.version}`;
}

/** What the lifecycle bar puts on screen for one render. */
export interface LifecycleBarContent {
  /** The refusal sentence to show, or `null` when there is none. */
  readonly refusal: string | null;
  /** Whether the «no transitions offered» notice replaces the button row. */
  readonly emptyNotice: boolean;
}

/**
 * What the bar renders, as a rule rather than as a control-flow accident.
 *
 * The refusal is INDEPENDENT of whether any transition is still offered. That
 * independence is the whole point: the bar used to return the «no transitions»
 * notice early, before it ever reached the alert, so on the one screen where the
 * operator most needs the explanation — a refusal whose re-read then withdrew
 * every action, e.g. an event someone else hidden — the sentence disappeared in
 * the same frame it was raised, and the operator was left with a silent, empty
 * bar and no account of why their click did nothing.
 */
export function lifecycleBarContent(
  refusal: string | null,
  actions: readonly LifecycleAction[],
): LifecycleBarContent {
  return { refusal, emptyNotice: actions.length === 0 };
}

/** The message-catalog key (under `events.state.*`) for a lifecycle-state badge label. */
export function stateLabelKey(state: EventLifecycleState): string {
  return `events.state.${state}`;
}

// ── 007 EARS-15 / EARS-16 (#1749, #1750): the lifecycle graph and confirmation ──

/** One state of a machine as the shared `LifecycleStepper` block draws it. */
export interface LifecycleStepModel {
  readonly key: EventLifecycleState;
  /** The message-catalog key (under `events.state.*`) for the state name. */
  readonly labelKey: string;
}

/** An event machine projected onto the `LifecycleStepper` block. */
export interface LifecycleGraph {
  /** `linear` for the one-way platform machine, `pair` for the legacy pair. */
  readonly variant: "linear" | "pair";
  readonly steps: readonly LifecycleStepModel[];
}

/** The state each machine starts in — the only per-machine fact not in {@link ACTIONS}. */
const MACHINE_START: Record<EventOrigin, EventLifecycleState> = {
  platform: "draft",
  legacy: "hidden",
};

/** Whether the action is a cancel edge — a branch, never the main line (EARS-18). */
function isCancel(action: LifecycleAction): boolean {
  return action.command === "cancel";
}

function machineActions(origin: EventOrigin): LifecycleAction[] {
  return ACTIONS.filter(
    (a) => LEGACY_COMMANDS.has(a.command) === (origin === "legacy"),
  );
}

/** An edge is reversible when the same machine also names the opposite edge. */
function isReversible(origin: EventOrigin, action: LifecycleAction): boolean {
  return machineActions(origin).some(
    (a) => a.from === action.to && a.to === action.from,
  );
}

/**
 * 007 EARS-15 — the event's OWN machine, in order, for the lifecycle graph. The
 * order is WALKED from {@link ACTIONS} (start state, then each edge's target
 * until a state repeats), so the graph is a view of the one edge→command table,
 * never a second list that could drift from it: the platform machine reads
 * draft → published → live → ended → hidden, the legacy one hidden ⇄ in_archive.
 * A machine whose every edge has its opposite is drawn as a two-way `pair`.
 */
export function lifecycleSteps(
  origin: EventOrigin,
  /**
   * 007 EARS-18 — the state a cancelled event left (`EventAdminDetail
   * .cancellation.from`), or `null` / absent for an event that is not
   * cancelled. A cancelled event's graph is the main line up to that state,
   * then «Отменено» (the cancel edge the event took), and nothing after it.
   */
  cancelledFrom?: CancelledFrom | null,
): LifecycleGraph {
  const edges = machineActions(origin);
  const mainLine = edges.filter((a) => !isCancel(a));
  const order: EventLifecycleState[] = [MACHINE_START[origin]];
  for (;;) {
    const last = order[order.length - 1]!;
    if (cancelledFrom && last === cancelledFrom) {
      const cancel = edges.find((a) => isCancel(a) && a.from === last);
      if (cancel) order.push(cancel.to);
      break;
    }
    const next = mainLine.find((a) => a.from === last && !order.includes(a.to));
    if (!next) break;
    order.push(next.to);
  }
  const pair = edges.length > 0 && edges.every((a) => isReversible(origin, a));
  return {
    variant: pair ? "pair" : "linear",
    steps: order.map((key) => ({ key, labelKey: stateLabelKey(key) })),
  };
}

/**
 * 007 EARS-15 (#1750) — the message-catalog key of the one-sentence hint for a
 * state: who sees the event right now and where. Keyed by machine, because the
 * two `hidden`s mean different things to the reader.
 */
export function lifecycleHintKey(
  origin: EventOrigin,
  state: EventLifecycleState,
): string {
  return `events.lifecycle.hint.${origin}.${state}`;
}

/** The facts the inline transition confirmation shows (007 EARS-16). */
export interface TransitionConfirmation {
  /** The action label — the confirm button carries it. */
  readonly labelKey: string;
  readonly fromKey: string;
  readonly toKey: string;
  /** The TARGET state's hint, shown as «После этого: …». */
  readonly afterKey: string;
  /** A one-way edge adds «Вернуть предыдущий статус будет нельзя.». */
  readonly oneWay: boolean;
  /**
   * 007 EARS-18 — the cancel confirm also holds the required reason-category
   * select and the optional public-text field.
   */
  readonly cancellation: boolean;
}

/**
 * 007 EARS-16 — what the confirmation before `action` says. Reversibility is
 * read from the same table: the legacy pair names both directions, a platform
 * edge has no opposite (EARS-7 — no backward move).
 */
export function transitionConfirmation(
  origin: EventOrigin,
  action: LifecycleAction,
): TransitionConfirmation {
  return {
    labelKey: action.labelKey,
    fromKey: stateLabelKey(action.from),
    toKey: stateLabelKey(action.to),
    afterKey: lifecycleHintKey(origin, action.to),
    oneWay: !isReversible(origin, action),
    cancellation: isCancel(action),
  };
}
