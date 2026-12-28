"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, SaveRefusal } from "@ds/design-system";
import type { EventSaveRefusal } from "@/lib/event-save";

/**
 * The refusal of a save on the event card (007 EARS-25). An outdated form also
 * offers the current data: loading it is the operator's own step, because it
 * replaces what they typed. A failed load says so and keeps the input.
 */
export function EventSaveRefusalNote({
  refusal,
  onReload,
  testId,
  className,
}: {
  refusal: EventSaveRefusal;
  /** Load the current event into the form; `false` when the read failed. */
  onReload: () => Promise<boolean>;
  /** `<testId>-error` on the note, `<testId>-reload` on its button. */
  testId: string;
  className?: string;
}) {
  const t = useTranslations();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function reload() {
    setLoading(true);
    setFailed(false);
    const done = await onReload();
    setLoading(false);
    setFailed(!done);
  }

  return (
    <SaveRefusal
      attempt={refusal}
      className={className}
      data-testid={`${testId}-error`}
    >
      <div className="flex flex-col gap-2">
        <span>
          {t(refusal.messageKey, {
            state: refusal.stateKey ? t(refusal.stateKey) : "",
          })}
        </span>
        {failed ? <span>{t("events.errors.reloadFailed")}</span> : null}
        {refusal.outdated ? (
          <div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={loading}
              data-testid={`${testId}-reload`}
              onClick={() => void reload()}
            >
              {t("events.action.reload")}
            </Button>
          </div>
        ) : null}
      </div>
    </SaveRefusal>
  );
}
