import { SchoolPage } from "@ds/learning/ui";

import {
  DOCTOR_LEARNING,
  DOCTOR_SCHOOL_EVENTS,
} from "../../../../lib/learning.host-config";
import { retrySchoolEventsBlock } from "./retry-block-action";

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
      events={DOCTOR_SCHOOL_EVENTS}
      retryEvents={retrySchoolEventsBlock}
      params={params}
    />
  );
}
