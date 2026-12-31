"use client";

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { useCustomMutation } from "@refinedev/core";
import { useTranslations } from "next-intl";
import {
  Alert,
  Button,
  Label,
  NativeSelect,
  Textarea,
} from "@ds/design-system";
import {
  CANCELLATION_PUBLIC_TEXT_MAX,
  EVENT_CANCELLATION_REASONS,
  type EventAdminDetail,
} from "@ds/schemas";
import {
  REFUSAL_DISMISS_MS,
  actionsFor,
  cancelConfirmReady,
  cancelRequestBody,
  cancellationReasonKey,
  type CancelCommandBody,
  lifecycleBarContent,
  lifecycleCommandRequest,
  lifecycleErrorOutcome,
  lifecycleSignature,
  transitionConfirmation,
  type LifecycleAction,
} from "@/lib/lifecycle";
import { countUnpublishedEventExperts } from "@/providers/data-provider";

/**
 * The lifecycle-action bar (EARS-5/6/7, design §2/§8). The offered buttons are
 * derived ONLY from the server-supplied `detail.validTransitions` (via
 * {@link actionsFor}) — the admin UI offers ONLY the transitions valid from the
 * current state, and it never invents one. A terminal `hidden` event yields no
 * buttons. Each fires its named command (`POST /v1/admin/events/:id/{publish|open|
 * close|hide}`); the server is the authority (EARS-7) — an
 * out-of-order call it refuses (409) surfaces as `transitionRefused`, the state
 * untouched. Stock DS buttons (EARS-11), RU copy (EARS-10).
 *
 * Every command is CONDITIONAL on the version the operator's screen was rendered
 * from (#1593): {@link lifecycleCommandRequest} carries it as `meta.version`, the
 * data provider turns that into `If-Match`, and a command built from a stale read
 * is refused 412 instead of overwriting another operator's action. That refusal
 * is NOT an illegal transition and must not be worded as one — {@link
 * lifecycleErrorOutcome} routes it to the shared `events.errors.stale` sentence
 * and asks the screen to re-read the event, so the operator's retry is one more
 * click on a fresh validator rather than a manual browser reload (a resent spent
 * validator would answer 412 again, indefinitely).
 *
 * `refetch` is therefore fired on BOTH outcomes: an applied transition and a
 * stale-read refusal both leave the screen holding an out-of-date version.
 *
 * A refusal alert is scoped to the lifecycle facts it was raised against
 * ({@link lifecycleSignature}), not to the component's lifetime. When the re-read
 * it triggered lands on a different signature — the 409 case replaces badge and
 * actions, the 412 case spends and replaces the version — the explanation has
 * outlived its subject, so it self-dismisses {@link REFUSAL_DISMISS_MS} later:
 * long enough to read, short enough that it never sits beside already-corrected
 * state (the owner's Stage-B screenshot, 2026-09-01). The next command clears it
 * immediately, as before. No new visual element: the design system ships no
 * toast/notification primitive, so this is the SAME `Alert` on a timer.
 *
 * No button applies on the first click (007 EARS-16, #1749) and there is no
 * modal (the owner's call, 2026-11-30): the click switches the bar into an
 * inline confirm state for that action — the clicked button turns in place into
 * the confirm button (same label, same primary look), «Отмена» appears beside
 * it, the other transition buttons are hidden, and the text above them names
 * the move («Статус сменится: from → to.»), what the target state means
 * («После этого: …», the EARS-15 sentence) and, for a one-way platform edge,
 * that it cannot be undone. Cancel / Esc sends nothing and gives the focus back
 * to the action button; the confirm sends exactly one command and stays
 * disabled while it is in flight; the confirm state ends on either outcome, so a
 * refusal lands in the same `transition-error` alert as before. The facts come
 * from {@link transitionConfirmation} — the same edge table, nothing re-derived
 * here.
 *
 * «Отменить мероприятие» (007 EARS-18) is one more action of the same bar,
 * offered beside the forward action on a `draft` / `published` `platform`
 * event and entering the same inline confirm, which for it also holds the
 * required reason-category select and the optional public text (with its
 * character limit); the confirm stays disabled until a category is picked, and
 * the command carries the two fields as its body.
 *
 * Publishing (007 EARS-24) first counts the linked experts the site will not
 * show, with the pressed button loading and the rest of the bar disabled, and
 * then opens the same confirm with a warning that names the number. It informs
 * and never blocks: a failed count opens the confirm too, and says so. An
 * operator who moved on to another control during the read keeps the focus.
 *
 * `detail.state` is passed alongside the transitions because the edge→command
 * table is keyed on the `(from, to)` PAIR, not on the target alone — the ORIGIN
 * state is what names the command (`lib/lifecycle`).
 */
