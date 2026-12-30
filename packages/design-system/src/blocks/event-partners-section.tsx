import * as React from "react";

import { cn } from "../lib/utils";
import { EventSectionHeading } from "./event-page-shell";
import { FallbackImage, ImageFallback } from "./image-fallback";

/**
 * `<EventPartnersSection>` — the «Партнёры» block of the event page (020
 * EARS-17), from `design-source/event-page.dc.html`, section «Партнёры».
 *
 * No `"use client"`: server-safe, like the other sections of the page; only the
 * swap of a logo that does not load runs in the browser (`ImageFallback`).
 */
export interface EventPartner {
  name: string;
  /** The address of the logo; `null` — the tile shows the name. */
  logoUrl: string | null;
  /** Where the tile leads; `null` — the tile is not a link. */
  href: string | null;
}

export interface EventPartnersSectionProps {
  heading: string;
  /** The partner-material mark under the heading. */
  mark: string;
  partners: readonly EventPartner[];
  className?: string;
}

/** Longer than this, a name takes two columns (canvas `long`). */
const LONG_NAME = 60;

const TILE =
  "flex min-h-24 min-w-0 flex-1 flex-col border-2 border-hairline bg-card text-foreground";

const LINKED =
  "no-underline hover:border-primary-action hover:text-primary-action focus-visible:shadow-focus focus-visible:outline-none";

function Tile({
  href,
  wide = false,
  children,
}: Pick<EventPartner, "href"> & { wide?: boolean; children: React.ReactNode }) {
  return (
    <li className={cn("flex min-w-0", wide && "col-span-2")}>
      {href ? (
        <a href={href} className={cn(TILE, LINKED)}>
          {children}
        </a>
      ) : (
        <div className={TILE}>{children}</div>
      )}
    </li>
  );
}

function PartnerTile({ name, logoUrl, href }: EventPartner) {
  const long = name.length > LONG_NAME;
  const named = (
    <Tile href={href} wide={long}>
      <span
        className={cn(
          // The size first: `cn` drops a `leading-*` that a `text-*` follows.
          long ? "text-sm" : "text-base",
          "flex flex-1 items-center justify-center p-4 text-center leading-snug font-extrabold wrap-anywhere",
        )}
      >
        {name}
      </span>
    </Tile>
  );
  if (!logoUrl) return named;
  return (
    <ImageFallback src={logoUrl} fallback={named}>
      <Tile href={href}>
        {/* The dark text is the `alt` while the picture loads: the plate is
            white in both themes. */}
        <span className="flex min-w-0 flex-1 items-center justify-center bg-white px-3 py-4 text-neutral-900 layout:px-5">
          <FallbackImage alt={name} className="h-15 w-full object-contain" />
        </span>
      </Tile>
    </ImageFallback>
  );
}

export function EventPartnersSection({
  heading,
  mark,
  partners,
  className,
}: EventPartnersSectionProps) {
  const headingId = React.useId();
  if (partners.length === 0) return null;
  return (
    <section
      data-testid="event-partners"
      aria-labelledby={headingId}
      className={className}
    >
      <EventSectionHeading headingId={headingId} className="mb-4">
        {heading}
      </EventSectionHeading>
      <div className="mb-5 text-eyebrow font-extrabold tracking-micro text-muted-foreground uppercase">
        {mark}
      </div>
      <ul className="grid grid-cols-2 items-stretch gap-4 layout:grid-cols-[repeat(auto-fill,minmax(--spacing(48),1fr))]">
        {partners.map((partner, i) => (
          <PartnerTile key={i} {...partner} />
        ))}
      </ul>
    </section>
  );
}
