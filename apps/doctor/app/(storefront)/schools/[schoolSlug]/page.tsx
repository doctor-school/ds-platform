import { SchoolPage } from "@ds/learning/ui";

import { DOCTOR_EVENTS_STOREFRONT } from "../../../../lib/events-storefront.host-config";
import { DOCTOR_LEARNING } from "../../../../lib/learning.host-config";
import { retryDoctorEventsBlock } from "../../events/retry-block-action";

/** 023 EARS-4 — the school screen, per viewer (`private, no-store` reads). */
export const dynamic = "force-dynamic";

export default async function DoctorSchoolPage({
  params,
}: {
  params: Promise<{ schoolSlug: string }>;
}) {
  return (
    <SchoolPage
      config={DOCTOR_LEARNING}
      events={{
        config: DOCTOR_EVENTS_STOREFRONT,
        retry: retryDoctorEventsBlock,
      }}
      params={params}
    />
  );
}
