"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Link as DsLink } from "@ds/design-system";
import type { EventAdminCancellation } from "@ds/schemas";
import { cancellationReasonKey, stateLabelKey } from "@/lib/lifecycle";
import { formatMskDateTime } from "@/lib/msk";

/**
 * 007 EARS-18 — the cancellation of a cancelled event, read-only on its admin
 * page: the internal reason category, the public text shown to viewers, and the
 * replacement event once one is marked (EARS-23). Nothing here is editable —
 * `cancelled` is terminal, and a correction of the text is not a command of the
 * 2026-12-01 amendment. Stock DS link, RU copy from the catalog (EARS-10/11).
 */
export function EventCancellationPanel({
  cancellation,
}: {
  cancellation: EventAdminCancellation;
}) {
  const t = useTranslations();
  const { replacement } = cancellation;
  return (
    <dl
      className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-3"
      data-testid="event-cancellation"
    >
      <div className="flex flex-col gap-1">
        <dt className="text-muted-foreground">
          {t("events.cancellation.reasonLabel")}
        </dt>
        <dd className="font-bold" data-testid="event-cancellation-reason">
          {t(cancellationReasonKey(cancellation.reason))}
        </dd>
      </div>
      <div className="flex flex-col gap-1 sm:col-span-2">
        <dt className="text-muted-foreground">
          {t("events.cancellation.publicTextReadLabel")}
        </dt>
        <dd
          className="whitespace-pre-line break-words"
          data-testid="event-cancellation-text"
        >
          {cancellation.publicText ?? t("events.cancellation.publicTextNone")}
        </dd>
      </div>
      <div className="flex flex-col gap-1 sm:col-span-3">
        <dt className="text-muted-foreground">
          {t("events.cancellation.replacement")}
        </dt>
        <dd data-testid="event-cancellation-replacement">
          {replacement ? (
            <DsLink asChild variant="standalone" size="sm">
              <Link href={`/events/${replacement.id}`}>
                {replacement.title} · {formatMskDateTime(replacement.startsAt)}{" "}
                {t("events.mskSuffix")} · {t(stateLabelKey(replacement.state))}
              </Link>
            </DsLink>
          ) : (
            t("events.cancellation.replacementNone")
          )}
        </dd>
      </div>
    </dl>
  );
}
