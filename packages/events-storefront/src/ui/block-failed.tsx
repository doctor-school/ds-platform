"use client";

import { useEffect, useRef, type ReactNode } from "react";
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
