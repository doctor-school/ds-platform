"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ListFailed } from "@ds/listing";

import { useBlockRetry } from "./block-retry";

/**
 * A section that could not be read (031 EARS-8): the plate of the list module
 * over the retry of the {@link BlockRetry} it sits in, so «Повторить» reads this
 * section alone. The press is announced, and a second failure is an alert again.
 */
export function BlockFailed({ title }: { title: string }) {
  const boundary = useBlockRetry();
  if (boundary === null) {
    throw new Error(`BlockFailed «${title}» must be inside a BlockRetry`);
  }
  return (
    <>
      <span role="status" className="sr-only">
        {boundary.pending ? "Загружаем ещё раз" : ""}
      </span>
      <ListFailed title={title} retry={boundary} />
    </>
  );
}

/**
 * The section a retry brought back. The pressed button is gone, so focus goes to
 * the section, which announces it by its heading.
 */
export function RecoveredBlock({
  labelledBy,
  children,
}: {
  labelledBy: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) {
      ref.current?.focus({ preventScroll: true });
    }
  }, []);
  return (
    <div
      ref={ref}
      role="group"
      tabIndex={-1}
      aria-labelledby={labelledBy}
      className="min-w-0 focus:outline-none"
    >
      {children}
    </div>
  );
}

/**
 * The place of a section a retry found empty (031 EARS-8, EARS-19): the
 * section is not drawn, as on a first read, but the pressed button is gone and
 * the visitor asked for it, so the outcome is said once and focus stays where
 * the section stood, in the reading order of the page. The text is written
 * after the region is mounted, so a screen reader hears the change.
 */
export function EmptiedBlock({ message }: { message: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) {
      ref.current?.focus({ preventScroll: true });
    }
    setSaid(message);
  }, [message]);
  return (
    <p ref={ref} role="status" tabIndex={-1} className="sr-only">
      {said}
    </p>
  );
}
