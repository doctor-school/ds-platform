"use client";

import type { ReactNode } from "react";

import { Alert } from "@ds/design-system/alert";
import { Button } from "@ds/design-system/button";
import { Checkbox } from "@ds/design-system/checkbox";
import { Link } from "@ds/design-system/link";

import { applicationsCopy } from "../copy";

/**
 * The application queue's shared form blocks (033 «Подать заявку», 034
 * «Инвесторам»): one rendition of the field marks, the inline field error,
 * the consent row, the server-failure banner — each public page of the queue
 * composes them with its own field set and copy (capability row «Application
 * queue», ADR-0013 A1).
 */

/** 033 — the «обязательно» chip after a required field's label. */
export function RequiredTag({ children }: { children: ReactNode }) {
  return (
    <span className="ml-1.5 inline-block bg-tint px-1.75 py-0.5 text-2xs font-extrabold uppercase tracking-micro text-tint-foreground">
      {children}
    </span>
  );
}

/** 034 EARS-3 — the « · необязательно» tail of an optional field's label. */
export function OptionalTag({ children }: { children: ReactNode }) {
  return <span className="font-semibold text-faint"> · {children}</span>;
}

/** 033 EARS-5, 034 EARS-5 — what to fix, next to its field. */
export function FieldError({
  id,
  message,
}: {
  id: string;
  message?: string | undefined;
}) {
  if (!message) return null;
  return (
    <p
      id={id}
      className="mt-1.75 flex items-start gap-1.5 text-xs font-bold leading-label text-destructive-text"
    >
      <span aria-hidden="true">⚠</span>
      {message}
    </p>
  );
}

/**
 * 033 EARS-6, 034 EARS-4 — the consent checkbox (unticked until the visitor
 * ticks it), its purpose line with the policy link, and its error.
 */
export function ConsentRow({
  id,
  checked,
  error,
  label,
  hint,
  policyLabel,
  policyHref,
  onChange,
}: {
  id: string;
  checked: boolean;
  error?: string | undefined;
  label: string;
  hint: string;
  policyLabel: string;
  policyHref: string;
  onChange: (checked: boolean) => void;
}) {
  const errorId = `${id}-error`;
  return (
    <div className="border-t-2 border-hairline pt-4">
      <Checkbox
        id={id}
        checked={checked}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint${error ? ` ${errorId}` : ""}`}
        onChange={(e) => onChange(e.target.checked)}
        className="items-start"
      >
        {label}
      </Checkbox>
      <p
        id={`${id}-hint`}
        className="ml-8.5 mt-1 text-xs leading-normal text-faint"
      >
        {hint}{" "}
        <Link href={policyHref} variant="inline">
          {policyLabel}
        </Link>
      </p>
      <div className="ml-8.5">
        <FieldError id={errorId} message={error} />
      </div>
    </div>
  );
}

/**
 * 033 EARS-8, 034 EARS-7 — the server-failure state: «Не удалось отправить —
 * сервер недоступен. Введённое сохранено.» with «Попробовать ещё раз», which
 * retries the same form instance (its idempotency key).
 */
export function UnavailableBanner({
  testId,
  onRetry,
}: {
  testId: string;
  onRetry: () => void;
}) {
  const copy = applicationsCopy.unavailable;
  return (
    <Alert variant="danger" data-testid={testId}>
      <b>{copy.lead}</b> {copy.rest}{" "}
      <Button
        type="button"
        variant="link"
        className="p-0 text-caption"
        onClick={onRetry}
      >
        {copy.retry}
      </Button>
    </Alert>
  );
}
