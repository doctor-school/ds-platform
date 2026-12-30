import { Module } from "@nestjs/common";
import { loadEnv } from "../../config/env.schema.js";
import { KinescopeApiClient } from "./kinescope-api.client.js";
import { kinescopeConfigFromEnv } from "./kinescope.config.js";
import { KinescopeLiveState } from "./kinescope-live-state.js";
import { KinescopeSettings } from "./kinescope-settings.js";
import {
  KINESCOPE_API,
  KINESCOPE_CONFIG,
  type KinescopeApi,
  type KinescopeConfig,
} from "./kinescope.types.js";

/**
 * 024 §10 (ADR-0011 channel #13) — the Kinescope config, the typed client and
 * the boot-time settings apply. With the token or the project unset both
 * bind `null` and the integration is off. The ingress controller and the
 * video services live with their consumer, the learning module.
 */
@Module({
  providers: [
    {
      provide: KINESCOPE_CONFIG,
      useFactory: () => kinescopeConfigFromEnv(loadEnv()),
    },
    {
      provide: KINESCOPE_API,
      inject: [KINESCOPE_CONFIG],
      useFactory: (config: KinescopeConfig | null): KinescopeApi | null =>
        config
          ? new KinescopeApiClient(config.apiToken, config.projectId, {
              liveProjectId: config.liveProjectId,
            })
          : null,
    },
    KinescopeSettings,
    KinescopeLiveState,
  ],
  exports: [KINESCOPE_CONFIG, KINESCOPE_API, KinescopeLiveState],
})
export class KinescopeModule {}
