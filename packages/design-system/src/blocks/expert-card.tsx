import * as React from "react";

import { cn } from "../lib/utils";
import { Card } from "../primitives/card";
import { Skeleton } from "../primitives/skeleton";

/**
 * `<ExpertCard>` — 029 EARS-14 (#4513): the ONE shared expert card, built from
 * `design-source/unit-expert-card.dc.html`. The Academy home block mounts it
 * now; the 031 catalog and the project team mount the same unit (#1801,
 * capability-ownership registry row «Expert card and public experts list»).
 *
 * It frames a person, never a profession: the role is a plain sentence line,
 * never an uppercase specialty eyebrow. The photo stands at 3:4, or the
 * expert's initials (012) fill the tinted frame when there is no photo.
 * Role, credentials and affiliation (canvas `org`) render only when non-empty,
 * a text equal in role and credentials once. The participation line is plain
 * text — the canvas underlines it in the accent colour only because the canvas
 * card is a link, and in this slice the card is no link and shows no figure
 * (029 design §3a).
 */

export const EXPERT_CARD_COPY = {
  /** The participation line naming the expert's first public project. */
  project: (title: string) =>
    title.startsWith("Подкаст") || title.includes("«")
      ? title
      : `Проект «${title}»`,
} as const;

export interface ExpertCardProps {
  /** The full display name. */
  name: string;
  /** `professional_role` — who the expert is, in their own words; empty renders no line. */
  role?: string | null | undefined;
  credentials?: string | null | undefined;
  /** The status line (canvas `org`). */
  affiliation?: string | null | undefined;
  /** A signed photo URL, or `null` when the expert has no photo. */
  photoUrl?: string | null | undefined;
  /** The 012 initials shown when there is no photo. */
  initials: string;
  /** The title of the expert's first public project, or `null`. */
  project?: string | null | undefined;
  className?: string | undefined;
}

function present(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** The canvas wrapping of every line but the name: long words hyphenate. */
const LONG_WORDS = "break-words hyphens-auto [hyphenate-limit-chars:16_6_6]";

export function ExpertCard({
  name,
  role,
  credentials,
  affiliation,
  photoUrl,
  initials,
  project,
  className,
}: ExpertCardProps) {
  return (
    <Card
      data-expert-card=""
      className={cn("flex h-full min-w-0 flex-col shadow-md", className)}
    >
      <div
        data-expert-photo=""
        className="relative flex aspect-3/4 flex-none items-center justify-center overflow-hidden border-b-2 border-border bg-tint"
      >
        {present(photoUrl) ? (
          <img
            src={photoUrl}
            alt={name}
            className="size-full object-cover"
            loading="lazy"
          />
        ) : (
          <span
            aria-hidden="true"
            className="text-3xl font-extrabold tracking-tight text-tint-foreground"
          >
            {initials}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2 px-4 pt-4 pb-5">
        <p
          lang="ru"
          className="m-0 text-lead leading-title font-extrabold tracking-tight text-balance break-words text-card-foreground"
        >
          {name}
        </p>
        {present(role) ? (
          <p
            data-expert-role=""
            lang="ru"
            title={role}
            className={cn(
              "m-0 line-clamp-4 text-sm leading-relaxed text-pretty text-card-foreground",
              LONG_WORDS,
            )}
          >
            {role}
          </p>
        ) : null}
        {present(credentials) && credentials.trim() !== role?.trim() ? (
          <p
            data-expert-credentials=""
            lang="ru"
            title={credentials}
            className={cn(
              "m-0 line-clamp-3 text-caption leading-relaxed text-muted-foreground",
              LONG_WORDS,
            )}
          >
            {credentials}
          </p>
        ) : null}
        {present(affiliation) ? (
          <p
            data-expert-affiliation=""
            lang="ru"
            title={affiliation}
            className={cn(
              "m-0 line-clamp-2 text-xs font-bold text-muted-foreground",
              LONG_WORDS,
            )}
          >
            {affiliation}
          </p>
        ) : null}
        {present(project) ? (
          <p
            data-expert-project=""
            className="m-0 mt-auto pt-2.5 text-xs font-bold text-muted-foreground"
          >
            {EXPERT_CARD_COPY.project(project)}
          </p>
        ) : null}
      </div>
    </Card>
  );
}

/** 029 EARS-15 — one skeleton cell in the card's shape (photo 3:4 + lines). */
export function ExpertCardSkeleton({
  className,
}: {
  className?: string | undefined;
}) {
  return (
    <div
      aria-hidden="true"
      data-expert-card-skeleton=""
      className={cn(
        "flex h-full min-w-0 flex-col border-2 border-border bg-card shadow-md",
        className,
      )}
    >
      <Skeleton className="aspect-3/4 w-full" />
      <div className="flex flex-col gap-2 px-4 pt-4 pb-5">
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </div>
  );
}
