"use server";

import type { ReactNode } from "react";
import {
  type ExpertSectionRetryInput,
  renderExpertSection,
} from "@ds/events-storefront/expert-page";
import { readSiblingOrigin } from "@ds/storefront-shell/sibling-origin";

import { ACADEMY_EXPERT_PAGE } from "../../../lib/events-storefront.host-config";

/**
 * 031 EARS-8 (#4827, #3614) — «Повторить» of one section of the expert page
 * reads that section again and answers it alone. The package decides; this host
 * only names its config and the origin of the other site.
 */
export async function retryAcademyExpertSection(
  input: ExpertSectionRetryInput,
): Promise<ReactNode> {
  return renderExpertSection(
    {
      config: ACADEMY_EXPERT_PAGE,
      siblingOrigin: readSiblingOrigin(process.env, "academy"),
      retry: retryAcademyExpertSection,
    },
    input,
  );
}
