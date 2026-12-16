"use client";

import { Fragment, useEffect, useId, useState, type ReactNode } from "react";
import { useCustom, useCustomMutation } from "@refinedev/core";
import { useTranslations } from "next-intl";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@ds/design-system";
import type { LifecycleImpact, TaxonomyLifecycleTransition } from "@ds/schemas";
import { lifecycleImpactRetry } from "@/lib/admin-query-retry";
import { lifecycleImpactKindKey } from "@/lib/lifecycle-impact";
import type { TaxonomyHttpError } from "@/providers/data-provider";

/**
 * The two 412 answers that mean «what the preview showed no longer holds»: the
 * spent envelope, and the row version some transitions check before it.
 */
const STALE_CODES = new Set(["LIFECYCLE_IMPACT_STALE", "PRECONDITION_FAILED"]);

/**
 * The statuses with which the preview refuses the RECORD: it is gone, or it is
 * already past this transition. No other attempt from this dialog can succeed.
 */
const RECORD_REFUSED = new Set([404, 409]);

function isRecordRefusal(error: unknown): boolean {
  const { statusCode } = (error ?? {}) as Partial<TaxonomyHttpError>;
  return statusCode !== undefined && RECORD_REFUSED.has(statusCode);
}

/**
 * The 012-design §3.1 lifecycle-impact confirmation — PREVIEW, then CONFIRM.
 *
 * The whole point of the gate is that the operator answers a question they have
 * actually been shown: opening the dialog reads the transition-specific preview,
 * renders EVERY affected row (`kind · title · slug · status`), and only then
 * offers the confirm button. The signed `impactToken` the preview returned rides
 * the confirmation, so what is applied is provably the state that was displayed.
 *
 * NO DELETE WORDING ANYWHERE (§3.1 + EARS-14). The transition is «снять связь» /
 * «восстановить связь»: the row is retained, addressable and restorable, and
 * saying «удалить» would describe an operation this platform does not have.
 *
 * A STALE PREVIEW RELOADS, IT NEVER AUTO-RETRIES. When the confirmation comes
 * back 412 `LIFECYCLE_IMPACT_STALE`, the world moved between the preview and the
 * confirm — the displayed list is no longer what would happen. Re-sending with a
 * fresh token would apply a change nobody was shown, so the dialog stays open,
 * re-reads the preview and then says so, for the operator to answer again.
 *
 * A REFUSED PREVIEW ENDS THE QUESTION. Another tab already made this transition
 * (or the record is gone), whether the opening read or the re-read found it out:
 * the dialog closes and the host shows that refusal. With every failure it hands
 * over the dialog also asks the host to re-read its record (`onReread`), so the
 * status and the offered action on the page are the server's.
 *
 * THE CONFIRM ASSERTS THE PREVIEW'S VERSION, never the host page's: the record
 * may be edited elsewhere while the page stays open, and the version the page
 * was rendered from would then refuse every later confirm (#1295).
 *
 * THE HEADING AND THE ACTIONS STAY IN VIEW (#4705). A project can list dozens of
 * links, so only the block between the header and the footer scrolls; a short
 * preview never reaches the height limit and renders at its natural size.
 */
