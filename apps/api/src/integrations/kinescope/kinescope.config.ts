import {
  NON_PRODUCTION_ENVIRONMENTS,
  type ApiEnv,
} from "../../config/env.schema.js";
import type { KinescopeConfig } from "./kinescope.types.js";

/**
 * 024-design §10.5 — the environment's Kinescope settings from the env. The
 * token and the project are the switch: with either unset the integration is
 * off (`null`). Pairs (login + password) count only when both are set.
 */
export function kinescopeConfigFromEnv(env: ApiEnv): KinescopeConfig | null {
  if (!env.KINESCOPE_API_TOKEN || !env.KINESCOPE_PROJECT_ID) return null;
  const drmAuthCredentials =
    env.KINESCOPE_DRM_AUTH_LOGIN && env.KINESCOPE_DRM_AUTH_PASSWORD
      ? {
          login: env.KINESCOPE_DRM_AUTH_LOGIN,
          password: env.KINESCOPE_DRM_AUTH_PASSWORD,
        }
      : null;
  const callbackUrl = env.KINESCOPE_DRM_CALLBACK_URL ?? null;
  const webhookCredentials =
    env.KINESCOPE_WEBHOOK_LOGIN && env.KINESCOPE_WEBHOOK_PASSWORD
      ? {
          login: env.KINESCOPE_WEBHOOK_LOGIN,
          password: env.KINESCOPE_WEBHOOK_PASSWORD,
        }
      : null;
  return {
    apiToken: env.KINESCOPE_API_TOKEN,
    projectId: env.KINESCOPE_PROJECT_ID,
    liveProjectId: env.KINESCOPE_LIVE_PROJECT_ID ?? null,
    drmCallback:
      callbackUrl && drmAuthCredentials
        ? { url: callbackUrl, ...drmAuthCredentials }
        : null,
    drmAuthCredentials,
    drmJwtKey: env.KINESCOPE_DRM_JWT_KEY
      ? Buffer.from(env.KINESCOPE_DRM_JWT_KEY, "hex")
      : null,
    drmTokenTtlSec: env.KINESCOPE_DRM_TOKEN_TTL_SEC,
    liveDrmTokenTtlSec: env.KINESCOPE_LIVE_DRM_TOKEN_TTL_SEC,
    liveStateHoldMs: env.KINESCOPE_LIVE_STATE_HOLD_MS,
    webhookCredentials,
    // `loadEnv` already refused `apply` outside an explicit production.
    applyAccountSettings: env.KINESCOPE_ACCOUNT_SETTINGS === "apply",
    webhookUrl: callbackUrl
      ? callbackUrl.replace(/\/drm-auth$/, "/webhook")
      : null,
    production: !NON_PRODUCTION_ENVIRONMENTS.has(env.SENTRY_ENVIRONMENT),
    reconcileEveryMin: env.KINESCOPE_RECONCILE_EVERY_MIN,
    handoffGiveUpHours: env.KINESCOPE_HANDOFF_GIVE_UP_HOURS,
  };
}
