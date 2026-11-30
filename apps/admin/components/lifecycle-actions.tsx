"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useCustomMutation } from "@refinedev/core";
import { useTranslations } from "next-intl";
import { Alert, Button } from "@ds/design-system";
import type { EventAdminDetail } from "@ds/schemas";
import {
  REFUSAL_DISMISS_MS,
  actionsFor,
  lifecycleBarContent,
  lifecycleCommandRequest,
  lifecycleErrorOutcome,
  lifecycleSignature,
  transitionConfirmation,
  type LifecycleAction,
} from "@/lib/lifecycle";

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
 * `detail.state` is passed alongside the transitions because the edge→command
 * table is keyed on the `(from, to)` PAIR, not on the target alone — the ORIGIN
 * state is what names the command (`lib/lifecycle`).
 */
export function LifecycleActions({
  detail,
  refetch,
  legacy,
}: {
  detail: EventAdminDetail;
  refetch: () => void;
  /** 049 EARS-8 — offer the legacy machine's commands (platform administrator only). */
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
          pending={mutation.isPending}
          onCancel={() => {
            if (inFlight.current) return;
            restoreFocusTo.current = confirming.command;
            setConfirming(null);
          }}
          onConfirm={() => {
            if (inFlight.current) return;
            inFlight.current = true;
            const action = confirming;
            setRefusal(null);
            // Captured BEFORE the command: the alert is about the screen the
            // operator clicked on, and the refetch that follows a refusal is
            // exactly what makes that screen obsolete.
            const raisedAgainst = signature;
            mutate(lifecycleCommandRequest(detail, action.command), {
              onSettled: () => {
                inFlight.current = false;
              },
              onSuccess: () => {
                setConfirming(null);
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
              disabled={mutation.isPending}
              data-testid={action.testId}
              onClick={() => setConfirming(action)}
            >
              {t(action.labelKey)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 007 EARS-16 — the inline confirmation of one transition, in place of the
 * action bar. The confirm button takes the focus on entry, so the operator's
 * next keystroke is a deliberate answer; Esc inside the group is a cancel.
 *
 * The confirm button stands where the pressed action button stood, so the
 * second click of a double-click on the action would land on it: a click whose
 * `detail` counts more than one is the tail of a multi-click and never
 * confirms (keyboard activation reports `detail` 0 and passes).
 */
function TransitionConfirm({
  origin,
  action,
  pending,
  onCancel,
  onConfirm,
}: {
  origin: EventAdminDetail["origin"];
  action: LifecycleAction;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations();
  const c = transitionConfirmation(origin, action);
  const confirmButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    confirmButton.current?.focus();
  }, []);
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
      <div className="flex flex-wrap gap-3">
        <Button
          ref={confirmButton}
          type="button"
          disabled={pending}
          data-testid="transition-confirm-submit"
          onClick={(event: MouseEvent<HTMLButtonElement>) => {
            if (event.detail > 1) return;
            onConfirm();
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
