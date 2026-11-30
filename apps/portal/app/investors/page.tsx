import type { Metadata } from "next";

import { InvestorsRoute } from "@ds/applications/route/investors";

import { ACADEMY_INVESTORS } from "../../lib/auth-flow.host-config";

/**
 * 034 EARS-1, EARS-2 — «Инвесторам», `academy.doctor.school/investors`,
 * mounted from `@ds/applications` with the Academy host config. The blocks,
 * the «Обсудить проект» form and its states live in the package; the doctor
 * storefront has no such route (its not-found page answers).
 *
 * `metadata` and `dynamic` cannot live in the package, so they are declared
 * here: the SmartCaptcha site key is read from the runtime env on each
 * request (`withRuntimeBotProtection`), never baked in at build time.
 */
export const metadata: Metadata = {
  title: "Инвесторам — Академия Doctor.School",
};

export const dynamic = "force-dynamic";

export default function InvestorsRoutePage() {
  return <InvestorsRoute config={ACADEMY_INVESTORS} />;
}
