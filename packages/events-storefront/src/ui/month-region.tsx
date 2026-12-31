"use client";

import type { ReactNode } from "react";
import { useListNavigation } from "@ds/listing";

/** The month view, marked busy while a changed list is read (050 EARS-16). */
export function MonthRegion({ children }: { children: ReactNode }) {
  const { pending } = useListNavigation();
  return (
    <section
      aria-busy={pending || undefined}
      className="flex flex-col gap-7"
      data-testid="events-month-view"
    >
      {children}
    </section>
  );
}
