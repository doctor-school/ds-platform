import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";

import { RequestNetworkHooks } from "./request-network.hooks.js";
import { SentryExceptionFilter } from "./sentry-exception.filter.js";

/**
 * Observability wiring (DSO-125) — registers the global {@link SentryExceptionFilter}
 * that reports 5xx / unexpected errors to Sentry/GlitchTip. The SDK itself is
 * initialised in `main.ts` (`initSentry`, before the app is created); this module
 * only binds the reporting filter into the request pipeline. Inert when Sentry is
 * disabled (no SENTRY_DSN).
 *
 * It also binds {@link RequestNetworkHooks} (#4331): the per-request masked
 * network the auth audit ledger stamps on every row, and the `api.refusal`
 * stdout line per 401/403/429 that Loki receives.
 */
@Module({
  providers: [
    { provide: APP_FILTER, useClass: SentryExceptionFilter },
    RequestNetworkHooks,
  ],
})
export class ObservabilityModule {}
