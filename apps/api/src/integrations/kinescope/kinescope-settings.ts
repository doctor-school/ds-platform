import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import {
  KINESCOPE_API,
  KINESCOPE_CONFIG,
  type KinescopeApi,
  type KinescopeConfig,
} from "./kinescope.types.js";

/** The one account webhook event the API acts on (EARS-48). */
export const KINESCOPE_WEBHOOK_EVENTS = ["media.update.status"] as const;
export const KINESCOPE_WEBHOOK_NAME = "ds-platform";

/**
 * 024 EARS-53 (024-design §10.5) — what an environment configures in
 * Kinescope at boot, idempotently:
 * - with a public callback URL, its OWN project's DRM callback
 *   (`PUT /v1/drm/auth/{KINESCOPE_PROJECT_ID}`, strict) — never the
 *   workspace-wide setting, which the client has no method for;
 * - only production with `KINESCOPE_ACCOUNT_SETTINGS=apply` (the env schema
 *   refuses `apply` elsewhere), the account-wide webhook of
 *   `media.update.status` to its own `/v1/integrations/kinescope/webhook`.
 * A failure is logged and never fails the boot; the next release re-applies.
 */
@Injectable()
export class KinescopeSettings implements OnApplicationBootstrap {
  private readonly logger = new Logger("KinescopeSettings");

  constructor(
    @Inject(KINESCOPE_CONFIG) private readonly config: KinescopeConfig | null,
    @Inject(KINESCOPE_API) private readonly api: KinescopeApi | null,
  ) {}

  onApplicationBootstrap(): void {
    void this.apply().catch((err: unknown) =>
      this.logger.error(
        `Kinescope settings not applied: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  }

  async apply(): Promise<{ drmCallback: boolean; webhook: boolean }> {
    const config = this.config;
    const api = this.api;
    if (!config || !api) return { drmCallback: false, webhook: false };
    let drmCallback = false;
    if (config.drmCallback) {
      await api.putProjectDrmAuth({
        url: config.drmCallback.url,
        username: config.drmCallback.login,
        password: config.drmCallback.password,
      });
      drmCallback = true;
      this.logger.log("project DRM callback applied");
    }
    let webhook = false;
    if (
      config.applyAccountSettings &&
      config.webhookUrl &&
      config.webhookCredentials
    ) {
      const input = {
        name: KINESCOPE_WEBHOOK_NAME,
        endpoint: config.webhookUrl,
        login: config.webhookCredentials.login,
        password: config.webhookCredentials.password,
        events: KINESCOPE_WEBHOOK_EVENTS,
      };
      const existing = (await api.listWebhooks()).find(
        (w) =>
          w.endpoint === config.webhookUrl || w.name === KINESCOPE_WEBHOOK_NAME,
      );
      if (existing) await api.updateWebhook(existing.id, input);
      else await api.createWebhook(input);
      webhook = true;
      this.logger.log("account webhook applied");
    }
    return { drmCallback, webhook };
  }
}
