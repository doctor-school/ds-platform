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
 * a text equal in role and credentials once ({@link distinctCredentials}).
 *
 * With `href` (031 EARS-15) the whole card is one link named by the person, and
 * the participation line is underlined in the accent colour as on the canvas;
 * without it the card is plain and so is the line.
 */

export const EXPERT_CARD_COPY = {
  /** The participation line naming the expert's first public project. */
  project: (title: string) =>
    title.startsWith("Подкаст") || title.includes("«")
      ? title
      : `Проект «${title}»`,
} as const;

export interface ExpertCardProps {
  /** The expert's page; the whole card links to it. Absent — no link. */
  href?: string | undefined;
  /**
   * The link element of the host's router; a plain `<a>` without it. A list with
   * a streamed skeleton needs it: after a full page load «назад» meets the
   * skeleton first, and the visitor's place in the list is lost.
   */
  linkComponent?: React.ElementType<React.ComponentProps<"a">> | undefined;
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

/**
 * 031 EARS-2 — the credentials line beside a role: `null` when there is nothing
 * to say or the role already says it word for word. The card and the header of
 * the expert page both take the line from here.
 */
export function distinctCredentials(
  role: string | null | undefined,
  credentials: string | null | undefined,
): string | null {
  const text = credentials?.trim();
  return text && text !== role?.trim() ? text : null;
}

/** The canvas wrapping of every line but the name: long words hyphenate. */
const LONG_WORDS = "break-words hyphens-auto [hyphenate-limit-chars:16_6_6]";

export function ExpertCard({
  href,
  linkComponent: CardLink = "a",
  name,
  role,
  credentials,
  affiliation,
  photoUrl,
  initials,
  project,
  className,
}: ExpertCardProps) {
  const nameId = React.useId();
  const credentialsLine = distinctCredentials(role, credentials);
  const body = (
    <>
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
          id={nameId}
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
        {credentialsLine ? (
          <p
            data-expert-credentials=""
            lang="ru"
            title={credentialsLine}
            className={cn(
              "m-0 line-clamp-3 text-caption leading-relaxed text-muted-foreground",
              LONG_WORDS,
            )}
          >
            {credentialsLine}
          </p>
        ) : null}
        {present(affiliation) ? (
          <p
            data-expert-affiliation=""
            lang="ru"
            title={affiliation}
            className={cn(
              "m-0 line-clamp-2 text-xs leading-normal font-bold text-muted-foreground",
              LONG_WORDS,
            )}
          >
            {affiliation}
          </p>
        ) : null}
        {present(project) ? (
          <p
            data-expert-project=""
            className={cn(
              "m-0 mt-auto pt-2.5 text-xs leading-normal font-bold",
              href === undefined
                ? "text-muted-foreground"
                : "text-primary-action underline underline-offset-4",
            )}
          >
            {EXPERT_CARD_COPY.project(project)}
          </p>
        ) : null}
      </div>
    </>
  );
  const frame = cn("flex h-full min-w-0 flex-col shadow-md", className);
  if (href === undefined) {
    return (
      <Card data-expert-card="" className={frame}>
        {body}
      </Card>
    );
  }
  return (
    <CardLink
      data-expert-card=""
      href={href}
      aria-labelledby={nameId}
      className={cn(
        "border-2 border-border bg-card text-card-foreground no-underline transition-all hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-base focus-visible:shadow-focus focus-visible:outline-none",
        frame,
      )}
    >
      {body}
    </CardLink>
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
