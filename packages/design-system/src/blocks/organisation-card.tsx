import * as React from "react";
import type { PublicOrganisationListItem } from "@ds/schemas";

import { cn } from "../lib/utils";
import { Skeleton } from "../primitives/skeleton";
import { OrganisationMark } from "./organisation-hero";

/**
 * `<OrganisationCard>` — 032 EARS-21, EARS-32 (#5007): one organisation of the
 * partners catalogue, built from `design-source/academy-partners.dc.html`. The
 * logo or the two-letter mark; the name, always as text; all roles; the
 * description in three lines at most and the counts line only when there is
 * something to say. The whole card is one link, named by the organisation.
 */

type CountForms = readonly [one: string, few: string, many: string];
const PROJECTS: CountForms = ["проект", "проекта", "проектов"];
const EVENTS: CountForms = ["мероприятие", "мероприятия", "мероприятий"];
const RU_PLURAL = new Intl.PluralRules("ru-RU");

function counted(count: number, [one, few, many]: CountForms): string {
  const form = RU_PLURAL.select(count);
  return `${count} ${form === "one" ? one : form === "few" ? few : many}`;
}

/** «3 проекта · 1 мероприятие»; a zero and an unknown number say nothing. */
export function organisationCounts(projects: number, events = 0): string {
  return [
    projects > 0 ? counted(projects, PROJECTS) : null,
    events > 0 ? counted(events, EVENTS) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export interface OrganisationCardProps extends Pick<
  PublicOrganisationListItem,
  "title" | "logoUrl" | "roles" | "description" | "projectCount"
> {
  /** The organisation's page. */
  href: string;
  /** The link element of the host's router; a plain `<a>` without it. */
  linkComponent?: React.ElementType<React.ComponentProps<"a">> | undefined;
  /** Only for a signed-in visitor; absent — the card says nothing of events. */
  eventCount?: number | undefined;
}

export function OrganisationCard({
  href,
  linkComponent: CardLink = "a",
  title,
  logoUrl,
  roles,
  description,
  projectCount,
  eventCount,
}: OrganisationCardProps) {
  const nameId = React.useId();
  const about = description?.trim();
  const counts = organisationCounts(projectCount, eventCount);
  return (
    <CardLink
      data-organisation-card=""
      href={href}
      aria-labelledby={nameId}
      className="flex h-full min-w-0 flex-col border-2 border-border bg-card text-card-foreground no-underline shadow-md transition-all hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-base focus-visible:shadow-focus focus-visible:outline-none"
    >
      <OrganisationMark
        title={title}
        logoUrl={logoUrl}
        className={cn(
          "h-32 border-b-2 border-border",
          logoUrl ? "px-6" : "bg-tint text-tint-foreground",
        )}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-2 px-5 pt-4 pb-5">
        <span
          id={nameId}
          lang="ru"
          className="text-lead leading-title font-extrabold tracking-tight text-balance wrap-break-word hyphens-auto [hyphenate-limit-chars:16_6_6]"
        >
          {title}
        </span>
        {roles.length > 0 ? (
          <span
            data-organisation-roles=""
            className="text-sm leading-relaxed wrap-break-word"
          >
            {roles.join(" · ")}
          </span>
        ) : null}
        {about ? (
          <span
            data-organisation-about=""
            lang="ru"
            className="line-clamp-3 text-caption leading-relaxed wrap-break-word text-muted-foreground"
          >
            {about}
          </span>
        ) : null}
        {counts ? (
          <span
            data-organisation-counts=""
            className="mt-auto pt-2.5 text-caption font-bold text-primary-action"
          >
            {counts}
          </span>
        ) : null}
      </span>
    </CardLink>
  );
}

/** The place of one card while the catalogue is read for the first time. */
export function OrganisationCardSkeleton() {
  return (
    <Skeleton
      aria-hidden="true"
      data-organisation-card-skeleton=""
      className="h-75 border-2 border-border"
    />
  );
}
