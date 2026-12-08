import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

// 024 EARS-50, EARS-51 (024-design §10.4) — the `drmAuthToken`: a compact JWT
// under ONE pinned algorithm, HS256 with `KINESCOPE_DRM_JWT_KEY` (never the
// API token). Claims: `vid` (the Kinescope video id), `pid` (a random playback
// id per read, stored nowhere), `iat`, `exp`. No claim names a person. The
// verifier reads the header only to refuse anything but `{"alg":"HS256"}` —
// `alg: none` and every other algorithm are a refusal, never a fallback.

const HEADER = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));

export interface DrmTokenClaims {
  vid: string;
  pid: string;
  iat: number;
  exp: number;
}

export function signDrmToken(
  key: Buffer,
  videoId: string,
  ttlSec: number,
  nowMs: number = Date.now(),
): string {
  const iat = Math.floor(nowMs / 1000);
  const claims: DrmTokenClaims = {
    vid: videoId,
    pid: randomUUID(),
    iat,
    exp: iat + ttlSec,
  };
  const body = `${HEADER}.${base64url(JSON.stringify(claims))}`;
  return `${body}.${mac(key, body)}`;
}

/** Why a token was refused — for the decision only; never logged with the token. */
export type DrmTokenVerdict =
  | { ok: true; claims: DrmTokenClaims }
  | {
      ok: false;
      reason: "malformed" | "algorithm" | "signature" | "expired" | "video";
    };

export function verifyDrmToken(
  key: Buffer,
  token: unknown,
  videoId: unknown,
  nowMs: number = Date.now(),
): DrmTokenVerdict {
  if (typeof token !== "string" || token.length > 2048) {
    return { ok: false, reason: "malformed" };
  }
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "malformed" };
  const [header, payload, signature] = parts as [string, string, string];
  const decodedHeader = decodeJson(header);
  if (
    decodedHeader === null ||
    typeof decodedHeader !== "object" ||
    (decodedHeader as { alg?: unknown }).alg !== "HS256"
  ) {
    return { ok: false, reason: "algorithm" };
  }
  const expected = Buffer.from(mac(key, `${header}.${payload}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return { ok: false, reason: "signature" };
  }
  const claims = decodeJson(payload) as Partial<DrmTokenClaims> | null;
  if (
    claims === null ||
    typeof claims.vid !== "string" ||
    typeof claims.exp !== "number" ||
    typeof claims.iat !== "number" ||
    typeof claims.pid !== "string"
  ) {
    return { ok: false, reason: "malformed" };
  }
  if (claims.exp <= Math.floor(nowMs / 1000)) {
    return { ok: false, reason: "expired" };
  }
  if (typeof videoId !== "string" || claims.vid !== videoId) {
    return { ok: false, reason: "video" };
  }
  return { ok: true, claims: claims as DrmTokenClaims };
}

/** Constant-time HTTP Basic check (EARS-48, EARS-51) — a noise filter, not the trust. */
export function basicCredentialsMatch(
  authorization: unknown,
  expected: { login: string; password: string } | null,
): boolean {
  if (expected === null || typeof authorization !== "string") return false;
  const match = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(authorization.trim());
  if (!match) return false;
  const given = Buffer.from(Buffer.from(match[1]!, "base64").toString("utf8"));
  const want = Buffer.from(`${expected.login}:${expected.password}`);
  // Compare equal-length digests so the length is not leaked either.
  const a = createHmac("sha256", "basic").update(given).digest();
  const b = createHmac("sha256", "basic").update(want).digest();
  return timingSafeEqual(a, b);
}

function mac(key: Buffer, input: string): string {
  return createHmac("sha256", key).update(input).digest("base64url");
}

function base64url(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function decodeJson(segment: string): unknown {
  if (!/^[A-Za-z0-9_-]*$/.test(segment)) return null;
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