export function LifecycleActions({
  detail,
  refetch,
  onApplied,
  legacy,
}: {
  detail: EventAdminDetail;
  refetch: () => void;
  /** An applied command: the version it was sent with and the event it answered. */
  onApplied: (sent: number, answer: EventAdminDetail) => void;
  /**
   * The platform-administrator gate: offer the commands only a platform
   * administrator may send — the legacy machine's (049 EARS-8) and `cancel`
   * (`CancelEvent`, 049 EARS-7).
   */
  legacy: boolean;
}) {
  const t = useTranslations();
  const { mutate, mutation } = useCustomMutation();
  // The refusal carries the signature it was raised AGAINST, so the dismissal
  // rule is a comparison rather than a guess about which refetch was "the" one.
  const [refusal, setRefusal] = useState<{
    message: string;
    signature: string;
  } | null>(null);
  // The action awaiting the operator's answer in the inline confirm state.
  // `inFlight` is the synchronous double-submit guard: `mutation.isPending` is
  // read from the last render, so a second confirm click landing before React
  // re-renders would still see `false` and send a second command.
  const inFlight = useRef(false);
  const [confirming, setConfirming] = useState<LifecycleAction | null>(null);
  // 007 EARS-24 — the read before the publish confirm. The ref drops a second
  // press that lands before the loading button is rendered disabled.
  const checkInFlight = useRef(false);
  const [checkingExperts, setCheckingExperts] = useState(false);
  const [expertsCheck, setExpertsCheck] = useState<ExpertsCheck>(0);
  const [confirmTakesFocus, setConfirmTakesFocus] = useState(true);
  // Cancelling hands the focus back to the button the operator pressed; that
  // button exists again only after the bar re-renders, hence the ref + effect.
  const actionButtons = useRef(new Map<string, HTMLButtonElement>());
  const restoreFocusTo = useRef<string | null>(null);
  const actions = actionsFor(detail.state, detail.validTransitions, {
    legacy,
  });
  const signature = lifecycleSignature(detail);

  useEffect(() => {
    if (!refusal || refusal.signature === signature) return;
    const timer = setTimeout(() => setRefusal(null), REFUSAL_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [refusal, signature]);

  useEffect(() => {
    if (confirming || !restoreFocusTo.current) return;
    actionButtons.current.get(restoreFocusTo.current)?.focus();
    restoreFocusTo.current = null;
  }, [confirming]);

  async function press(action: LifecycleAction) {
    if (checkInFlight.current) return;
    if (action.command !== "publish") {
      setConfirmTakesFocus(true);
      setConfirming(action);
      return;
    }
    checkInFlight.current = true;
    setCheckingExperts(true);
    const result: ExpertsCheck = await countUnpublishedEventExperts(
      detail.id,
    ).catch(() => "failed" as const);
    checkInFlight.current = false;
    setCheckingExperts(false);
    setExpertsCheck(result);
    // Disabling the pressed button may drop its focus to the body; any other
    // holder is a control the operator went to while the read was running.
    const focused = document.activeElement;
    setConfirmTakesFocus(
      !focused ||
        focused === document.body ||
        focused === actionButtons.current.get(action.command),
    );
    setConfirming(action);
  }

  // One rule for what the bar shows ({@link lifecycleBarContent}), not an early
  // return: a refusal whose re-read withdrew every action must still be readable,
  // and a control-flow shortcut past the alert is exactly how it stopped being.
  const bar = lifecycleBarContent(refusal?.message ?? null, actions);

  return (
    <div className="flex flex-col gap-3">
      {bar.refusal ? (
        <Alert variant="danger" data-testid="transition-error">
          {bar.refusal}
        </Alert>
      ) : null}
      {bar.emptyNotice ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="no-transitions"
        >
          {t("events.action.none")}
        </p>
      ) : confirming ? (
        <TransitionConfirm
          origin={detail.origin}
          action={confirming}
          expertsCheck={confirming.command === "publish" ? expertsCheck : 0}
          takeFocus={confirmTakesFocus}
          pending={mutation.isPending}
          onCancel={() => {
            if (inFlight.current) return;
            restoreFocusTo.current = confirming.command;
            setConfirming(null);
          }}
          onConfirm={(body) => {
            if (inFlight.current) return;
            inFlight.current = true;
            const action = confirming;
            setRefusal(null);
            // Captured BEFORE the command: the alert is about the screen the
            // operator clicked on, and the refetch that follows a refusal is
            // exactly what makes that screen obsolete.
            const raisedAgainst = signature;
            const request = lifecycleCommandRequest(
              detail,
              action.command,
              body,
            );
            mutate(request, {
              onSettled: () => {
                inFlight.current = false;
              },
              onSuccess: ({ data }) => {
                setConfirming(null);
                onApplied(
                  request.meta.version,
                  data as unknown as EventAdminDetail,
                );
                refetch();
              },
              onError: (failure) => {
                const outcome = lifecycleErrorOutcome(failure);
                setConfirming(null);
                setRefusal({
                  message: t(outcome.messageKey),
                  signature: raisedAgainst,
                });
                if (outcome.refetch) refetch();
              },
            });
          }}
        />
      ) : (
        <div className="flex flex-wrap gap-3" data-testid="lifecycle-actions">
          {actions.map((action) => (
            <Button
              key={action.command}
              ref={(node) => {
                if (node) actionButtons.current.set(action.command, node);
                else actionButtons.current.delete(action.command);
              }}
              type="button"
              variant={action.variant}
              loading={checkingExperts && action.command === "publish"}
              disabled={mutation.isPending || checkingExperts}
              data-testid={action.testId}
              onClick={() => void press(action)}
            >
              {t(action.labelKey)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

/** How many linked experts the site will not show, or that the count failed. */
type ExpertsCheck = number | "failed";

/**
 * 007 EARS-16 — the inline confirmation of one transition, in place of the
 * action bar. The confirm button takes the focus on entry, so the operator's
 * next keystroke is a deliberate answer — except on the cancel confirm (EARS-18),
 * where the confirm is disabled until a category is picked and the focus goes to
 * the category select instead. Esc inside the group is a cancel.
 *
 * The confirm button stands where the pressed action button stood, so the
 * second click of a double-click on the action would land on it: a click whose
 * `detail` counts more than one is the tail of a multi-click and never
 * confirms (keyboard activation reports `detail` 0 and passes). A key still held
 * down from the action button repeats on the focused confirm, so a repeat is
 * dropped as well.
 */
function TransitionConfirm({
  origin,
  action,
  expertsCheck,
  takeFocus,
  pending,
  onCancel,
  onConfirm,
}: {
  origin: EventAdminDetail["origin"];
  action: LifecycleAction;
  /** 007 EARS-24 — `0` shows nothing. */
  expertsCheck: ExpertsCheck;
  /** `false` when the operator moved on while the experts were read. */
  takeFocus: boolean;
  pending: boolean;
  onCancel: () => void;
  /** The `CancelEvent` body for the cancel action (EARS-18); none otherwise. */
  onConfirm: (body?: CancelCommandBody) => void;
}) {
  const t = useTranslations();
  const c = transitionConfirmation(origin, action);
  const confirmButton = useRef<HTMLButtonElement>(null);
  // 007 EARS-18 — the cancel confirm's two fields. The select starts on the
  // empty placeholder: no category is pre-picked on the operator's behalf.
  const [reason, setReason] = useState("");
  const [publicText, setPublicText] = useState("");
  const fieldId = useId();
  const ready = !c.cancellation || cancelConfirmReady(reason);
  const reasonSelect = useRef<HTMLSelectElement>(null);
  // The confirm takes the focus on entry (EARS-16) — except on the cancel
  // confirm, whose confirm is disabled (and so unfocusable) until a category is
  // picked: there the focus goes to the category select, the operator's first
  // required answer (EARS-18).
  useEffect(() => {
    if (!takeFocus) return;
    (c.cancellation ? reasonSelect.current : confirmButton.current)?.focus();
  }, [c.cancellation, takeFocus]);
  return (
    <div
      role="group"
      aria-label={t(c.labelKey)}
      className="flex flex-col gap-3"
      data-testid="transition-confirm"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        onCancel();
      }}
    >
      <div className="flex flex-col gap-1 text-sm">
        <p className="font-bold" data-testid="transition-confirm-change">
          {t("events.lifecycle.confirm.change", {
            from: t(c.fromKey),
            to: t(c.toKey),
          })}
        </p>
        <p className="text-muted-foreground">
          {t("events.lifecycle.confirm.after")}{" "}
          <span data-testid="transition-confirm-after">{t(c.afterKey)}</span>
        </p>
        {c.oneWay ? (
          <p className="font-bold" data-testid="transition-confirm-one-way">
            {t("events.lifecycle.confirm.oneWay")}
          </p>
        ) : null}
      </div>
      {/* 007 EARS-24 — the focused confirm is described by the warning, so
          assistive technology reads it there and the alert is not a live region
          as well. With the focus left elsewhere the alert announces itself. */}
      {expertsCheck !== 0 ? (
        <Alert
          variant="warn"
          role={takeFocus ? "note" : undefined}
          id={`${fieldId}-experts`}
          data-testid="transition-confirm-experts"
        >
          {expertsCheck === "failed"
            ? t("events.lifecycle.confirm.expertsCheckFailed")
            : t("events.lifecycle.confirm.expertsNotVisible", {
                count: expertsCheck,
              })}
        </Alert>
      ) : null}
      {c.cancellation ? (
        <div className="flex flex-col gap-4" data-testid="cancel-fields">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${fieldId}-reason`}>
              {t("events.cancellation.reasonLabel")}
            </Label>
            <NativeSelect
              ref={reasonSelect}
              id={`${fieldId}-reason`}
              required
              aria-describedby={`${fieldId}-reason-hint`}
              disabled={pending}
              value={reason}
              data-testid="cancel-reason"
              onChange={(event) => setReason(event.target.value)}
            >
              <option value="">
                {t("events.cancellation.reasonPlaceholder")}
              </option>
              {EVENT_CANCELLATION_REASONS.map((value) => (
                <option key={value} value={value}>
                  {t(cancellationReasonKey(value))}
                </option>
              ))}
            </NativeSelect>
            <p
              id={`${fieldId}-reason-hint`}
              className="text-xs text-muted-foreground"
            >
              {t("events.cancellation.reasonHint")}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${fieldId}-text`}>
              {t("events.cancellation.publicTextLabel")}
            </Label>
            <Textarea
              id={`${fieldId}-text`}
              rows={3}
              maxLength={CANCELLATION_PUBLIC_TEXT_MAX}
              aria-describedby={`${fieldId}-text-count`}
              disabled={pending}
              value={publicText}
              data-testid="cancel-public-text"
              onChange={(event) => setPublicText(event.target.value)}
            />
            <p
              id={`${fieldId}-text-count`}
              className="text-xs text-muted-foreground"
              data-testid="cancel-public-text-count"
            >
              {t("events.cancellation.publicTextCount", {
                count: publicText.length,
                max: CANCELLATION_PUBLIC_TEXT_MAX,
              })}
            </p>
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button
          ref={confirmButton}
          type="button"
          disabled={pending || !ready}
          aria-describedby={
            expertsCheck !== 0 ? `${fieldId}-experts` : undefined
          }
          data-testid="transition-confirm-submit"
          onKeyDown={(event) => {
            if (event.repeat) event.preventDefault();
          }}
          onClick={(event: MouseEvent<HTMLButtonElement>) => {
            if (event.detail > 1) return;
            if (!c.cancellation) return onConfirm();
            if (!cancelConfirmReady(reason)) return;
            onConfirm(cancelRequestBody(reason, publicText));
          }}
        >
          {t(c.labelKey)}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          data-testid="transition-confirm-cancel"
          onClick={onCancel}
        >
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}
