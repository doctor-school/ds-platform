import { ProjectsCatalog } from "../projects-catalog";

/** 030 EARS-10 — the catalog's loading state while the reads are pending. */
export default function ProjectsLoading() {
  return <ProjectsCatalog state={{ kind: "loading" }} />;
}
