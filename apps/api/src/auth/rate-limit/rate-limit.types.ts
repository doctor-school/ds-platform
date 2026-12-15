/**
 * Auth rate-limit contract (EARS-13, ADR-0001 §7).
 *
 * The mandatory v1 security baseline rate-limits the auth surface per-user (the
 * submitted identifier), per-IP, and per-ASN. It is the request-rate sibling of
 * the EARS-14 SMS toll-fraud budget — same fixed-window counter shape — but
 * gates *every* decorated auth endpoint, not just SMS sends. A refusal is a
 * generic throttled response that names no threshold and no account, so it is
 * not an existence oracle (EARS-13/16).
 */

/**
 * The three EARS-13 ceilings. Per-user and per-IP are 15-minute windows; per-ASN
 * is hourly. Injected (not hard-coded) so a deployment can tighten them and the
 * e2e can drive the boundary without 20 real requests.
 */
/**
 * The three PLATFORM ceilings — the ones ops may override per environment
 * ({@link RATE_LIMIT_ENV_VARS}). Split out from {@link RateLimitThresholds} so
 * that "a ceiling an env var can move" stays exactly these three, whatever else
 * the thresholds object grows.
 */
export interface RateLimitCeilings {
  perUserPer15Min: number;
  perIpPer15Min: number;
  perAsnPerHour: number;
}

export interface RateLimitThresholds extends RateLimitCeilings {
  /**
   * Per-SCOPE replacement of {@link RateLimitCeilings.perIpPer15Min} (#2294).
   *
   * {@link RateLimitContext.scope} already partitions the source-address KEYS
   * into disjoint buckets; this is the one thing it did not carry — a bucket's
   * own CEILING. A surface whose legitimate traffic differs by an order of
   * magnitude from an auth door's (the public congress intake: one corporate
   * NAT submitting a whole department's sign-ups, 044 EARS-1) needs its own
   * number, and expressing that as a raised PLATFORM default would raise it for
   * the auth verification doors too (003 EARS-13) — the opposite of what the
   * scope exists for.
   *
   * A scope with no entry here falls back to the platform ceiling, so adding a
   * scope is never silently unlimited. The auth sending doors' bucket
   * ({@link AUTH_SENDING_DOOR_RATE_LIMIT_BUCKET}, #2684) declares its ceiling
   * here the same way; an unscoped verification request never reads this map.
   */
  scopedPerIpPer15Min: Readonly<Record<string, number>>;
}

/**
 * 044 EARS-1 (#2294) — the scope tag the public congress intake keys its
 * source-address windows under, so its traffic can neither exhaust the budget
 * the 003 auth doors share nor be exhausted by them.
 */
export const CONGRESS_SIGN_UP_RATE_LIMIT_SCOPE = "congress:sign-up";

/**
 * 044 EARS-1 / V-22 — the congress intake's own per-client-address ceiling:
 * 60 submissions per 15 minutes, three times the platform default.
 *
 * The number is sized for the legitimate shape of this surface rather than for
 * an auth door's: a congress landing page is shared inside hospitals and
 * departments, so many genuine participants submit from ONE public address
 * within minutes, while a single participant submits once. The platform default
 * of 20 stays exactly where it is (it bounds credential spraying, which this
 * surface cannot do — it holds no password).
 */
export const CONGRESS_SIGN_UP_PER_IP_15MIN = 60;

/**
 * 033 EARS-26 (#4816) — the clinical-case intake's own source-address bucket,
 * so the expert landing and the auth doors never spend each other's budget.
 */
export const CLINICAL_CASE_RATE_LIMIT_SCOPE = "applications:clinical-case";

/**
 * Its per-client-address ceiling, sized as the congress intake's: the same
 * shape of traffic, many doctors behind one hospital address, one form each.
 */
export const CLINICAL_CASE_PER_IP_15MIN = 60;

/**
 * EARS-13 (#2684) — the bucket tag the auth SENDING doors key their per-IP
 * window under: code request (`login/otp/request`), `register`, `verify/resend`,
 * the `password/reset` request and the sign-in hand-off redemption. Each of
 * those sends mail/SMS (or redeems a link that did) and keeps consuming its
 * per-IP unit; the VERIFICATION doors (password login, `login/otp`, `verify`,
 * `password/reset/complete`) stay on the bare-address window and give their own
 * unit back on success ({@link RateLimitService.refundIpUnit}), so that window
 * counts failed verifications.
 *
 * Only the per-IP key is partitioned by door — the per-ASN window is shared by
 * both doors, unchanged — so this is a door bucket, not a
 * {@link RateLimitContext.scope}.
 */
