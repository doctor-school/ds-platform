import type { Metadata } from "next";

import { PUBLIC_LIST_LIMIT_MAX } from "@ds/schemas";

import {
  readPublicProjectScale,
  readPublicProjects,
} from "../../academy-home-counts";
import { ProjectsCatalog } from "../projects-catalog";

export const metadata: Metadata = {
  title: "Проекты — Академия Doctor.School",
};

/**
 * 030 EARS-10 — «Все проекты», `academy.doctor.school/projects`: the catalog
 * read (EARS-8) and the scale read (EARS-9) at the moment of the request, so
 * a publish, retire or reorder shows on the next read (EARS-5, EARS-7). A
 * failed catalog read is the error state; a failed scale read drops only the
 * scale line. Academy-only: the doctor storefront has no such route (EARS-19).
 */
export const dynamic = "force-dynamic";

export default async function ProjectsPage() {
  const [catalog, scale] = await Promise.all([
    readPublicProjects({ limit: PUBLIC_LIST_LIMIT_MAX }),
    readPublicProjectScale(),
  ]);
  return (
    <ProjectsCatalog
      state={
        catalog === null
          ? { kind: "error" }
          : { kind: "ready", items: catalog.data, scale }
      }
    />
  );
}