export function LifecycleImpactDialog({
  transition,
  impactUrl,
  confirmUrl,
  triggerLabel,
  triggerVariant = "outline",
  triggerDisabled = false,
  triggerDescribedBy,
  testId,
  namespace,
  copyVariant,
  emptyCopyVariant,
  publicNotice,
  onConfirmed,
  onError,
  onReread,
}: {
  transition: TaxonomyLifecycleTransition;
  impactUrl: string;
  confirmUrl: string;
  triggerLabel: string;
  triggerVariant?: "default" | "outline" | "secondary";
  /**
   * A transition the caller already knows can only be refused (e.g. restoring
   * a link whose primary flag another row holds) is not offered: the trigger is
   * disabled and `triggerDescribedBy` points at the sentence that says why.
   */
  triggerDisabled?: boolean;
  triggerDescribedBy?: string | undefined;
  testId: string;
  /** The RU catalogue namespace the copy and the error keys are read from. */
  namespace: string;
  /**
   * The `confirm.<variant>Title|Body` pair to read instead of the transition's
   * own, when the same transition means something different from the current
   * state — retiring a draft withdraws nothing public, so its dialog must not
   * say the record disappears from public pages, nor that it was never on them:
   * a restored record is a draft too.
   */
  copyVariant?: string | undefined;
  /**
   * The `confirm.affectedNone<variant>` line to read when the preview lists no
   * row. The default line says nothing changes publicly; a record whose own body
   * says it leaves the public pages must not close on that sentence.
   */
  emptyCopyVariant?: string | undefined;
  /**
   * A consequence the affected rows cannot express, shown above them. It mounts
   * with the open dialog and again on a stale re-read, so it always reads its own
   * facts fresh. It keeps its place whatever the preview answers, so the actions
   * do not move; only a preview that failed to load drops it.
   */
  publicNotice?: ReactNode;
  onConfirmed: (toastKey: string) => void;
  onError: (error: unknown, fallbackKey: string) => void;
  /** Re-read the record on the page, after every `onError`. */
  onReread: () => void;
}) {
  const t = useTranslations();
  const affectedTitleId = useId();
  const [open, setOpen] = useState(false);
  const [stale, setStale] = useState(false);
  // Counts the stale re-reads, so `publicNotice` re-reads its own facts with them.
  const [rereads, setRereads] = useState(0);

  // The preview is read ON OPEN and not before: it is a point-in-time answer with
  // a 15-minute envelope, so fetching it while the dialog is closed would hand
  // the operator a token that is already older than the question they are asked.
  const { query } = useCustom<LifecycleImpact>({
    url: impactUrl,
    method: "get",
    queryOptions: { enabled: open, retry: lifecycleImpactRetry },
  });
  const { mutate, mutation } = useCustomMutation();

  // Read the PREVIEW off the query, not off `result`: Refine's `result.data`
  // falls back to a frozen `{}` when the query has no answer yet, so a
  // presence check against it is always true and `impact.affected` blows up on
  // the very first render (the dialog body is built eagerly, closed or not).
  // A failed re-read keeps the previous answer in `data`; that list is outdated.
  const impact = query.isError ? undefined : query.data?.data;
  const listsRows =
    !query.isFetching && impact !== undefined && impact.affected.length > 0;

  function handOver(error: unknown) {
    setOpen(false);
    onError(error, `${namespace}.errors.transitionFailed`);
    onReread();
  }

  const refusal =
    open && query.isError && !query.isFetching && isRecordRefusal(query.error)
      ? query.error
      : null;
  useEffect(() => {
    if (refusal) handOver(refusal);
    // Keyed on the refusal only: the host's callbacks are new on every render.
  }, [refusal]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setStale(false);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant={triggerVariant}
          size="sm"
          data-testid={testId}
          disabled={triggerDisabled}
          aria-describedby={triggerDescribedBy}
        >
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex flex-col" data-testid={`${testId}-dialog`}>
        <DialogHeader>
          <DialogTitle>
            {t(`${namespace}.confirm.${copyVariant ?? transition}Title`)}
          </DialogTitle>
          <DialogDescription>
            {t(`${namespace}.confirm.${copyVariant ?? transition}Body`)}
          </DialogDescription>
        </DialogHeader>

        <div
          // Keyboard users scroll the list by focusing it; the minimum keeps a
          // row in view on a very low window, where the whole dialog scrolls.
          className={
            listsRows
              ? "flex min-h-16 flex-col gap-4 overflow-y-auto focus-visible:shadow-focus focus-visible:outline-none"
              : "flex min-h-0 flex-col gap-4 overflow-y-auto"
          }
          data-testid={`${testId}-body`}
          {...(listsRows
            ? {
                tabIndex: 0,
                role: "region",
                "aria-labelledby": affectedTitleId,
              }
            : {})}
        >
          {stale ? (
            <Alert variant="danger" data-testid={`${testId}-stale`}>
              {t(`${namespace}.errors.impactStale`)}
            </Alert>
          ) : null}

          {publicNotice && (query.isFetching || impact) ? (
            <Fragment key={rereads}>{publicNotice}</Fragment>
          ) : null}

          {query.isFetching ? (
            <p
              className="text-sm text-muted-foreground"
              data-testid={`${testId}-loading`}
            >
              {t("common.loading")}
            </p>
          ) : !impact ? (
            <Alert variant="danger" data-testid={`${testId}-impact-error`}>
              {t(`${namespace}.errors.impactLoadFailed`)}
            </Alert>
          ) : (
            <div
              className="flex flex-col gap-3"
              data-testid={`${testId}-impact`}
            >
              {impact.affected.length === 0 ? (
                // A transition with no visible consequence is a real answer, not an
                // empty state to hide: the operator is told that nothing else on the
                // public surface changes, so they confirm knowing the blast radius.
                <p
                  className="text-sm text-muted-foreground"
                  data-testid={`${testId}-affected-empty`}
                >
                  {t(
                    `${namespace}.confirm.affectedNone${emptyCopyVariant ?? ""}`,
                  )}
                </p>
              ) : (
                <>
                  <p id={affectedTitleId} className="text-sm text-foreground">
                    {t(`${namespace}.confirm.affectedTitle`, {
                      count: impact.affected.length,
                    })}
                  </p>
                  <ul
                    className="flex flex-col gap-2"
                    data-testid={`${testId}-affected`}
                  >
                    {impact.affected.map((row) => (
                      <li
                        key={`${row.kind}:${row.id}`}
                        className="flex flex-wrap items-center gap-2 border-2 border-border p-2"
                        data-testid={`${testId}-affected-row`}
                      >
                        {/* The operator reads the section noun, never the wire kind. */}
                        <Badge variant="label">
                          {t(lifecycleImpactKindKey(row.kind))}
                        </Badge>
                        <span className="text-sm font-bold text-foreground">
                          {row.title}
                        </span>
                        {/* A join row has no address of its own, and its title
                          already names both endpoints — no address slot. */}
                        {row.slug ? (
                          <span className="text-sm text-muted-foreground">
                            {row.slug}
                          </span>
                        ) : null}
                        <Badge variant="label">
                          {t(`${namespace}.rowStatuses.${row.status}`)}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="flex-row justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={() => setOpen(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            data-testid={`${testId}-submit`}
            loading={mutation.isPending}
            // Nothing to confirm until the preview is in hand: without the token
            // the call could only ever come back 428, which is a button that lies.
            disabled={!impact || query.isFetching}
            onClick={() => {
              if (!impact) return;
              setStale(false);
              mutate(
                {
                  url: confirmUrl,
                  method: "post",
                  values: {},
                  meta: {
                    version: impact.version,
                    impactToken: impact.impactToken,
                  },
                },
                {
                  onSuccess: () => {
                    setOpen(false);
                    onConfirmed(`${namespace}.toast.${transition}d`);
                  },
                  onError: (error) => {
                    const { errorCode } = error as unknown as TaxonomyHttpError;
                    if (errorCode && STALE_CODES.has(errorCode)) {
                      // Stay open and re-read: the operator must answer the NEW
                      // question, and an auto-retry would apply an unseen change.
                      // «The list is updated» is said once it is.
                      setRereads((n) => n + 1);
                      void query.refetch().then((reread) => {
                        if (reread.isSuccess) setStale(true);
                      });
                      return;
                    }
                    handOver(error);
                  },
                },
              );
            }}
          >
            {t(`${namespace}.action.${transition}`)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