export const AUTH_SENDING_DOOR_RATE_LIMIT_BUCKET = "auth:sending";

/**
 * EARS-13 (#2684) — the sending doors' per-IP ceiling: 60 per 15 minutes, the
 * same sizing as the congress intake ({@link CONGRESS_SIGN_UP_PER_IP_15MIN}):
 * ~60 doctors behind one hospital / congress-hall address can each request a
 * code within 15 minutes. Per-user (10 / 15 min), captcha (EARS-17) and the SMS
 * budget (EARS-14) remain the per-target and anti-bot controls.
 */
export const AUTH_SENDING_DOOR_PER_IP_15MIN = 60;

/**
 * 003 EARS-62, ADR-0015 §4 req. 9 — the storefront callback's redeem keys its
 * per-IP window under its own bucket, on the client IP the storefront server
 * forwards (as the BFF rewrites do). It takes no identifier and runs once per
 * storefront callback, a silent one included (a silent callback also counts in
 * {@link STOREFRONT_SILENT_CHECK_RATE_LIMIT_SCOPE}).
 */
export const STOREFRONT_REDEEM_RATE_LIMIT_SCOPE = "oidc:redeem";

/**
 * The redeem's ceiling: 1200 per 15 minutes, the NAT sizing ADR-0015 §4 step 4
 * sets for the silent path ({@link STOREFRONT_SILENT_CHECK_PER_IP_15MIN}) — tens of browsers behind one
 * clinic or hospital address each mint a session on both storefronts after
 * every silent check; a code is useless without the server-held verifier and
 * the internal credential, so the bound is against flooding, not guessing.
 */
export const STOREFRONT_REDEEM_PER_IP_15MIN = 1200;

/**
 * 003 EARS-61, ADR-0015 §4 req. 9 — the storefront entries' interactive
 * transaction creation (sign-in, registration, reset) keys its per-IP window
 * under its own bucket, on the forwarded client IP. It takes no identifier;
 * the ceiling is the redeem's NAT sizing, since every redeem follows one
 * transaction. The silent-check start counts in
 * {@link STOREFRONT_SILENT_CHECK_RATE_LIMIT_SCOPE}, never here.
 */
export const STOREFRONT_ENTRY_RATE_LIMIT_SCOPE = "oidc:entry";
export const STOREFRONT_ENTRY_PER_IP_15MIN = 1200;

/**
 * 003 EARS-69, ADR-0015 §4 req. 9 — the sign-in host's form entry (`/login`,
 * `/register`, `/reset` opened with an auth request) keys its per-IP window
 * under its own bucket, on the client IP the sign-in host server forwards. It
 * takes no identifier, so a page view never spends the EARS-13 credential
 * budget. The ceiling is the storefront entry's NAT sizing
 * ({@link STOREFRONT_ENTRY_PER_IP_15MIN}): every interactive storefront entry
 * lands on one host form, and tens of browsers behind one clinic, hospital or
 * congress-hall address open it, never the password limiter's 20. Every
 * entry takes a unit here before any read; a storefront's `prompt=none` entry
 * then gives its per-IP unit back and counts in
 * {@link STOREFRONT_SILENT_CHECK_RATE_LIMIT_SCOPE} instead (003 EARS-63 (f)).
 */
export const SIGN_IN_HOST_ENTRY_RATE_LIMIT_SCOPE = "sign-in-host:entry";
export const SIGN_IN_HOST_ENTRY_PER_IP_15MIN = 1200;

/**
 * 003 EARS-63 (f), ADR-0015 §4 step 4 «Rate limits» / req. 9 — the silent
 * path's own per-IP bucket, separate from the password / code limiter and the
 * interactive entry: it counts each silent-check start, each sign-in-host
 * entry of a `prompt=none` auth request and each callback of a silent
 * transaction, keyed by the client IP the storefront or sign-in-host server
 * forwards. 1200 per 15 minutes is sized for a clinic or hospital NAT (tens of
 * browsers, three hits per check, one check per browser per 10-minute marker).
 * A tripped limit never reaches the person as an error: a limited start
 * renders the guest page, a limited sign-in-host entry finalises with
 * `login_required`, a limited silent callback redeems nothing and ends as on
 * `login_required`.
 */
