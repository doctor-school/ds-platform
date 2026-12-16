"use client";

import type { ReactNode } from "react";
import { Button } from "@ds/design-system/button";
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@ds/design-system/sheet";

/**
 * The fields of a narrow screen (050 EARS-17): «Фильтры (N)» opens them as a
 * right-side sheet; the footer holds the reset and «Показать N», the live count
 * of the reading the facets already applied.
 */
export function FilterSheet({
  openLabel,
  title,
  description,
  reset,
  showLabel,
  testIdPrefix,
  children,
}: {
  openLabel: string;
  title: string;
  /** Read out with the title; never drawn. */
  description: string;
  /** The reset link. */
  reset: ReactNode;
  /** `null` while the count is unknown: the sheet then closes by its cross. */
  showLabel: string | null;
  testIdPrefix: string;
  children: ReactNode;
}) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" data-testid={`${testIdPrefix}-open`}>
          {openLabel}
        </Button>
      </SheetTrigger>
      <SheetContent side="right" data-testid={`${testIdPrefix}-sheet`}>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">{description}</SheetDescription>
        </SheetHeader>
        <SheetBody>{children}</SheetBody>
        <SheetFooter>
          <Button asChild variant="outline">
            {reset}
          </Button>
          {showLabel === null ? null : (
            <SheetClose asChild>
              <Button data-testid={`${testIdPrefix}-show`}>{showLabel}</Button>
            </SheetClose>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/** «Фильтры», or «Фильтры (2)» once something is applied. */
export function openFiltersLabel(applied: number): string {
  return applied > 0 ? `Фильтры (${applied})` : "Фильтры";
}
