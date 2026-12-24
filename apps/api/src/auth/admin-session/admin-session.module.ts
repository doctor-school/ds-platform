import { Logger, Module } from "@nestjs/common";
import { APP_GUARD, DiscoveryModule } from "@nestjs/core";
import { EventGrantPolicy } from "../../authz/event-grant.policy.js";
import { StepUpRoutes } from "../../authz/step-up-routes.js";
import { Redis } from "ioredis";
import { REDIS_CLIENT_OPTIONS } from "../../outside-call/redis-options.js";
import { loadEnv } from "../../config/env.schema.js";
import { MailerModule } from "../../mailer/mailer.module.js";
import { IdpModule } from "../idp/idp.module.js";
import { RateLimitModule } from "../rate-limit/rate-limit.module.js";
import { SessionModule } from "../session/session.module.js";
import { MfaLockoutService } from "./mfa-lockout.service.js";
import {
  ADMIN_SESSION_STORE,
  PENDING_AUTH_STORE,
  type AdminSessionStore,
  type PendingAuthStore,
} from "./admin-session.types.js";
import {
  InMemoryAdminSessionStore,
  InMemoryPendingAuthStore,
} from "./admin-session-store.fake.js";
import {
  RedisAdminSessionStore,
  RedisPendingAuthStore,
} from "./admin-session-store.redis.js";
import { AdminSessionService } from "./admin-session.service.js";
import { AdminSessionSubjectRevocation } from "./admin-session-subject-revocation.js";
import { AdminSessionAuthHook } from "./admin-session-auth.hook.js";
import { AdminAuthorityGuard } from "./admin-authority.guard.js";
import { AdminAuthController } from "./admin-auth.controller.js";
import { AdminUsersController } from "./admin-users.controller.js";

/**
 * Wires the 011 admin session tier (EARS-1, EARS-2, EARS-3, EARS-10).
 *
 * - binds both admin-tier stores to their Redis adapters when `REDIS_URL` is
 *   configured (the production binding, ADR-0001 §6 / EARS-10), else the
 *   in-memory fakes — the single place the backend is chosen, mirroring
 *   {@link SessionModule};
 * - provides {@link AdminSessionService}, the one place primary auth is turned
 *   into a pending authentication and a satisfied factor into the dedicated
 *   cookie;
 * - registers {@link AdminSessionAuthHook}, the admin-tier request hook that is
 *   disjoint from the 003 portal hook by route namespace (EARS-2);
 * - reuses {@link SessionModule}'s exported `AUTH_AUDIT` binding rather than
 *   creating a second sink, so every 011 row lands in the same durable ledger
 *   through the same single mapper (EARS-9, design §8a).
 *
 * One Redis connection is created here rather than shared with `SessionModule`
 * because each module owns its own binding decision; both are `lazyConnect` with
 * an attached error listener, so a connection blip never surfaces as an
 * unhandled 'error' event.
 */
@Module({
  // `RateLimitModule` for the EARS-7 per-user ceiling the verify handlers consume
  // explicitly (their body carries no identifier, so the guard's decorator pass
  // cannot key it); `MailerModule` for the §7 lockout notification, which the BFF
  // owes because the TOTP-attempt lock is its own counter, not Zitadel's.
  imports: [
    IdpModule,
    SessionModule,
    RateLimitModule,
    MailerModule,
    DiscoveryModule,
  ],
  // `AdminUsersController` carries the EARS-13 factor-removal route, which acts
  // on ANOTHER admin's account and therefore lives under `/v1/admin/users/:id`
  // rather than the caller-scoped `/v1/admin/auth` namespace.
  controllers: [AdminAuthController, AdminUsersController],
  providers: [
    // 044 EARS-38: `GET /v1/admin/auth/session` projects the principal's event
    // bindings (stateless; reads `event_role_grants` via the @Global DRIZZLE_DB).
    EventGrantPolicy,
    // 047 EARS-8: the `stepUp` route set `mfa/reverify` validates against.
    StepUpRoutes,
    {
      provide: ADMIN_SESSION_STORE,
      // The session store consumes pending records when it mints a session
      // (047 EARS-7), so the in-memory binding shares the pending store's
      // instance; the Redis binding shares the keyspace.
      inject: [PENDING_AUTH_STORE],
      useFactory: (pending: PendingAuthStore): AdminSessionStore => {
        const env = loadEnv();
        if (!env.REDIS_URL) {
          if (!(pending instanceof InMemoryPendingAuthStore)) {
            throw new Error(
              "in-memory admin session store needs the in-memory pending store",
            );
          }
          return new InMemoryAdminSessionStore(pending);
        }
        return new RedisAdminSessionStore(adminRedis(env.REDIS_URL));
      },
    },
    {
      provide: PENDING_AUTH_STORE,
      useFactory: (): PendingAuthStore => {
        const env = loadEnv();
        if (!env.REDIS_URL) return new InMemoryPendingAuthStore();
        return new RedisPendingAuthStore(adminRedis(env.REDIS_URL));
      },
    },
    AdminSessionService,
    // 003 EARS-12: every «revoke every session of this subject» path ends the
    // admin tier too.
    AdminSessionSubjectRevocation,
    AdminSessionAuthHook,
    MfaLockoutService,
    // #1304: a SECOND global guard beside `AuthzGuard`. It lives in this module
    // rather than in `AuthzModule` because it needs `AdminSessionService` (the
    // session record carries the wrapped Zitadel session id and the elevation
    // timestamp), and pulling the admin-session tier into the authz module to
    // register a guard would invert the dependency — authz classifies routes, it
    // does not know about the 011 session store. Registering an APP_GUARD from a
    // feature module is the documented Nest pattern and applies app-wide, which
    // is exactly the property the "no handler can bypass" AC needs.
    { provide: APP_GUARD, useClass: AdminAuthorityGuard },
  ],
  exports: [AdminSessionService, MfaLockoutService],
})
export class AdminSessionModule {}

/** A lazily-connecting Redis client with the shared error-logging discipline. */
function adminRedis(url: string): Redis {
  const redis = new Redis(url, REDIS_CLIENT_OPTIONS);
  const logger = new Logger("AdminSessionStore");
  redis.on("error", (e: Error) =>
    logger.error(`redis connection error: ${e.message}`),
  );
  return redis;
}
