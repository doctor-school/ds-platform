/**
 * 014 EARS-6 — the PLATFORM-WIDE return-to-origin guard (014 design §6).
 *
 * The owner's rule (2026-08-17) is broader than any one feature: whenever content
 * sits behind a login, the visitor who authenticates from that gate is landed
 * back on the exact page they were trying to consume. 014 design §6 implements
 * that rule ONCE, as a portal-auth mechanism, and 014's own gated surfaces are
 * its first consumer; this module is the framework-agnostic SSOT (ADR-0002 §3)
 * for the only question the mechanism must never get wrong — is this carried
 * target safe to navigate to?
 *
 * Relationship to the 005 registration-intent guard (`registration-intent.ts`):
 * that guard is deliberately narrower — it admits ONLY `/webinars/<slug>`, because
 * a value it accepts also fires `RegisterForEvent` for that slug. It keeps that
 * job. This module is the platform-wide SUPERSET used for every OTHER gated
 * surface, and by construction accepts everything the narrow guard accepts, so the
 * platform never runs two competing redirect policies (pinned by
 * `apps/api/test/auth/return-target.e2e-spec.ts`, EARS-6.7).
 *
 * The accept side is narrow on purpose: an absolute URL, a protocol-relative
 * `//host`, a backslash-escaped variant and a path escaping the app are each
 * DROPPED in favour of the surface's default landing. The mechanism must never
 * become an open redirect.
 */

/**
 * The longest carried target the guard will consider. A return target is a page
 * path on this origin; anything past this is not a real route but a payload, and
 * is rejected before any decoding work happens.
 */
export const MAX_RETURN_TARGET_LENGTH = 512;

/**
 * 014 EARS-6 amendment 2026-09-30 (#2487) — the ONE query the guard keeps: the
 * land-only marker of an эфир return (`registration-intent.ts`
 * `formatLandOnlyReturnTarget`). A carried event page means «register me on the
 * way back»; the same page followed by exactly `?intent=land` means «bring me
 * back, register nothing» (the shell header's sign-in). The marker is a fixed
 * literal, never attacker-authored page state, so keeping it re-opens no
 * redirect chaining; any other query — or the marker next to anything else — is
 * dropped as before, and with it the marker.
 */
export const LAND_ONLY_RETURN_QUERY = "intent=land";

/**
 * 020 LD-9 / EARS-5 — the hybrid event page's active tab (`?mode=…`, 020
 * LD-4), the second and last query the guard keeps. A doctor who registers
 * from the «онлайн» tab must land back on it, so the carried page keeps its
 * tab through parking and completion. Like the land-only marker it is a CLOSED
 * value — exactly one of these literals, compared raw (never decoded) — so it
 * can carry no attacker-authored state either.
 */
export const RETURN_TARGET_MODES = ["offline", "online"] as const;

/** The hybrid tab a return target may carry. */
export type ReturnTargetMode = (typeof RETURN_TARGET_MODES)[number];

/**
 * 023 EARS-7 — the school screen's interest-capture marker, the third closed
 * query the guard keeps: a guest who uses the «скоро» school's interest capture
 * registers (021) and lands back on the school with this marker, and the
 * school screen completes the same capture. A fixed literal like the land-only
 * marker, so it carries no attacker-authored state.
 */
export const SCHOOL_INTEREST_RETURN_QUERY = "capture=interest";

/**
 * The kept query of a return target, canonical: `mode=…` first, the interest
 * marker next, the land-only marker last — or `""` when the raw query is not
 * exactly a combination of the three allowlisted params, each at most once. Anything else (an unknown key, a
 * value outside the allowlist, a repeat, an empty pair) drops the WHOLE query,
 * the marker included, exactly as before the tab was admitted.
 */
export function canonicalReturnTargetQuery(rawQuery: string): string {
  if (rawQuery.length === 0) return "";
  let mode: ReturnTargetMode | null = null;
  let landOnly = false;
  let capture = false;
  for (const pair of rawQuery.split("&")) {
    if (pair === LAND_ONLY_RETURN_QUERY && !landOnly) {
      landOnly = true;
      continue;
    }
    if (pair === SCHOOL_INTEREST_RETURN_QUERY && !capture) {
      capture = true;
      continue;
    }
    const value = pair.startsWith("mode=") ? pair.slice("mode=".length) : null;
    if (
      value !== null &&
      mode === null &&
      (RETURN_TARGET_MODES as readonly string[]).includes(value)
    ) {
      mode = value as ReturnTargetMode;
      continue;
    }
    return "";
  }
  return [
    mode === null ? null : `mode=${mode}`,
    capture ? SCHOOL_INTEREST_RETURN_QUERY : null,
    landOnly ? LAND_ONLY_RETURN_QUERY : null,
  ]
    .filter((part): part is string => part !== null)
    .join("&");
}

/**
 * Characters that never belong in a same-origin path and are classic redirect
 * bypasses: any C0 control character or space (a raw tab/newline is stripped by
 * browsers when parsing a URL, so a `/<TAB>/evil` can re-form as `//evil`), DEL,
 * and the backslash (browsers may read `/\evil` as `//evil`). Their presence
 * anywhere in the value rejects the WHOLE value rather than being sanitised away
 * — a sanitising guard is exactly how bypasses are found.
 *
 * Written as a scan rather than a regular expression on purpose: the character
 * class would have to embed literal control characters in this source file.
 */
function hasUnsafeChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
    if (value[i] === "\\") return true;
  }
  return false;
}

/**
 * Parse a raw carried `returnTo` into the canonical same-origin path to land on,
 * or `null` when it is not safe to follow. `null` is not an error — it is the
 * instruction to use the surface's default landing instead (014 design §6: a
 * default, never an override of a present valid target).
 *
 * Accepted: an absolute-path reference on this origin — a leading `/`, no scheme,
 * no authority, no traversal, no empty inner segment. Percent-encoded segments are
 * decoded ONCE for validation and the ORIGINAL encoding is preserved in the
 * returned value, so a legitimately encoded slug survives the round-trip intact.
 *
 * Rejected (→ `null`): a non-string, an empty or over-long value; an absolute URL
 * (`https://evil`, `javascript:`, `data:`); a protocol-relative `//host`; any
 * backslash, control character or space; a path escaping the app (`..`, `.`,
 * including their percent-encoded forms); an empty inner segment that re-forms
 * `//`; and a malformed percent-escape.
 *
 * The returned target carries NO fragment and NO query but the two closed
 * params {@link canonicalReturnTargetQuery} admits: the fixed
 * {@link LAND_ONLY_RETURN_QUERY} marker and the hybrid tab `mode=offline|online`
 * (020 LD-9). Dropping everything else removes redirect chaining outright: the
 * page a visitor is landed on can never be handed an attacker-authored `?next=`
 * to follow onward. The marker survives so the parked copy of a land-only
 * return (014 EARS-6) is still land-only when read back, never a registration
 * intent; the tab survives so registration lands the doctor on the tab they
 * were reading (020 EARS-5).
 */
export function parseSameOriginReturnTarget(returnTo: unknown): string | null {
  if (typeof returnTo !== "string") return null;
  if (returnTo.length === 0 || returnTo.length > MAX_RETURN_TARGET_LENGTH) {
    return null;
  }
  if (hasUnsafeChar(returnTo)) return null;

  // An absolute-path reference only: one leading slash, never two (a leading `//`
  // is a protocol-relative URL and would leave the origin).
  if (!returnTo.startsWith("/") || returnTo.startsWith("//")) return null;

  // Strip the fragment, then the query — only the allowlisted params survive
  // into the canonical target (see the doc comment above).
  const hashAt = returnTo.indexOf("#");
  const withoutHash = hashAt === -1 ? returnTo : returnTo.slice(0, hashAt);
  const queryAt = withoutHash.indexOf("?");
  const path = queryAt === -1 ? withoutHash : withoutHash.slice(0, queryAt);
  if (path.length === 0 || !path.startsWith("/")) return null;
  // A scheme can only appear here if the path itself smuggles one.
  if (path.includes(":")) return null;

  // Decode ONCE to unmask an encoded separator or traversal (`%2f`, `%2e%2e`); a
  // malformed escape is itself a reject rather than a best-effort salvage.
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (hasUnsafeChar(decoded)) return null;
  // After decoding, an empty inner segment would re-form `//` (protocol-relative
  // once the browser resolves it) — reject it anywhere in the path.
  if (decoded.includes("//")) return null;
  if (decoded.includes(":")) return null;
  // No segment may escape the app.
  for (const segment of decoded.split("/")) {
    if (segment === "." || segment === "..") return null;
  }

  // Return the ORIGINAL (still-encoded) path, not the decoded form: it is now
  // proven to be a same-origin absolute-path reference, and re-emitting the
  // decoded text would corrupt a legitimately encoded segment.
  const query = canonicalReturnTargetQuery(
    queryAt === -1 ? "" : withoutHash.slice(queryAt + 1),
  );
  return query === "" ? path : `${path}?${query}`;
}

/** `true` iff `returnTo` is a safe same-origin return target (014 EARS-6). */
export function isSafeSameOriginReturnTarget(returnTo: unknown): boolean {
  return parseSameOriginReturnTarget(returnTo) !== null;
}

/**
 * A host-declared path FAMILY: `root` itself or any page below it, or `null`.
 *
 * The value returned is the same-origin guard's reconstruction, and the boundary
 * is a SEGMENT boundary: `/courses-evil` shares the characters of `/courses` and
 * not the segment. A bare root with a query is refused. A host that declares no
 * root admits nothing.
 */
export function parseReturnPathFamily(
  returnTo: unknown,
  root: string | undefined,
): string | null {
  if (!root) return null;
  const safe = parseSameOriginReturnTarget(returnTo);
  if (safe === null) return null;
  return safe === root || safe.startsWith(`${root}/`) ? safe : null;
}

/** The roots of the learning pages one host mounts - host data, absent where it mounts none. */
export interface LearningReturnRoots {
  /** The course path and its steps (024 EARS-22). */
  readonly courses?: string | undefined;
  /** The school screen (023 EARS-8). */
  readonly schools?: string | undefined;
}

/**
 * 024 EARS-22 / 023 EARS-8 - the LEARNING family of return targets, or `null`.
 *
 * Read by both ends of the hand-off: the shell header, which mints the carried
 * value (017 EARS-1), and the auth doors, which accept it. It lives here because
 * `@ds/storefront-shell` may not import `@ds/auth-flow`.
 */
export function parseLearningReturnTarget(
  returnTo: unknown,
  roots: LearningReturnRoots,
): string | null {
  return (
    parseReturnPathFamily(returnTo, roots.courses) ??
    parseReturnPathFamily(returnTo, roots.schools)
  );
}
