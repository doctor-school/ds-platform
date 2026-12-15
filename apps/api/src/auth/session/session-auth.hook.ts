import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { MirrorSelfHealService } from "../mirror-self-heal.service.js";
import { isAdminRoute } from "../admin-session/admin-session.cookie.js";
import { SessionService } from "./session.service.js";
import {
  computeFingerprint,
  parseCookies,
  SESSION_COOKIE_NAME,
} from "./session.cookie.js";

/** The authenticated subject the hook attaches to the request (read by `AuthzGuard`). */
export interface RequestSubject {
  sub: string;
  roles: string[];
  mfa: boolean;
}

/** The request surface the hook reads — headers, url + Fastify-resolved client IP. */
interface HookRequest {
  headers: Record<string, string | string[] | undefined>;
  url: string;
  ip?: string;
  user?: RequestSubject;
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Resolve the authenticated subject for a request from its `__Host-` session
 * cookie (design §3, EARS-8) — extracted as a pure async function so it is
 * unit-testable without Fastify. Returns `undefined` (request stays
 * unauthenticated) when there is no cookie, no live session, or the request's
 * re-derived fingerprint diverges from the one bound at login — a stolen cookie
 * replayed from another device/network does not authenticate.
 */
export async function resolveSubject(
  session: SessionService,
  req: Pick<HookRequest, "headers" | "ip">,
): Promise<RequestSubject | undefined> {
  const sid = parseCookies(headerValue(req.headers.cookie))[
    SESSION_COOKIE_NAME
  ];
  if (!sid) return undefined;

  const record = await session.getBySid(sid);
  if (!record) return undefined;

  const fingerprint = computeFingerprint({
    userAgent: headerValue(req.headers["user-agent"]),
    ip: req.ip,
    acceptLanguage: headerValue(req.headers["accept-language"]),
  });
  if (fingerprint !== record.fingerprint) return undefined;

  return { sub: record.sub, roles: record.roles, mfa: record.mfa };
}

/**
 * Populates the request subject the {@link AuthzGuard} reads — the seam left open
 * in `authz.guard.ts` ("populating the request subject is the 003 BFF work, F2").
 *
 * It registers a Fastify `onRequest` hook rather than a Nest middleware on
 * purpose: with the Fastify adapter, Nest middleware receives the *raw* Node
 * request, so a `user` set there is invisible to the guard, which reads the
 * *Fastify* request. A Fastify `onRequest` hook decorates that same Fastify
 * request and always runs before Nest's guard phase, so the subject is present
 * by the time the guard evaluates `access: "authenticated"`. Authentication
 * fails open to "no subject" (never throws): the fail-closed decision stays in
 * the guard, which denies a protected route when no subject is present.
 */
@Injectable()
export class SessionAuthHook implements OnApplicationBootstrap {
  private readonly logger = new Logger(SessionAuthHook.name);

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly session: SessionService,
    private readonly selfHeal: MirrorSelfHealService,
  ) {}

  onApplicationBootstrap(): void {
    // `HttpAdapterHost` is absent when the app is booted as a bare context (no
    // HTTP server) — e.g. the endpoint-authz lint gate. No server ⇒ no requests
    // to authenticate, so quietly skip rather than crash the boot.
    const fastify = this.adapterHost?.httpAdapter?.getInstance() as
      { addHook?: (event: string, fn: unknown) => void } | undefined;
    if (!fastify?.addHook) {
      this.logger.warn(
        "no Fastify instance — session auth hook not registered",
      );
      return;
    }

    fastify.addHook("onRequest", async (req: HookRequest) => {
      // 011 EARS-2 — the portal tier stops at the admin route namespace. The
      // admin tier authenticates through `AdminSessionAuthHook` and
      // `__Host-ds_admin_session` ONLY; letting this hook populate a subject
      // from the portal cookie on an admin route is precisely the wave-1
      // weakness ADR-0004 design §3.2 recorded and 011 exists to close. The two
      // hooks are disjoint by route, so neither can fall back to the other's
      // cookie.
      if (isAdminRoute(req.url)) return;

      const subject = await resolveSubject(this.session, req);
      if (subject) {
        req.user = subject;
        // EARS-26 (#709): an authenticated subject whose `users` mirror row is
        // absent (the account sync has not reached it yet, or a row lost while the IdP session stays
        // alive) is lazily re-materialized BEFORE the handler runs, so a
        // mirror-backed read serves instead of feeding the generic-401 →
        // `/login` → `/account` carousel. Awaited: the heal must land before
        // the handler resolves the sub. Never throws (fail-soft inside).
        await this.selfHeal.ensureMirrored(subject.sub, subject.roles);
      }
    });
  }
}
