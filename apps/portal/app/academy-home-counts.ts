import type { paths } from "@ds/api-client";
import {
  PublicExpertCountSchema,
  PublicExpertListSchema,
  PublicOrganisationCountSchema,
  PublicProjectCatalogSchema,
  PublicProjectScaleSchema,
  type PublicExpertList,
  type PublicProjectCatalog,
  type PublicProjectScale,
} from "@ds/schemas";

/**
 * 029 EARS-3 / EARS-5 (design §2) — the hero's count lines over three public
 * reads. Each read is settled on its own: it resolves to its value, or to
 * `null` when it failed, and never rejects, so a failed read drops only its
 * own segment and never fails the page.
 */

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

const PUBLIC_PROJECTS_PATH = "/v1/public/projects" satisfies keyof paths;
const PUBLIC_PROJECT_SCALE_PATH =
  "/v1/public/projects/scale" satisfies keyof paths;
const PUBLIC_EXPERT_COUNT_PATH =
  "/v1/public/experts/count" satisfies keyof paths;
const PUBLIC_EXPERTS_PATH = "/v1/public/experts" satisfies keyof paths;
const PUBLIC_ORGANISATION_COUNT_PATH =
  "/v1/public/organisations/count" satisfies keyof paths;

async function readPublic<T>(
  path: string,
  parse: (body: unknown) => T,
): Promise<T | null> {
  try {
    // A publish shows on the next request (029 US-9): no cache, as 030 / 048.
    const res = await fetch(`${API_BASE}${path}`, {
      headers: { accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return parse(await res.json());
  } catch {
    return null;
  }
}

/**
 * The 030 EARS-8 catalog read (`null` — the read failed): the full catalog for
 * the hero's `running` count, or with `onHome` the home selection the 030
 * EARS-12 «Что мы делаем» block renders.
 */
export function readPublicProjects(
  options: { onHome?: boolean } = {},
): Promise<PublicProjectCatalog | null> {
  // 030 EARS-12 / EARS-22 — `onHome` reads the home selection: the same
  // catalog narrowed server-side to the projects marked «Показывать на главной».
  const path = options.onHome
    ? `${PUBLIC_PROJECTS_PATH}?onHome=true`
    : PUBLIC_PROJECTS_PATH;
  return readPublic(path, (body) => PublicProjectCatalogSchema.parse(body));
}

/** 030 EARS-9 — the catalog's scale figures, or `null` when the read failed. */
export function readPublicProjectScale(): Promise<PublicProjectScale | null> {
  return readPublic(PUBLIC_PROJECT_SCALE_PATH, (body) =>
    PublicProjectScaleSchema.parse(body),
  );
}

/** 029 EARS-4 — the published-expert count, or `null` when the read failed. */
export function readPublicExpertCount(): Promise<number | null> {
  return readPublic(
    PUBLIC_EXPERT_COUNT_PATH,
    (body) => PublicExpertCountSchema.parse(body).count,
  );
}

/**
 * 029 EARS-12 / EARS-16 — the first published experts for the home's
 * «Кто стоит за Doctor.School» block: at most `HOME_EXPERTS_LIMIT` (7 — the
 * desktop grid's two rows less the invite cell, EARS-13), earliest-published
 * first; `null` when the read failed, so the block is left out (EARS-15).
 */
export const HOME_EXPERTS_LIMIT = 7;

export function readPublicExperts(
  limit = HOME_EXPERTS_LIMIT,
): Promise<PublicExpertList | null> {
  return readPublic(`${PUBLIC_EXPERTS_PATH}?limit=${limit}`, (body) =>
    PublicExpertListSchema.parse(body),
  );
}

/** 032 EARS-12 — the published-organisation count, or `null` when the read failed. */
export function readPublicOrganisationCount(): Promise<number | null> {
  return readPublic(
    PUBLIC_ORGANISATION_COUNT_PATH,
    (body) => PublicOrganisationCountSchema.parse(body).count,
  );
}
