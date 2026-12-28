"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, Button, SaveRefusal } from "@ds/design-system";
import type { EventSave } from "@/lib/use-event-card";

/**
 * The refusal of a save on the event card (007 EARS-25). An outdated form also
 * offers the current data: loading it is the operator's own step, because it
 * replaces what they typed. A failed load says so and keeps the input.
 *
 * A state that closed under an unsent edit is said by a plain note: it answers no
 * press, so it takes neither the focus nor the scroll.
 */
export function EventSaveRefusalNote({
  save,
  testId,
  className,
}: {
  save: EventSave;
  /** `<testId>-error` or `-closed` on the note, `<testId>-reload` on its button. */
  testId: string;
  className?: string;
}) {
  const t = useTranslations();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function reload() {
    setLoading(true);
    setFailed(false);
    const done = await save.reload();
    setLoading(false);
    setFailed(!done);
  }

  const said = save.refusal ?? save.closed;
  if (!said) return null;
  const content = (
    <div className="flex flex-col gap-2">
      <span>
        {t(said.messageKey, {
          state: said.stateKey ? t(said.stateKey) : "",
        })}
      </span>
      {failed ? <span>{t("events.errors.reloadFailed")}</span> : null}
      {said.outdated ? (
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
  );
  return save.refusal ? (
    <SaveRefusal
      attempt={save.refusal}
      className={className}
      data-testid={`${testId}-error`}
    >
      {content}
    </SaveRefusal>
  ) : (
    <Alert
      variant="warn"
      className={className}
      data-testid={`${testId}-closed`}
    >
      {content}
    </Alert>
  );
}
