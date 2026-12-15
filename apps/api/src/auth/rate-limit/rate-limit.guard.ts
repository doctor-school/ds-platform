import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AUTH_AUDIT, type AuthAuditLog } from "../session/auth-audit.types.js";
import { RateLimitService } from "./rate-limit.service.js";
import {
  RATE_LIMITED_KEY,
  RATE_LIMIT_RECEIPT_KEY,
  THROTTLED_PASSWORD_LOGIN_KEY,
  type PasswordLoginTier,
  type RateLimitReceipt,
  type RateLimitRefusal,
  type RateLimitedMarker,
} from "./rate-limit.types.js";

/** One generic throttled message — names no threshold, no account (EARS-13/16). */
export const GENERIC_THROTTLED = "too many requests, please try again later";

/** Header carrying the edge-resolved ASN (lower-cased by Fastify); absent in dev. */
const ASN_HEADER = "x-asn";

/** Minimal request shape the guard reads (Fastify populates `ip`). */
interface GuardRequest {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: Record<string, unknown>;
  [RATE_LIMIT_RECEIPT_KEY]?: RateLimitReceipt;
}

/** The reply surface the guard writes a header on (Fastify's `reply.header`). */
export interface GuardResponse {
  header(name: string, value: string): unknown;
}

/**
 * The one throttled answer (003 EARS-13/16): a generic `429` naming no
 * threshold and no account; only a refusal by the client-address window
 * carries `Retry-After` until that window resets. Shared by the guard and a
 * handler that must read its own request before choosing the bucket (the
 * sign-in-host entry, 003 EARS-63 (f)).
 */
export function refuseThrottled(
  refusal: RateLimitRefusal,
  response: GuardResponse,
): never {
  if (refusal.window === "ip") {
    const seconds = Math.max(
      1,
      Math.ceil((refusal.resetAtMs - refusal.atMs) / 1000),
    );
    response.header("Retry-After", String(seconds));
  }
  throw new HttpException(GENERIC_THROTTLED, HttpStatus.TOO_MANY_REQUESTS);
}

/**
 * Global EARS-13 rate-limit gate (ADR-0001 §7).
 *
 * Runs on every route but **only acts on handlers marked `@RateLimited`** (an
 * unmarked handler returns `true` immediately, so the guard is additive and
 * touches no other call site — the same pattern as `BotProtectionGuard`). For a
 * marked handler it derives the per-user key (the submitted identifier), the
 * per-IP key, and the per-ASN key, then asks {@link RateLimitService}. A refusal
 * is a generic `429` that names no identifier-keyed dimension and does not reveal
 * whether the account exists (EARS-16); a refusal by the per-IP window carries
 * `Retry-After` until that window resets (003 EARS-13).
 *
 * When the marker carries a scope tag (`@RateLimited("<tag>")`, #1646) the
 * source-address windows are partitioned under it, so that handler's traffic
 * cannot exhaust the auth surface's shared budget. The argument-less form is
 * unchanged: no tag, no partition. A `{ door: "sending" }` marker (#2684) keys
 * only the per-IP window under the sending doors' bucket.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    @Inject(RateLimitService) private readonly limiter: RateLimitService,
    @Inject(Reflector) private readonly reflector: Reflector = new Reflector(),
    @Inject(AUTH_AUDIT) private readonly audit: AuthAuditLog,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const marked = this.reflector.getAllAndOverride<
      RateLimitedMarker | undefined
    >(RATE_LIMITED_KEY, [context.getHandler(), context.getClass()]);
    if (!marked) return true;

    const request = context.switchToHttp().getRequest<GuardRequest>();
    const identifier = this.extractIdentifier(request);
    const decision = await this.limiter.consume({
      ip: request.ip ?? "",
      identifier,
      asn: this.extractAsn(request),
      // `true` (the argument-less 003 form, a verification door) leaves the
      // source-address windows keyed on the address alone (003 EARS-13). A string
      // marker is the handler's own bucket tag (#1646).
      scope: typeof marked === "string" ? marked : undefined,
      // `{ door }` (#2684): a sending door counts in its own per-IP window.
      door: typeof marked === "object" ? marked.door : undefined,
    });
    if (!decision.allowed) {
      const response = context.switchToHttp().getResponse<GuardResponse>();
      // 003 EARS-15: throttling replaces the password lockout — one audit row
      // per tripped per-user window, as the lock left one per lock.
      const { window, tripped } = decision.refusal;
      if (identifier !== undefined && window === "user" && tripped) {
        const tier = this.reflector.getAllAndOverride<
          PasswordLoginTier | true | undefined
        >(THROTTLED_PASSWORD_LOGIN_KEY, [
          context.getHandler(),
          context.getClass(),
        ]);
        if (tier === "admin") {
          await this.audit.record({
            type: "AdminPrimaryAuthFailed",
            identifier,
            sub: null,
            reason: "throttled",
          });
        } else if (tier) {
          await this.audit.record({
            type: "LoginFailed",
            identifier,
            reason: "throttled",
          });
        }
      }
      refuseThrottled(decision.refusal, response);
    }
    // EARS-13 (#2684): a succeeding verification refunds the unit taken here,
    // so the handler must know which per-IP window that unit came from.
    request[RATE_LIMIT_RECEIPT_KEY] = decision.receipt;
    return true;
  }

  /** The submitted identifier the per-user window keys on (login/reset/otp use `identifier`; register uses `email`/`phone`). */
  private extractIdentifier(request: GuardRequest): string | undefined {
    const body = request.body ?? {};
    const candidate = body["identifier"] ?? body["email"] ?? body["phone"];
    return typeof candidate === "string" && candidate ? candidate : undefined;
  }

  private extractAsn(request: GuardRequest): string | undefined {
    const raw = request.headers?.[ASN_HEADER];
    const asn = Array.isArray(raw) ? raw[0] : raw;
    return asn && asn.length > 0 ? asn : undefined;
  }
}
