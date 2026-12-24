import type { Metadata } from "next";
import {
  ExpertPage,
  expertPageMetadata,
} from "@ds/events-storefront/expert-page";
import { readSiblingOrigin } from "@ds/storefront-shell/sibling-origin";

import { DOCTOR_EXPERT_PAGE } from "../../../../lib/events-storefront.host-config";
import { retryDoctorExpertSection } from "./retry-section-action";

/**
 * 031 EARS-1…EARS-10 (#4827, #3614) — the page of one expert on
 * doctor.school, mounted from `@ds/events-storefront/expert-page` with this
 * site's host config. No `loading.tsx` may stand here or above: it would commit
 * a `200` before the page can answer `404`.
 */
export const dynamic = "force-dynamic";

interface ExpertRouteProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export function generateMetadata({
  params,
}: Pick<ExpertRouteProps, "params">): Promise<Metadata> {
  return expertPageMetadata(DOCTOR_EXPERT_PAGE, params);
}

export default async function DoctorExpertPage({
  params,
  searchParams,
}: ExpertRouteProps) {
  return (
    <ExpertPage
      config={DOCTOR_EXPERT_PAGE}
      siblingOrigin={readSiblingOrigin(process.env, "doctor")}
      retry={retryDoctorExpertSection}
      params={params}
      searchParams={searchParams}
    />
  );
}
