import type { ReactNode } from "react";

import type { paths } from "@ds/api-client";
import {
  ExpertProjects,
  ExpertSection,
  expertProjectsHeading,
} from "@ds/design-system/blocks";
import {
  BlockFailed,
  BlockRetry,
  EmptiedBlock,
  RecoveredBlock,
} from "@ds/events-storefront/block";
import {
  PublicExpertProjectItemPageSchema,
  type PublicExpertProjectItem,
} from "@ds/schemas";

const PROJECTS_PATH =
  "/v1/public/experts/{idOrSlug}/projects" satisfies keyof paths;

const HEADING_ID = "expert-projects";

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/**
 * Every project of the expert: the read is paged by cursor and the section has
 * no «Показать ещё», so a page left unread would hide projects silently. `null`
 * — a page could not be read.
 */
async function readProjects(
  slug: string,
): Promise<PublicExpertProjectItem[] | null> {
  const path = PROJECTS_PATH.replace("{idOrSlug}", encodeURIComponent(slug));
  const projects: PublicExpertProjectItem[] = [];
  let cursor: string | null = null;
  try {
    do {
      const query: string =
        cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`;
      const res = await fetch(`${API_BASE}${path}${query}`, {
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) return null;
      const page = PublicExpertProjectItemPageSchema.parse(await res.json());
      projects.push(...page.data);
      cursor = page.pagination.nextCursor;
    } while (cursor !== null);
    return projects;
  } catch {
    return null;
  }
}

interface SectionProps {
  slug: string;
  retry: () => Promise<ReactNode>;
}

/**
 * 031 EARS-7 / EARS-8 (#4827) — the projects section over its own read: nothing
 * without a project, and its own failure with «Повторить» when the read fails.
 */
export async function ExpertProjectsSection({ slug, retry }: SectionProps) {
  return sectionOf(await readProjects(slug), retry);
}

/** The section read again by «Повторить», with focus kept on it or in its place. */
export async function retriedProjects({
  slug,
  retry,
}: SectionProps): Promise<ReactNode> {
  const projects = await readProjects(slug);
  if (projects === null) return sectionOf(projects, retry);
  if (projects.length === 0) return <EmptiedBlock message="Проектов нет" />;
  return (
    <RecoveredBlock labelledBy={HEADING_ID}>
      {sectionOf(projects, retry)}
    </RecoveredBlock>
  );
}

function sectionOf(
  projects: readonly PublicExpertProjectItem[] | null,
  retry: () => Promise<ReactNode>,
): ReactNode {
  if (projects === null) {
    return (
      <BlockRetry retry={retry}>
        <ExpertSection
          kicker="Проекты"
          heading={expertProjectsHeading(0)}
          headingId={HEADING_ID}
        >
          <BlockFailed title="Не удалось загрузить участие в проектах" />
        </ExpertSection>
      </BlockRetry>
    );
  }
  if (projects.length === 0) return null;
  return (
    <ExpertSection
      kicker="Проекты"
      heading={expertProjectsHeading(projects.length)}
      headingId={HEADING_ID}
    >
      <ExpertProjects projects={projects} />
    </ExpertSection>
  );
}
