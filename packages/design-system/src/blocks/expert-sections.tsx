import * as React from "react";
import type { PublicExpertProjectItem } from "@ds/schemas";

import { cn } from "../lib/utils";
import { Skeleton } from "../primitives/skeleton";
import { projectEmblem } from "./feed-card-project";

/**
 * 031 EARS-4 / EARS-7 / EARS-8 (#4827) — the sections of the expert page, built
 * from `design-source/academy-expert.dc.html`: the frame both share, its
 * skeleton, and the compact rows of the person's projects. A section stands
 * only with content or with the failure of its read; the host decides which.
 */

export interface ExpertSectionProps {
  /** The line above the heading; absent — none (032 EARS-31). */
  kicker?: string;
  heading: string;
  /** The id of the heading the section is labelled by. */
  headingId: string;
  children: React.ReactNode;
}

export function ExpertSection({
  kicker,
  heading,
  headingId,
  children,
}: ExpertSectionProps) {
  return (
    <section
      aria-labelledby={headingId}
      data-expert-section={headingId}
      className="min-w-0"
    >
      {kicker === undefined ? null : (
        <p className="m-0 mb-2.5 text-pill font-extrabold tracking-eyebrow text-primary-action uppercase">
          {kicker}
        </p>
      )}
      <h2
        id={headingId}
        className="m-0 mb-4 text-title-lg leading-display font-extrabold tracking-display text-foreground layout:mb-6 layout:text-2xl"
      >
        {heading}
      </h2>
      {children}
    </section>
  );
}

/** The wait of one section: `label` is read out, never drawn. */
export function ExpertSectionSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" data-expert-section-skeleton="">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-45 w-full" />
    </div>
  );
}

/** EARS-7 — one project has no «роль в каждом своя». */
export function expertProjectsHeading(count: number): string {
  return count > 1
    ? "Участие в проектах — роль в каждом своя"
    : "Участие в проектах";
}

const ROLE_LABEL: Record<PublicExpertProjectItem["role"], string> = {
  curator: "Куратор",
  member: "Участник",
};

export interface ExpertProjectsProps {
  projects: readonly Pick<
    PublicExpertProjectItem,
    "slug" | "title" | "role" | "outputs"
  >[];
  /**
   * The base of the project pages: `/projects`, or an address on the Academy
   * from a site without them.
   */
  projectPage: string;
}

/** The project rows: flush with the screen edge on a phone, two a row above it. */
export function ExpertProjects({ projects, projectPage }: ExpertProjectsProps) {
  return (
    <ul
      role="list"
      className="m-0 -mx-4 flex list-none flex-col border-t-2 border-border p-0 layout:mx-0 layout:grid layout:grid-cols-2 layout:gap-5 layout:border-t-0"
    >
      {projects.map(({ slug, title, role, outputs }) => (
        <li key={slug} className="grid min-w-0">
          <ProjectRow
            href={`${projectPage}/${slug}`}
            title={title}
            role={ROLE_LABEL[role]}
            outputs={outputs
              .map((output) => output.toLocaleLowerCase("ru"))
              .join(" · ")}
          />
        </li>
      ))}
    </ul>
  );
}

function ProjectRow({
  href,
  title,
  role,
  outputs,
}: {
  href: string;
  title: string;
  role: string;
  outputs: string;
}) {
  const titleId = React.useId();
  return (
    <a
      data-expert-project-row=""
      href={href}
      aria-labelledby={titleId}
      className={cn(
        "flex min-w-0 items-start gap-4 border-b-2 border-border bg-card px-4 py-4 text-foreground no-underline transition-all hover:bg-muted focus-visible:shadow-focus focus-visible:outline-none",
        "layout:border-2 layout:px-5 layout:shadow-md layout:hover:translate-x-px layout:hover:translate-y-px layout:hover:bg-card layout:hover:shadow-base layout:focus-visible:shadow-focus",
      )}
    >
      <span
        aria-hidden="true"
        className="flex size-13 flex-none items-center justify-center border-2 border-border bg-tint text-lg font-extrabold text-tint-foreground"
      >
        {projectEmblem(title)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-2xs font-extrabold tracking-micro text-primary-action uppercase">
          Проект
        </span>
        <span
          id={titleId}
          className="mt-0.5 block text-reading leading-tight font-extrabold tracking-tight wrap-break-word"
        >
          {title}
        </span>
        <span
          data-expert-project-role=""
          className="mt-2 inline-block border-2 border-chip-border px-2 py-1 text-2xs font-extrabold tracking-micro text-primary-action uppercase"
        >
          {role}
        </span>
        {outputs ? (
          <span
            data-expert-project-outputs=""
            className="mt-1.5 block text-pill font-bold text-muted-foreground"
          >
            {outputs}
          </span>
        ) : null}
      </span>
      <span
        aria-hidden="true"
        className="text-base font-extrabold text-primary-action"
      >
        →
      </span>
    </a>
  );
}
