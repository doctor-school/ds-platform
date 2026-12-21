import NextLink from "next/link";
import { ActionPlate } from "@ds/design-system/blocks";
import { Button } from "@ds/design-system/button";

import { readPublicExperts } from "../../academy-home-counts";
import { EXPERTS_PATH } from "../experts-list";

/**
 * 031 EARS-9 — the closing block of an expert page. An option of the list's
 * facet «Проект» means that a public project has a published expert; only then
 * the text speaks of projects. A failed read leaves the shorter text.
 */
export async function ExpertClosing() {
  const list = await readPublicExperts(1);
  const withProjects = (list?.facets.project.length ?? 0) > 0;
  return (
    <ActionPlate
      title="Кто ещё стоит за Doctor.School"
      text={
        withProjects
          ? "Другие эксперты Академии, их эфиры и проекты."
          : "Другие эксперты Академии и их эфиры."
      }
    >
      <Button asChild variant="outline">
        <NextLink href={EXPERTS_PATH}>Все эксперты</NextLink>
      </Button>
    </ActionPlate>
  );
}