export const STOREFRONT_SILENT_CHECK_RATE_LIMIT_SCOPE = "oidc:silent-check";
export const STOREFRONT_SILENT_CHECK_PER_IP_15MIN = 1200;

/**
 * 003 EARS-65, ADR-0015 §4 req. 9 — the OIDC Back-Channel Logout endpoint
 * keys its per-IP window under its own bucket. Its caller is Zitadel itself
 * (one address), posting one logout token per ended session per storefront
 * client, so «sign out on all devices» or a console bulk termination is a
 * burst from one IP: the ceiling is the storefront NAT sizing, never the
 * password limiter's 20. A token is useless without the issuer's signature,
 * so the bound is against flooding, not guessing.
 */
export const BACK_CHANNEL_LOGOUT_RATE_LIMIT_SCOPE = "oidc:back-channel-logout";
export const BACK_CHANNEL_LOGOUT_PER_IP_15MIN = 1200;

/**
 * ADR-0016 design §2.15, §2.16 (#4790) — the public type-ahead reads of the
 * settlement and the medical organisation reference books share one per-IP
 * bucket. 3000 per 15 minutes: a person types 10–40 requests into one form, and
 * dozens of people fill it in behind one hospital address. It bounds an
 * address, not a burst: `SearchSlots` caps how many searches run at once.
 */
export const REFERENCE_BOOK_SEARCH_RATE_LIMIT_SCOPE = "reference-book:search";
export const REFERENCE_BOOK_SEARCH_PER_IP_15MIN = 3000;

/**
 * EARS-13 defaults (ADR-0001 §7): per-user 10/15 min, per-IP 20/15 min (failed
 * verifications, #2684), sending-door per-IP 60/15 min (#2684), per-ASN
 * 100/h. The per-user ceiling was raised 5 → 10 (#222) so a legitimate
 * forgot-password → login recovery flow (a reset request, a few login typos, then
 * success) is not throttled mid-journey; a success additionally FORGIVES the
 * per-user window ({@link RateLimitService.reset}), so the counter never strands a
 * recovering user. The per-IP / per-ASN ceilings are unchanged (an attacker
 * spraying many identifiers from one origin / network still hits those).
 */
export const DEFAULT_RATE_LIMIT_THRESHOLDS: RateLimitThresholds = {
  perUserPer15Min: 10,
  perIpPer15Min: 20,
  perAsnPerHour: 100,
  scopedPerIpPer15Min: {
    [CONGRESS_SIGN_UP_RATE_LIMIT_SCOPE]: CONGRESS_SIGN_UP_PER_IP_15MIN,
    [CLINICAL_CASE_RATE_LIMIT_SCOPE]: CLINICAL_CASE_PER_IP_15MIN,
    [AUTH_SENDING_DOOR_RATE_LIMIT_BUCKET]: AUTH_SENDING_DOOR_PER_IP_15MIN,
    [STOREFRONT_REDEEM_RATE_LIMIT_SCOPE]: STOREFRONT_REDEEM_PER_IP_15MIN,
    [STOREFRONT_ENTRY_RATE_LIMIT_SCOPE]: STOREFRONT_ENTRY_PER_IP_15MIN,
    [SIGN_IN_HOST_ENTRY_RATE_LIMIT_SCOPE]: SIGN_IN_HOST_ENTRY_PER_IP_15MIN,
    [STOREFRONT_SILENT_CHECK_RATE_LIMIT_SCOPE]:
      STOREFRONT_SILENT_CHECK_PER_IP_15MIN,
    [BACK_CHANNEL_LOGOUT_RATE_LIMIT_SCOPE]: BACK_CHANNEL_LOGOUT_PER_IP_15MIN,
    [REFERENCE_BOOK_SEARCH_RATE_LIMIT_SCOPE]:
      REFERENCE_BOOK_SEARCH_PER_IP_15MIN,
  },
};

/** Monotonic-enough wall clock (ms). Injected so window resets are testable. */
export type Clock = () => number;

