import type { ReactNode } from "react";
import { Skeleton } from "@ds/design-system/skeleton";

/**
 * 018 — the shared parts of the feed's card blocks («Школы и курсы», EARS-5;
 * «Уроки», EARS-6): the section with its eyebrow and heading, and the
 * card-shaped placeholder of a read in flight.
 */

/** A block's section, eyebrow and heading around its body. */
export function SpecialtyFeedBlockFrame({
  kind,
  screenLabel,
  kicker,
  heading,
  children,
}: {
  /** The block's envelope kind; it names the test id and the heading anchor. */
  kind: "schools" | "lessons";
  /** The canvas `data-screen-label`. */
  screenLabel: string;
  kicker: string;
  heading: string;
  children: ReactNode;
}) {
  const id = `specialty-feed-${kind}`;
  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="mt-12 px-4 layout:mt-20 layout:px-12"
      data-feed-kind={kind}
      data-screen-label={screenLabel}
      data-testid={id}
    >
      <div className="mx-auto w-full max-w-content">
        <div className="mb-5 layout:mb-8">
          <p className="mb-2.5 text-xs font-extrabold uppercase tracking-widest text-primary-action">
            {kicker}
          </p>
          <h2
            id={`${id}-heading`}
            className="text-2xl font-extrabold leading-none tracking-tight text-foreground layout:text-4xl"
          >
            {heading}
          </h2>
        </div>
        {children}
      </div>
    </section>
  );
}

/** The canvas `stEmptySpec` frame: the centred dashed frame and its statement. */
export function SpecialtyFeedBlockEmpty({
  testId,
  statement,
  children,
}: {
  testId: string;
  statement: string;
  /** The way on, under the statement. */
  children?: ReactNode;
}) {
  return (
    <div
      className="border-2 border-dashed border-faint p-7 text-center layout:p-12"
      data-testid={testId}
    >
      <p className="m-0 text-lg font-extrabold tracking-tight text-foreground layout:text-xl">
        {statement}
      </p>
      {children}
    </div>
  );
}

/** A block's placeholder while its read is in flight (canvas `stLoading`). */
export function SpecialtyFeedBlockSkeleton({
  testId,
  label,
  rows,
}: {
  testId: string;
  /** What a screen reader hears («Уроки загружаются»). */
  label: string;
  rows: number;
}) {
  return (
    <div
      aria-busy="true"
      className="flex flex-col gap-4.5 layout:gap-7"
      data-testid={testId}
    >
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, row) => (
        <div
          aria-hidden="true"
          className="flex gap-5 border-2 border-hairline bg-card px-7 py-6"
          key={row}
        >
          <SkeletonSlot className="h-19 w-30 flex-none" />
          <div className="flex flex-1 flex-col justify-center gap-3">
            <SkeletonSlot className="h-3 w-3/10" />
            <SkeletonSlot className="h-3.5 w-3/4" />
            <SkeletonSlot className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A skeleton bar of a given geometry: the box sizes it, the DS `Skeleton`
 * fills it (the primitive keeps its look; ADR-0013 §6, as `SkeletonSlot` of
 * `@ds/events-storefront`).
 */
function SkeletonSlot({ className }: { className: string }) {
  return (
    <div className={className}>
      <Skeleton className="h-full w-full" />
    </div>
  );
}
