import {
  Inject,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { Redis } from "ioredis";
import type { DrizzleHandle } from "@ds/db";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { REDIS_CLIENT_OPTIONS } from "../outside-call/redis-options.js";
import { loadEnv, type ApiEnv } from "../config/env.schema.js";
import { FEATURE_FLAGS } from "../feature-flags/feature-flags.tokens.js";
import {
  FLAG_EMAIL_DELIVERY_REAL,
  type FeatureFlags,
} from "../feature-flags/feature-flags.types.js";
import { MAILER, type Mailer } from "./mailer.types.js";
import {
  DrizzleMessageLog,
  MESSAGE_LOG,
  type MessageLog,
} from "./message-log.js";
import {
  MAILER_READINESS,
  MailerReadinessMonitor,
  type ChannelReadiness,
} from "./mailer-readiness.js";
import {
  assertMailerConfiguration,
  SmtpMailer,
  type SmtpMailerConfig,
  type SmtpTransportConfig,
} from "./smtp-mailer.js";
import {
  SYNTHETIC_SUPPRESSION,
  SyntheticSuppression,
} from "./synthetic-suppression.js";
import {
  InMemoryRegisterNoticeThrottle,
  RedisRegisterNoticeThrottle,
  REGISTER_NOTICE_THROTTLE,
  type RegisterNoticeThrottle,
  type ThrottleRedisLike,
} from "./register-notice-throttle.js";

/** Mirrors the audit ledger's fail-closed / VITEST-fallback pepper rule (#141). */
const TEST_FALLBACK_PEPPER = "test-only-insecure-audit-identifier-pepper";

/**
 * Resolve the throttle HMAC pepper. Reuses {@link AUDIT_IDENTIFIER_PEPPER} so the
 * `register-notice:<HMAC>` key is non-reversible (#141); under VITEST a fixed
 * test pepper keeps the suite runnable without provisioning a secret. Unlike the
 * audit ledger this does NOT fail closed when unset in a non-test runtime: an
 * absent pepper only means the throttle key uses an empty-string pepper.
 * SMTP configuration is validated separately when the selected transport sends.
 */
function resolvePepper(): string {
  const pepper = loadEnv().AUDIT_IDENTIFIER_PEPPER;
  if (pepper) return pepper;
  if (process.env.VITEST) return TEST_FALLBACK_PEPPER;
  return "";
}

/** How long a stop waits for the message-log rows still in memory. */
const MESSAGE_LOG_FLUSH_MS = 2_000;

/** Preserve raw shared config; SmtpMailer validates it when real mode is selected. */
function resolveRealTransport(env: ApiEnv): SmtpTransportConfig | undefined {
  const raw = env.IDP_SMTP_REAL_HOST;

  return {
    provider: env.IDP_SMTP_REAL_PROVIDER,
    host: raw,
    port: env.IDP_SMTP_REAL_PORT,
    user: env.IDP_SMTP_REAL_USER,
    password: env.IDP_SMTP_REAL_PASSWORD,
    from: env.IDP_SMTP_REAL_SENDER_ADDRESS,
  };
}

/**
 * The BFF transactional-email channel (003 EARS-23, design §4) — distinct from
 * Zitadel's identity-credential emails. Provides:
 *
 * - {@link MAILER} → {@link SmtpMailer} over nodemailer, config-gated by
 *   `MAILER_SMTP_*` in intercept mode; missing selected config fails closed.
 *   The unit specs wire {@link FakeMailer} directly.
 * - {@link REGISTER_NOTICE_THROTTLE} → the Redis-backed per-address throttle when
 *   `REDIS_URL` is set (the production binding), else the in-memory fake — the
 *   single place the throttle backend is chosen, mirroring `SessionModule`.
 *
 * Both are exported so `AuthService` (AuthModule) consumes them.
 */
@Module({
  providers: [
    {
      // EARS-33 (design §14.8): the shared synthetic-send suppression seam, built
      // once from the boot env and consumed by BOTH the mailer (email) and the
      // AuthService SMS send point. Default OFF ⇒ inert.
      provide: SYNTHETIC_SUPPRESSION,
      useFactory: (): SyntheticSuppression => {
        const env = loadEnv();
        return new SyntheticSuppression({
          enabled: () => env.LOADTEST_SUPPRESS_SYNTHETIC,
          tags: {
            domain: env.LOADTEST_SYNTHETIC_DOMAIN,
            msisdnPrefix: env.LOADTEST_SYNTHETIC_MSISDN_PREFIX,
          },
        });
      },
    },
    {
      // ADR-0016 design §2.22: one row per message sent to a person, shared by
      // the mailer (e-mail) and the IdP adapter (the SMS codes Zitadel sends).
      provide: MESSAGE_LOG,
      inject: [DRIZZLE_DB],
      useFactory: (db: DrizzleHandle["db"]): DrizzleMessageLog =>
        new DrizzleMessageLog(db),
    },
    {
      provide: MAILER,
      // FEATURE_FLAGS is @Global (#185) ⇒ injectable here without re-importing
      // (mirror BotProtectionModule). The factory passes a LIVE `email-delivery-real`
      // read so a flag flip switches the notice transport with no restart (#209).
      inject: [FEATURE_FLAGS, SYNTHETIC_SUPPRESSION, MESSAGE_LOG],
      useFactory: (
        flags: FeatureFlags,
        synthetic: SyntheticSuppression,
        messageLog: MessageLog,
      ): Mailer => {
        const env = loadEnv();
        const config: SmtpMailerConfig = {
          synthetic,
          messageLog,
          intercept: {
            host: env.MAILER_SMTP_HOST,
            port: env.MAILER_SMTP_PORT,
            user: env.MAILER_SMTP_USER,
            password: env.MAILER_SMTP_PASSWORD,
            from: env.MAILER_SMTP_FROM,
          },
          real: resolveRealTransport(env),
          // 003 EARS-31: each reserve joins only through its own switch;
          // credentials alone remain inert.
          fallback: {
            enabled: env.MAILER_FALLBACK_SMTP_ENABLED,
            provider: env.MAILER_FALLBACK_SMTP_PROVIDER,
            host: env.MAILER_FALLBACK_SMTP_HOST,
            port: env.MAILER_FALLBACK_SMTP_PORT,
            user: env.MAILER_FALLBACK_SMTP_USER,
            password: env.MAILER_FALLBACK_SMTP_PASSWORD,
            from: env.MAILER_FALLBACK_SMTP_SENDER_ADDRESS,
          },
          resend: {
            enabled: env.RESEND_ENABLED,
            apiKey: env.RESEND_API_KEY ?? "",
            from: env.IDP_SMTP_REAL_SENDER_ADDRESS,
          },
          // Live read on every send: Unleash overrides when reachable; the
          // EMAIL_DELIVERY_MODE env default is the boot default AND the
          // Unleash-unreachable fallback (same contract as DeliveryReconcileService).
          isEnabled: () =>
            flags.isEnabled(
              FLAG_EMAIL_DELIVERY_REAL,
              env.EMAIL_DELIVERY_MODE === "real",
            ),
        };
        // 003 EARS-31: invalid configuration fails startup loudly.
        assertMailerConfiguration(config, config.isEnabled());
        return new SmtpMailer(config);
      },
    },
    {
      // 003 EARS-46: readiness is owned here; delivery-reconcile only reports it.
      provide: MAILER_READINESS,
      inject: [MAILER],
      useFactory: (mailer: Mailer): MailerReadinessMonitor => {
        const probing = mailer as Partial<
          Pick<SmtpMailer, "probeReadiness" | "readinessStatement">
        >;
        const initial: ChannelReadiness[] =
          probing.readinessStatement?.() ?? [];
        return new MailerReadinessMonitor(
          () => probing.probeReadiness?.() ?? Promise.resolve(initial),
          initial,
        );
      },
    },
    {
      provide: REGISTER_NOTICE_THROTTLE,
      useFactory: (): RegisterNoticeThrottle => {
        const env = loadEnv();
        const pepper = resolvePepper();
        if (env.REDIS_URL) {
          const redis = new Redis(env.REDIS_URL, REDIS_CLIENT_OPTIONS);
          const logger = new Logger("RegisterNoticeThrottle");
          redis.on("error", (e: Error) =>
            logger.error(`redis connection error: ${e.message}`),
          );
          return new RedisRegisterNoticeThrottle(
            redis as unknown as ThrottleRedisLike,
            pepper,
          );
        }
        return new InMemoryRegisterNoticeThrottle(pepper);
      },
    },
  ],
  exports: [
    MAILER,
    MAILER_READINESS,
    MESSAGE_LOG,
    REGISTER_NOTICE_THROTTLE,
    SYNTHETIC_SUPPRESSION,
  ],
})
export class MailerModule implements OnApplicationBootstrap, OnModuleDestroy {
  constructor(
    @Inject(MAILER_READINESS)
    private readonly readiness: MailerReadinessMonitor,
    @Inject(FEATURE_FLAGS) private readonly flags: FeatureFlags,
    @Inject(MESSAGE_LOG) private readonly messageLog: DrizzleMessageLog,
  ) {}

  /** 003 EARS-46: probe at startup and on every real-email flag change. */
  onApplicationBootstrap(): void {
    this.readiness.start(this.flags);
  }

  /** The rows still waiting are written before the pool closes, within a bound. */
  async onModuleDestroy(): Promise<void> {
    this.readiness.stop();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.messageLog.flush(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, MESSAGE_LOG_FLUSH_MS);
      }),
    ]);
    clearTimeout(timer);
  }
}
