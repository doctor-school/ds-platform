import type { Metadata } from "next";
import {
  ExpertPage,
  expertPageMetadata,
} from "@ds/events-storefront/expert-page";
import { readSiblingOrigin } from "@ds/storefront-shell/sibling-origin";

import { ACADEMY_EXPERT_PAGE } from "../../../lib/events-storefront.host-config";
import { retryAcademyExpertSection } from "./retry-section-action";

/**
 * 031 EARS-1…EARS-10 (#4827, #3614) — the Academy page of one expert, mounted from
 * `@ds/events-storefront/expert-page` with this site's host config. No
 * `loading.tsx` may stand here or above: it would commit a `200` before the
 * page can answer `404`.
 */
export const dynamic = "force-dynamic";

interface ExpertRouteProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export function generateMetadata({
  params,
}: Pick<ExpertRouteProps, "params">): Promise<Metadata> {
  return expertPageMetadata(ACADEMY_EXPERT_PAGE, params);
}

export default async function AcademyExpertPage({
  params,
  searchParams,
}: ExpertRouteProps) {
  return (
    <ExpertPage
      config={ACADEMY_EXPERT_PAGE}
      siblingOrigin={readSiblingOrigin(process.env, "academy")}
      retry={retryAcademyExpertSection}
      params={params}
      searchParams={searchParams}
    />
  );
}
