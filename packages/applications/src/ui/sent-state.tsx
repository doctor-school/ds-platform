"use client";

import { type ReactNode, useEffect, useRef } from "react";

import { Button } from "@ds/design-system/button";

import { cn } from "@ds/design-system/lib/utils";

import { applicationsCopy } from "../copy";

/**
 * The sent state of an application-queue form, in place of the form: its
 * title, what happens next and «Отправить ещё одну заявку», which opens an
 * empty form with a new idempotency key. The heading takes focus, so the
 * replaced form does not leave keyboard focus on a removed control.
 *
 * - 033 EARS-9 (`variant="card"`, the default) — «Заявка отправлена» as the
 *   «Подать заявку» card with its check mark (`design-source/academy-apply`).
 * - 034 EARS-8 (`variant="panel"`) — «Запрос отправлен» as the success panel
 *   inside the «Следующий шаг» box (`design-source/academy-invest`
 *   `formSent`).
 */
export function SentState({
  onAnother,
  copy = applicationsCopy.sent,
  testId = "apply-sent",
  variant = "card",
  aside,
}: {
  onAnother: () => void;
  /** Drawn between the text and «ещё одну» (033 EARS-21 «Пока ждёте»). */
  aside?: ReactNode;
  copy?: { title: string; text: string; another: string };
  testId?: string;
  variant?: "card" | "panel";
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const panel = variant === "panel";
  return (
    <div
      data-testid={testId}
      className={
        panel
          ? "flex flex-col gap-2 border-2 border-success bg-success-tint px-7 py-6"
          : "border-2 border-border bg-card p-6 shadow-lg md:p-9"
      }
    >
      {panel ? null : (
        <span
          aria-hidden="true"
          className="mb-5 inline-flex size-13 items-center justify-center bg-success-tint text-xl font-extrabold text-success"
        >
          ✓
        </span>
      )}
      <h2
        ref={heading}
        tabIndex={-1}
        className={cn(
          "font-extrabold tracking-tight text-foreground focus-visible:outline-none",
          panel ? "text-lead leading-snug" : "text-title-lg leading-title",
        )}
      >
        {copy.title}
      </h2>
      <p
        className={cn(
          "leading-assurance text-muted-foreground",
          panel ? "text-chip" : "mt-3 text-sm",
        )}
      >
        {copy.text}
      </p>
      {aside}
      <Button
        type="button"
        variant="link"
        className={cn(
          // The canvas `scr = sent` link wraps on a phone: the primitive's
          // `whitespace-nowrap` cut it at the right edge at 390 px.
          "max-w-full justify-start whitespace-normal p-0 text-left text-caption underline decoration-2 underline-offset-4",
          panel
            ? "mt-1.5 self-start text-primary-action"
            : "mt-5 text-muted-foreground",
        )}
        onClick={onAnother}
      >
        {copy.another}
      </Button>
    </div>
  );
}
