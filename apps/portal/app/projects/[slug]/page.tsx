import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import type { paths } from "@ds/api-client";
import {
  ProjectEntry,
  ProjectHero,
  ProjectOrganisations,
} from "@ds/design-system/blocks";
import { PublicProjectSchema, type PublicProject } from "@ds/schemas";

import { ProjectResultsSection } from "./project-results-section";

/**
 * 030 EARS-14 / EARS-15 / EARS-16 / EARS-21 (#3507) — the Academy project page
 * `/projects/{slug}`, built from `design-source/academy-project.dc.html`
 * (owner Stage-A GO 2026-12-08): the hero, «Результаты» over its own read,
 * «Организации в проекте» and «Войти в проект».
 *
 * The page reads `GET /v1/public/projects/{idOrSlug}` (EARS-13) per request,
 * so a publish, retire or edit shows on the next read (EARS-12). A draft,
 * retired, non-public or unknown project answers `404` and the page calls
 * `notFound()` — the Academy not-found page with a real 404. Any other failure
 * throws into this segment's `error.tsx`. Academy-only: the doctor storefront
 * has no such route (EARS-19).
 *
 * The segment deliberately has no `loading.tsx` (the 048 reading-page lesson):
 * a loading boundary commits a `200` before `notFound()` can run. The
 * «Результаты» block has its own loading state instead.
 */
export const dynamic = "force-dynamic";

const PROJECT_READ_PATH =
  "/v1/public/projects/{idOrSlug}" satisfies keyof paths;

/** The «Все проекты» catalog (030 EARS-10). */
const CATALOG_HREF = "/projects";
/** The 033 «Подать заявку» page (033 EARS-2). */
const APPLY_HREF = "/apply";
/** The 034 «Инвесторам» page (034 EARS-1). */
const INVESTORS_HREF = "/investors";

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/** One read per request, shared by `generateMetadata` and the page. */
const readProject = cache(
  async (slug: string): Promise<PublicProject | null> => {
    const res = await fetch(
      `${API_BASE}${PROJECT_READ_PATH.replace("{idOrSlug}", encodeURIComponent(slug))}`,
      { headers: { accept: "application/json" }, cache: "no-store" },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`project read failed: ${res.status}`);
    return PublicProjectSchema.parse(await res.json());
  },
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const project = await readProject(slug);
  if (!project) notFound();
  return { title: `${project.title} — Академия Doctor.School` };
}

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const project = await readProject(slug);
  if (!project) notFound();
  // The content landmark is the Academy root layout's one `<main>`.
  return (
    <div lang="ru" className="bg-background text-foreground">
      <ProjectHero project={project} catalogHref={CATALOG_HREF} />
      <ProjectResultsSection
        slug={project.slug}
        planned={project.stage === "soon"}
      />
      <ProjectOrganisations
        organisations={project.organisations}
        investorPlaceOpen={project.investorPlaceOpen}
        investorsHref={INVESTORS_HREF}
      />
      <ProjectEntry
        soughtExpert={project.soughtExpert}
        applyHref={APPLY_HREF}
        investorsHref={INVESTORS_HREF}
      />
    </div>
  );
}
