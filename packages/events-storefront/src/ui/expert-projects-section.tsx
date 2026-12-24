import type { ReactNode } from "react";

import {
  ExpertProjects,
  ExpertSection,
  expertProjectsHeading,
} from "@ds/design-system/blocks";
import {
  PublicExpertProjectItemPageSchema,
  type PublicExpertProjectItem,
} from "@ds/schemas";

import { BlockFailed, EmptiedBlock, RecoveredBlock } from "./block-failed";
import { BlockRetry } from "./block-retry";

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
  const path = `/v1/public/experts/${encodeURIComponent(slug)}/projects`;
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

export interface ExpertProjectsSectionProps {
  slug: string;
  /** The base of the project pages, with the origin when they are on the other site. */
  projectPage: string;
  /** The host's server action answering {@link retryExpertProjects}. */
  retry: () => Promise<ReactNode>;
}

/**
 * 031 EARS-7 / EARS-8 (#4827) — the projects section over its own read: nothing
 * without a project, and its own failure with «Повторить» when the read fails.
 */
export async function ExpertProjectsSection(props: ExpertProjectsSectionProps) {
  return sectionOf(await readProjects(props.slug), props);
}

/** The section read again by «Повторить», with focus kept on it or in its place. */
export async function retryExpertProjects(
  props: ExpertProjectsSectionProps,
): Promise<ReactNode> {
  const projects = await readProjects(props.slug);
  if (projects === null) return sectionOf(projects, props);
  if (projects.length === 0) return <EmptiedBlock message="Проектов нет" />;
  return (
    <RecoveredBlock labelledBy={HEADING_ID}>
      {sectionOf(projects, props)}
    </RecoveredBlock>
  );
}

function sectionOf(
  projects: readonly PublicExpertProjectItem[] | null,
  { projectPage, retry }: ExpertProjectsSectionProps,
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
      <ExpertProjects projects={projects} projectPage={projectPage} />
    </ExpertSection>
  );
}
