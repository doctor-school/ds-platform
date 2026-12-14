import type { OrganisationAdminDetail, ProjectAdminDetail } from "@ds/schemas";

/**
 * Whether the public project page names this organisation as the project's
 * investor, given that the active link carries the mark: the project is public
 * (published with at least one result, 030 EARS-17) and the organisation passes
 * the display rule (published with its name shown, 032 EARS-5; 030 EARS-15).
 * The logo rule is not part of it: without a logo the page shows the name.
 */
export function investorShownOnProjectPage(
  project: Pick<ProjectAdminDetail, "status" | "resultCount"> | undefined,
  organisation:
    Pick<OrganisationAdminDetail, "status" | "publicNameVisible"> | undefined,
): boolean {
  return (
    project?.status === "published" &&
    project.resultCount > 0 &&
    organisation?.status === "published" &&
    organisation.publicNameVisible
  );
}
