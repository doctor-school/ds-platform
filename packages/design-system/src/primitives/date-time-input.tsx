"use client";

import * as React from "react";

import { cn } from "../lib/utils";
import {
  canBeDateTime,
  DATE_TIME_PLACEHOLDER,
  dateTimeDay,
  dateTimeText,
  dateTimeValue,
  editDateTimeText,
  withDateTimeDay,
} from "./date-time-mask";
import { Input, type InputProps } from "./input";

export { dateTimeProblem } from "./date-time-mask";

export interface DateTimeInputProps extends Omit<
  InputProps,
  "type" | "value" | "defaultValue" | "onChange" | "onBlur" | "variant"
> {
  /**
   * `YYYY-MM-DDTHH:mm`, or the text as typed while it is not whole: ask
   * `dateTimeProblem`, and refuse it at the field.
   */
  value: string;
  onChange: (value: string) => void;
  /** The focus left the field and its calendar button. */
  onBlur?: () => void;
  /** The accessible name of the calendar button (app-supplied, localized). */
  calendarLabel: string;
}

/**
 * A date and a time on a 24-hour clock, `23.04.2031 18:00` in every browser language
 * (#5207). A native `datetime-local` takes its order and its AM / PM from the browser
 * and no attribute changes that, so this is an `Input` with a mask of its own
 * (`date-time-mask.ts`), which takes no date and no time that do not exist. The
 * calendar is the browser's: the button calls `showPicker()` of a hidden
 * `type="date"`, which sets the day only — no date-picker runtime.
 */
const DateTimeInput = React.forwardRef<HTMLInputElement, DateTimeInputProps>(
  (
    {
      value,
      onChange,
      onBlur,
      calendarLabel,
      className,
      disabled,
      readOnly,
      placeholder = DATE_TIME_PLACEHOLDER,
      ...props
    },
    ref,
  ) => {
    const pickerRef = React.useRef<HTMLInputElement>(null);
    const rootRef = React.useRef<HTMLSpanElement>(null);
    const selection = React.useRef<[from: number, to: number] | undefined>(
      undefined,
    );
    const text = dateTimeText(value);
    const day = dateTimeDay(text);

    // The browser's own `beforeinput`: React's comes from other events.
    React.useEffect(() => {
      const root = rootRef.current;
      const remember = (event: Event) => {
        const { selectionStart, selectionEnd } =
          event.target as HTMLInputElement;
        selection.current = [selectionStart ?? 0, selectionEnd ?? 0];
      };
      root?.addEventListener("beforeinput", remember);
      return () => root?.removeEventListener("beforeinput", remember);
    }, []);

    return (
      <span
        ref={rootRef}
        className="relative block w-full"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) onBlur?.();
        }}
      >
        <Input
          autoComplete="off"
          inputMode="numeric"
          spellCheck={false}
          {...props}
          ref={ref}
          type="text"
          disabled={disabled}
          readOnly={readOnly}
          placeholder={placeholder}
          value={text}
          onChange={(event) => {
            const input = event.target;
            const { inputType } = event.nativeEvent as InputEvent;
            // A script that sets the text sends no `beforeinput` and no type.
            const selected = inputType ? selection.current : undefined;
            selection.current = undefined;
            const edit = editDateTimeText(
              text,
              input.value,
              input.selectionStart ?? input.value.length,
              { inputType, selectedFrom: selected?.[0] },
            );
            // Written here and not left to the render: React puts the caret of a
            // field it rewrites at the end.
            const shown = edit?.text ?? text;
            if (input.value !== shown) input.value = shown;
            const [from, to] = edit
              ? [edit.caret, edit.caret]
              : (selected ?? [shown.length, shown.length]);
            input.setSelectionRange(from, to);
            if (shown !== text) onChange(dateTimeValue(shown));
          }}
          className={cn("pr-12", className)}
        />
        {/* Not reachable by itself: it holds the day for the calendar and is where
            the browser puts it. */}
        <input
          ref={pickerRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          disabled={disabled}
          value={day}
          onChange={(event) => {
            if (event.target.value === "") return;
            const next = withDateTimeDay(text, event.target.value);
            if (canBeDateTime(next)) onChange(dateTimeValue(next));
          }}
          className="pointer-events-none absolute bottom-0 right-0 h-full w-11 opacity-0"
        />
        <button
          type="button"
          aria-label={calendarLabel}
          disabled={disabled || readOnly}
          onClick={() => pickerRef.current?.showPicker()}
          className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center bg-transparent text-muted-foreground transition-colors hover:text-primary-action active:text-foreground focus-visible:shadow-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:text-muted-foreground"
        >
          <svg
            aria-hidden="true"
            focusable="false"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="square"
            className="size-4"
          >
            <path d="M4 5h16v16H4zM4 10h16M8 2v5M16 2v5" />
          </svg>
        </button>
      </span>
    );
  },
);
DateTimeInput.displayName = "DateTimeInput";

export { DateTimeInput };
