import type { Metadata } from "next";

import type { paths } from "@ds/api-client";
import { PublicList } from "@ds/listing";
import { listMetadata, readPublicList } from "@ds/listing/server";
import { PUBLIC_PROJECT_LIST, type RawQueryRecord } from "@ds/schemas";

import { readPublicProjectScale } from "../../academy-home-counts";
import { requestOrigin } from "../../experts/request-origin";
import {
  PROJECTS_LEAD,
  PROJECTS_LIST,
  PROJECTS_PATH,
  ProjectsEmpty,
  ProjectsFrame,
  ProjectsInvite,
} from "../projects-list";

/**
 * 030 EARS-10, 050 EARS-20 (#4824) — «Все проекты», `academy.doctor.school/projects`:
 * the list read (EARS-8) and the scale read (EARS-9) at the moment of the
 * request, so a publish, retire or reorder shows on the next read (EARS-5,
 * EARS-7). The list is drawn by the list module (050) under the settings of
 * `projects-list.tsx`; a failed scale read drops only the scale line.
 * Academy-only: the doctor storefront has no such route (EARS-19).
 */
export const dynamic = "force-dynamic";

const PROJECTS_READ = "/v1/public/projects" satisfies keyof paths;

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/** 050 EARS-11 — the address without the search, the picks and the length. */
export async function generateMetadata(): Promise<Metadata> {
  const url = new URL(PROJECTS_PATH, await requestOrigin()).href;
  const about = {
    title: "Проекты — Академия Doctor.School",
    description: PROJECTS_LEAD,
  };
  return {
    ...about,
    ...listMetadata({ path: url }),
    openGraph: { type: "website", url, ...about },
  };
}

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<RawQueryRecord>;
}) {
  const [list, scale] = await Promise.all([
    readPublicList(
      PUBLIC_PROJECT_LIST,
      PROJECTS_LIST,
      { ...(await searchParams) },
      `${API_BASE}${PROJECTS_READ}`,
    ),
    readPublicProjectScale(),
  ]);
  // The scale counts every public project, whatever is searched for.
  const hasProjects = list.read.ok && list.read.value.listTotal > 0;
  return (
    <ProjectsFrame scale={hasProjects ? scale : null}>
      <PublicList
        settings={PROJECTS_LIST}
        {...list}
        empty={<ProjectsEmpty />}
      />
      <ProjectsInvite />
    </ProjectsFrame>
  );
}
