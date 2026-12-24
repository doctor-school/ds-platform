"use client";

import { ExpertPageError } from "@ds/events-storefront/expert-page-error";

/** 031 EARS-1 — a failed read of the expert is the package's error screen. */
export default function ExpertReadError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ExpertPageError reset={reset} />;
}