/**
 * The request dimensions one auth attempt is keyed by. `ip` is always present
 * (Fastify supplies it); `identifier` (the submitted email/phone) and `asn` (the
 * edge-supplied `x-asn`) are optional — when absent their window is skipped, so
 * the limiter degrades rather than refusing blindly (mirrors the SMS budget).
 *
 * `scope` (#1646) partitions the SOURCE-ADDRESS windows (per-IP, per-ASN) into a
 * named bucket. Absent — the shape every 003 auth endpoint uses — the source
 * address alone is the key (the sending doors' per-IP window under
 * {@link AUTH_SENDING_DOOR_RATE_LIMIT_BUCKET}, #2684), so the auth surface keeps
 * sharing one budget per door kind, which is the EARS-13 intent: an attacker
 * spraying identifiers across login, verify and reset-complete from one origin
 * must meet a single ceiling of failed attempts. A non-auth
 * consumer supplies its own tag instead, so its traffic can never exhaust the
 * key the auth endpoints consume, nor be exhausted by them. The per-user window
 * is never scoped: an identifier's budget is deliberately shared across the
 * endpoints that submit it (011 design §6).
 */
export interface RateLimitContext {
  ip: string;
  identifier?: string | undefined;
  asn?: string | undefined;
  scope?: string | undefined;
  /**
   * EARS-13 (#2684): which kind of auth door this attempt hit. Absent (or
   * `"verification"`) — the bare-address per-IP window, refunded on success by
   * the handler. `"sending"` — the per-IP window under
   * {@link AUTH_SENDING_DOOR_RATE_LIMIT_BUCKET}, never refunded. Ignored when a
   * `scope` is set (a scoped consumer already owns its bucket).
   */
  door?: RateLimitDoor | undefined;
}

/**
 * EARS-13 (#2684): proof of which per-IP window an allowed attempt took its
 * unit from. The guard leaves it on the request ({@link RATE_LIMIT_RECEIPT_KEY})
 * so a succeeding verification refunds that unit and no other — a window that
 * opened after the request was admitted holds none of its units.
 */
export interface RateLimitReceipt {
  ipWindowResetAtMs: number;
}

/**
 * 003 EARS-13 (#3379): the window that refused an attempt and when it rolls
 * over, read at `atMs` on the limiter's clock. Only `ip`, the client-address
 * window, has its reset exposed. `user` is identifier-keyed, so its timing stays
 * inside the API (003 EARS-16); `asn` is shared by a whole network, so its reset
 * reflects other clients' traffic and is not the caller's to act on.
 */
export interface RateLimitRefusal {
  window: "ip" | "user" | "asn";
  resetAtMs: number;
  atMs: number;
  /**
   * The first refusal of this live window — the window "tripped" (003 EARS-15:
   * one audit row and one notice per tripped per-user window, never one per
   * refused request).
   */
  tripped: boolean;
}

/** {@link RateLimitService.consume}'s answer: a receipt, or the refusing window. */
export type RateLimitDecision =
  | { allowed: true; receipt: RateLimitReceipt }
  | { allowed: false; refusal: RateLimitRefusal };

/** Request property the guard stores the {@link RateLimitReceipt} under. */
export const RATE_LIMIT_RECEIPT_KEY = "dsRateLimitReceipt";

/** EARS-13 (#2684): the two kinds of auth door the per-IP window splits by. */
export type RateLimitDoor = "verification" | "sending";

/** DI token for {@link RateLimitThresholds} (env-overridable in the module). */
export const RATE_LIMIT_THRESHOLDS = Symbol("RATE_LIMIT_THRESHOLDS");

/** DI token for the {@link Clock} (defaults to `Date.now`; a fake in tests). */
export const RATE_LIMIT_CLOCK = Symbol("RATE_LIMIT_CLOCK");

/** Nest metadata key the `@RateLimited` decorator writes and the guard reads. */
export const RATE_LIMITED_KEY = "ds:rate-limited";

/**
 * Nest metadata key `@PasswordLoginDoor` writes: the guard audits a refusal of
 * this handler as a throttled password login (003 EARS-15).
 */
export const THROTTLED_PASSWORD_LOGIN_KEY = "ds:throttled-password-login";

/** Which password login a `@PasswordLoginDoor` is: the 003 storefront/sign-in-host one, or the 011 admin primary auth. */
export type PasswordLoginTier = "user" | "admin";

/**
 * What `@RateLimited` writes into {@link RATE_LIMITED_KEY}: `true` for the
 * shared auth budget (a verification door), `{ door }` for an auth door that
 * declares its kind (#2684 — the sending doors), or a scope tag for a consumer
 * that must own its bucket (#1646). The guard only ever tests truthiness to decide
 * whether the handler is marked, so the two forms are interchangeable there.
 */
