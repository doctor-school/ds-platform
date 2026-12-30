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
  type KinescopeWebhookInput,
} from "./kinescope.types.js";

/** The one account webhook event the API acts on (EARS-48). */
export const KINESCOPE_WEBHOOK_EVENTS = ["media.update.status"] as const;
export const KINESCOPE_WEBHOOK_NAME = "ds-platform";

/**
 * 024 EARS-53 (024-design §10.5) — what an environment configures in
 * Kinescope at boot, idempotently:
 * - with a public callback URL, its OWN project's DRM callback
 *   (`PUT /v1/drm/auth/{KINESCOPE_PROJECT_ID}`, strict) — never the
 *   workspace-wide setting, which the client has no method for; the same
 *   callback goes to its live project where it has one (007 EARS-34);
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
    void this.apply();
  }

  /** Each setting on its own: a failed one is logged and skips no other. */
  async apply(): Promise<{
    drmCallback: boolean;
    liveDrmCallback: boolean;
    webhook: boolean;
  }> {
    const config = this.config;
    const api = this.api;
    if (!config || !api) {
      return { drmCallback: false, liveDrmCallback: false, webhook: false };
    }
    const callback = config.drmCallback && {
      url: config.drmCallback.url,
      username: config.drmCallback.login,
      password: config.drmCallback.password,
    };
    const [drmCallback, liveDrmCallback, webhook] = await Promise.all([
      callback !== null &&
        this.step("project DRM callback", () =>
          api.putProjectDrmAuth(callback),
        ),
      callback !== null &&
        config.liveProjectId !== null &&
        this.step("live project DRM callback", () =>
          api.putLiveProjectDrmAuth(callback),
        ),
      config.applyAccountSettings &&
        config.webhookUrl !== null &&
        config.webhookCredentials !== null &&
        this.step("account webhook", () =>
          this.applyWebhook(api, {
            name: KINESCOPE_WEBHOOK_NAME,
            endpoint: config.webhookUrl!,
            login: config.webhookCredentials!.login,
            password: config.webhookCredentials!.password,
            events: KINESCOPE_WEBHOOK_EVENTS,
          }),
        ),
    ]);
    return { drmCallback, liveDrmCallback, webhook };
  }

  private async step(name: string, run: () => Promise<void>): Promise<boolean> {
    try {
      await run();
      this.logger.log(`${name} applied`);
      return true;
    } catch (err) {
      this.logger.error(
        `${name} not applied: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }

  private async applyWebhook(
    api: KinescopeApi,
    input: KinescopeWebhookInput,
  ): Promise<void> {
    const existing = (await api.listWebhooks()).find(
      (w) => w.endpoint === input.endpoint || w.name === KINESCOPE_WEBHOOK_NAME,
    );
    if (existing) await api.updateWebhook(existing.id, input);
    else await api.createWebhook(input);
  }
}
