import { ListSkeleton } from "@ds/listing";

import { PROJECTS_LIST, ProjectsFrame } from "../projects-list";

/** 030 EARS-10 — the first load: the page header over the card shapes. */
export default function ProjectsLoading() {
  return (
    <ProjectsFrame>
      <ListSkeleton layout={PROJECTS_LIST.layout} copy={PROJECTS_LIST.copy} />
    </ProjectsFrame>
  );
}