export type RateLimitedMarker = true | string | { door: RateLimitDoor };

/**
 * Scope tag for the storefront's public specialty-choice POST (#1646, audit D2
 * of #1639) — the first non-auth consumer of the EARS-13 limiter. Named as a
 * constant so the route and its tests key on one literal.
 */
export const SPECIALTY_CHOICE_RATE_LIMIT_SCOPE = "storefront:specialty-choice";

/**
 * Env var name per ceiling for the ops / load-test-window overrides (#1076,
 * prep for the #873 phase-2 auth-burst window). The DI token's doc comment has
 * always said "env-overridable in the module"; these names make that true
 * without changing the EARS-13 defaults or semantics. Each is optional and
 * independent: unset ⇒ that ceiling's default; a valid positive integer ⇒
 * overrides ONLY that field.
 */
export const RATE_LIMIT_ENV_VARS = {
  perUserPer15Min: "RATE_LIMIT_PER_USER_15MIN",
  perIpPer15Min: "RATE_LIMIT_PER_IP_15MIN",
  perAsnPerHour: "RATE_LIMIT_PER_ASN_1H",
} as const satisfies Record<keyof RateLimitCeilings, string>;

/** The three raw env values the {@link resolveRateLimitThresholds} factory reads. */
export type RateLimitEnv = {
  [K in (typeof RATE_LIMIT_ENV_VARS)[keyof typeof RATE_LIMIT_ENV_VARS]]?:
    string | undefined;
};

/** A rejected override: which env var, and the raw value that failed validation. */
export interface RateLimitOverrideRejection {
  envVar: string;
  rawValue: string;
}

/**
 * Resolve the effective EARS-13 thresholds by overlaying only the env vars that
 * hold a valid **positive integer** onto {@link DEFAULT_RATE_LIMIT_THRESHOLDS}
 * (#1076). The contract is deliberately fail-SAFE, not fail-closed:
 *
 * - unset / empty / whitespace ⇒ that ceiling keeps its default (no rejection);
 * - a valid positive integer ⇒ overrides ONLY that field;
 * - malformed / ≤0 / non-integer ⇒ the default for that field, reported via
 *   `onReject` (the module logs one loud warn naming the var + value).
 *
 * A fat-fingered load-test-window var can therefore only ever tighten or keep a
 * ceiling — never open an unlimited or disabled limiter, and never crash api
 * boot (which a coerced positive-int schema field would do on a typo). When all
 * three are unset the result is byte-identical to the defaults — a fresh object,
 * so the caller can never mutate the shared default.
 */
export function resolveRateLimitThresholds(
  env: RateLimitEnv,
  onReject: (rejection: RateLimitOverrideRejection) => void = () => {},
): RateLimitThresholds {
  const resolved: RateLimitThresholds = { ...DEFAULT_RATE_LIMIT_THRESHOLDS };
  for (const field of Object.keys(
    RATE_LIMIT_ENV_VARS,
  ) as (keyof RateLimitCeilings)[]) {
    const envVar = RATE_LIMIT_ENV_VARS[field];
    const rawValue = env[envVar];
    if (rawValue === undefined || rawValue.trim() === "") continue; // unset ⇒ default
    const parsed = Number(rawValue);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      onReject({ envVar, rawValue }); // malformed / ≤0 / non-integer ⇒ default
      continue;
    }
    resolved[field] = parsed;
    // #2684: the per-IP knob moves EVERY auth per-IP window — the verification
    // window above and the sending doors' own — so an ops / CI / load-test
    // window that lifts per-IP lifts both doors.
    if (field === "perIpPer15Min") {
      resolved.scopedPerIpPer15Min = {
        ...resolved.scopedPerIpPer15Min,
        [AUTH_SENDING_DOOR_RATE_LIMIT_BUCKET]: parsed,
      };
    }
  }
  return resolved;
}

/**
 * Scope tag for the 003 EARS-44 hand-off OWNERSHIP check (#2951) — the
 * read-only door the `/login` server render asks for a signed-in visitor. It
 * sends nothing and verifies no credential, so it consumes neither auth door's
 * window: a page view must never spend the budget EARS-13 keeps for code
 * requests or failed verifications. Its own per-address bucket still bounds
 * how fast one origin can probe references.
 */
export const LOGIN_HANDOFF_OWNERSHIP_RATE_LIMIT_SCOPE =
  "auth:handoff-ownership";
