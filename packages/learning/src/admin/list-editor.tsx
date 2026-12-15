"use client";

import type { ReactNode } from "react";
import { Button, Input, Label, Textarea } from "@ds/design-system";

import { ADMIN_COPY as C } from "./admin-copy";
import { CONTENT_COPY as CC } from "./content-copy";
import { FieldError } from "./question-editor";

// 024 EARS-28 — what the ordered lists of the card and case forms share.

let lastKey = 0;
/** A stable React key of an item not saved yet. */
export const newKey = (): string => `new-${(lastKey += 1)}`;

export function moved<T>(
  list: readonly T[],
  index: number,
  delta: number,
): T[] {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(index + delta, 0, item!);
  return next;
}

export function patched<T>(
  list: readonly T[],
  index: number,
  patch: Partial<T>,
): T[] {
  return list.map((item, i) => (i === index ? { ...item, ...patch } : item));
}

export function without<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, i) => i !== index);
}

export function ItemButtons({
  index,
  count,
  labels,
  onMove,
  onRemove,
}: {
  index: number;
  count: number;
  labels: { up: string; down: string; remove: string };
  onMove: (delta: number) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={labels.up}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        {C.up}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={labels.down}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      >
        {C.down}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="destructive"
        aria-label={labels.remove}
        disabled={count === 1}
        onClick={onRemove}
      >
        {C.remove}
      </Button>
    </div>
  );
}

/** A labelled required text with the refusal of the last write on it. */
export function TextField({
  id,
  label,
  value,
  max,
  multiline = false,
  error,
  beside,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  max: number;
  multiline?: boolean;
  error: string | undefined;
  /** A one-line field's own button, level with the field whatever its error says. */
  beside?: ReactNode;
  onChange: (value: string) => void;
}) {
  const errorId = `${id}-error`;
  const shared = {
    id,
    value,
    required: true,
    maxLength: max,
    ...(error
      ? { "aria-invalid": true as const, "aria-describedby": errorId }
      : {}),
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {multiline ? (
        <Textarea
          {...shared}
          showCounter
          formatCounter={CC.charactersLeft}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        // The error is under the field on a phone too, before the button below it.
        <div className="flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap">
          <div className="w-full min-w-0 sm:w-auto sm:flex-1">
            <Input {...shared} onChange={(e) => onChange(e.target.value)} />
          </div>
          {error ? (
            <div className="w-full sm:order-last">
              <FieldError id={errorId} text={error} />
            </div>
          ) : null}
          {beside}
        </div>
      )}
      {multiline ? <FieldError id={errorId} text={error} /> : null}
    </div>
  );
}

/** The add button of a bounded list, with the bound it stands at. */
export function AddItem({
  label,
  ariaLabel,
  disabled,
  bound,
  onAdd,
}: {
  label: string;
  ariaLabel?: string;
  disabled: boolean;
  bound: string | null;
  onAdd: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        type="button"
        variant="outline"
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={onAdd}
      >
        {label}
      </Button>
      {bound ? (
        <p className="m-0 text-sm text-muted-foreground">{bound}</p>
      ) : null}
    </div>
  );
}
