import { TestOutPage } from "@ds/learning/ui";

import { DOCTOR_LEARNING } from "../../../../../../lib/learning.host-config";

/** 024 EARS-20 — a lesson's test-out test, per viewer (`private, no-store` reads). */
export const dynamic = "force-dynamic";

export default async function DoctorTestOutPage({
  params,
}: {
  params: Promise<{ courseSlug: string; lessonId: string }>;
}) {
  return <TestOutPage config={DOCTOR_LEARNING} params={params} />;
}
