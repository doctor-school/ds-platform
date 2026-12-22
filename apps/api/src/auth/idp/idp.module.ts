import { Global, Logger, Module } from "@nestjs/common";
import { Redis } from "ioredis";
import { REDIS_CLIENT_OPTIONS } from "../../outside-call/redis-options.js";
import { loadEnv } from "../../config/env.schema.js";
import { MailerModule } from "../../mailer/mailer.module.js";
import { MAILER } from "../../mailer/mailer.types.js";
import { MESSAGE_LOG } from "../../mailer/message-log.js";
import { createIdpClient } from "./idp.factory.js";
import { IDP_CLIENT } from "./idp.types.js";
import { InMemoryOtpChallengeStore } from "./otp-challenge-store.fake.js";
import { RedisOtpChallengeStore } from "./otp-challenge-store.redis.js";
import {
  OTP_CHALLENGE_STORE,
  type OtpChallengeStore,
} from "./otp-challenge-store.types.js";
import { DRIZZLE_DB } from "../../database/database.tokens.js";

/**
 * Binds the {@link IDP_CLIENT} port (design §2). {@link createIdpClient} chooses
 * the adapter: the real `ZitadelIdpClient` when both an issuer and a service
 * token are configured, otherwise the in-memory `FakeIdpClient`
 * (the dev-stand default — `IDP_CLIENT_SECRET` is empty, so no live IdP is
 * required to boot or to exercise the F1 cascade against a real Postgres).
 *
 * `@Global` so feature modules (003 F1/F2/F3/F5) inject the port without
 * re-importing — mirrors `BotProtectionModule`.
 */
@Global()
@Module({
  // #910/#1045 (EARS-29): the verify/reset send hops obtain the one-time code
  // via `returnCode` and deliver it through the shared BFF {@link MAILER} — the
  // adapter needs the mailer port, so the module imports the mailer module.
  imports: [MailerModule],
  providers: [
    {
      // #410: the cross-request OTP-challenge bridge (request*Otp →
      // loginWith*Otp are two distinct HTTP requests). Redis-backed when
      // `REDIS_URL` is configured so the two hops may land on DIFFERENT api
      // instances (scale-out); else the in-memory fake — the same single-place
      // backend choice (and the same lazyConnect + error-listener discipline)
      // as SESSION_STORE in SessionModule.
      provide: OTP_CHALLENGE_STORE,
      useFactory: (): OtpChallengeStore => {
        const env = loadEnv();
        if (env.REDIS_URL) {
          // lazyConnect so the BFF boots even if Redis is briefly unreachable
          // (it connects on the first challenge write); the error listener
          // keeps a connection blip from surfacing as an unhandled 'error'.
          const redis = new Redis(env.REDIS_URL, REDIS_CLIENT_OPTIONS);
          const logger = new Logger("RedisOtpChallengeStore");
          redis.on("error", (e: Error) =>
            logger.error(`redis connection error: ${e.message}`),
          );
          return new RedisOtpChallengeStore(redis);
        }
        return new InMemoryOtpChallengeStore();
      },
    },
    {
      provide: IDP_CLIENT,
      useFactory: createIdpClient,
      inject: [OTP_CHALLENGE_STORE, MAILER, DRIZZLE_DB, MESSAGE_LOG],
    },
  ],
  exports: [IDP_CLIENT],
})
export class IdpModule {}
