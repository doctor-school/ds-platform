import type { ReactNode } from "react";
import { SchoolPageGate } from "@ds/learning/ui";

/** 023 EARS-4 (#4550) — the 404 of an unknown school, answered above `loading.tsx`. */
export default function DoctorSchoolLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ schoolSlug: string }>;
}) {
  return <SchoolPageGate params={params}>{children}</SchoolPageGate>;
}
