import type { AuthFlowHostConfig } from "@ds/auth-flow/host-config";
import { BotProtectionDisclosure } from "@ds/auth-flow/bot-protection";
import { withRuntimeBotProtection } from "@ds/auth-flow/bot-protection/server";

import { InvestorsPage } from "../ui/investors-page";

/** The host half of «Инвесторам»: its bot-protection copy and its home. */
export interface InvestorsHostConfig {
  /** The host's auth flow — only its bot-protection settings and copy. */
  authFlow: Pick<AuthFlowHostConfig, "copy"> &
    Partial<Pick<AuthFlowHostConfig, "botProtection">>;
  /** The host home — the breadcrumb's first step. */
  homeHref: string;
}

/**
 * 034 EARS-1, EARS-2, EARS-3 — the server mount of «Инвесторам». The page is
 * the same for every visitor (no account is asked for), so the route reads no
 * session; it resolves the runtime SmartCaptcha site key the public investor
 * intake (`@BotProtected("investor-request")`) checks and renders the notice
 * under the form. The consent version tag is the contract's constant, read by
 * the form itself. Only the Academy host mounts it (EARS-2).
 */
export function InvestorsRoute({ config }: { config: InvestorsHostConfig }) {
  const runtime = withRuntimeBotProtection(config.authFlow);
  return (
    <InvestorsPage
      homeHref={config.homeHref}
      botProtectionSiteKey={runtime.botProtection.siteKey}
      disclosure={<BotProtectionDisclosure config={runtime} />}
    />
  );
}
