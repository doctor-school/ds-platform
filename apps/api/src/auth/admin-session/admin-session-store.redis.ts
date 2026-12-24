import type { RedisLike } from "../session/session-store.redis.js";
import type {
  AdminSessionRecord,
  AdminSessionStore,
  PendingAuthRecord,
  PendingAuthStore,
} from "./admin-session.types.js";

/**
 * Key namespaces (design §3: _"a separate Redis key namespace"_). The pending
 * namespace is distinct from the session namespace so a pending reference can
 * never resolve as a session even if a `ref` were guessed or replayed as a `sid`.
 */
const ADMIN_SESSION_PREFIX = "ds:admin-session:";
const ADMIN_SESSION_SUB_INDEX_PREFIX = "ds:admin-session:sub:";
const PENDING_AUTH_PREFIX = "ds:admin-pending:";
const PENDING_AUTH_SUB_INDEX_PREFIX = "ds:admin-pending:sub:";
/** 047 EARS-7 — per-person admin access generation; no TTL (a bump must outlive every session). */
const ACCESS_GENERATION_PREFIX = "ds:admin-access-gen:";
/** 003 EARS-12 — instant of the last bump (epoch ms); no TTL, like the generation. */
const ACCESS_REVOKED_AT_PREFIX = "ds:admin-access-revoked-at:";

/**
 * The Redis surface the admin session store needs beyond {@link RedisLike}:
 * `EVAL` for the atomic session write and the atomic access revocation.
 */
export interface AdminRedisLike extends RedisLike {
  eval(
    script: string,
    numKeys: number,
    ...args: (string | number)[]
  ): Promise<unknown>;
}

/**
 * 047 EARS-7 — mint a session from a pending sign-in in ONE atomic step.
 * KEYS: pending record, pending sub index, access generation, session record,
 * session sub index. ARGV: pending ref, expected generation, session JSON,
 * TTL seconds, sid. The pending record is consumed whatever the verdict; the
 * session (and its index entry) is written only while the generation is the
 * one the sign-in observed before it read the roles.
 */
const CREATE_FROM_PENDING_LUA = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
redis.call('DEL', KEYS[1])
redis.call('SREM', KEYS[2], ARGV[1])
local generation = redis.call('GET', KEYS[3]) or '0'
if generation ~= ARGV[2] then return 0 end
redis.call('SET', KEYS[4], ARGV[3], 'EX', ARGV[4])
redis.call('SADD', KEYS[5], ARGV[5])
redis.call('EXPIRE', KEYS[5], ARGV[4])
return 1
`;

/**
 * 047 EARS-7, 003 EARS-12 — bump the access generation and record the revocation
 * instant in ONE atomic step, so a sign-in that reads the new generation also
 * reads its instant. KEYS: access generation, revocation instant. ARGV: instant
 * (epoch ms). An earlier instant never replaces a later one.
 */
const BUMP_ACCESS_GENERATION_LUA = `
redis.call('INCR', KEYS[1])
local last = redis.call('GET', KEYS[2])
if not last or tonumber(last) < tonumber(ARGV[1]) then
  redis.call('SET', KEYS[2], ARGV[1])
end
return 1
`;

/** Remaining lifetime in whole seconds, floored at 1 (Redis rejects `EX 0`). */
function ttlSecondsUntil(expiresAtMs: number): number {
  return Math.max(1, Math.ceil((expiresAtMs - Date.now()) / 1000));
}

/**
 * Redis-backed {@link AdminSessionStore} — the production binding (EARS-10:
 * _"the session record stored server-side in Redis"_, ADR-0001 §6). Bound by
 * {@link AdminSessionModule} only when `REDIS_URL` is set; with no Redis the
 * in-memory fake is used, exactly as the 003 session store does.
 *
 * The record is stored as JSON under a TTL equal to its remaining lifetime, so
 * key expiry is the single source of truth for session expiry — an expired `sid`
 * is simply absent, indistinguishable from one that never existed.
 */
export class RedisAdminSessionStore implements AdminSessionStore {
  constructor(private readonly redis: AdminRedisLike) {}

  async accessGeneration(sub: string): Promise<number> {
    const raw = await this.redis.get(`${ACCESS_GENERATION_PREFIX}${sub}`);
    return raw === null ? 0 : Number(raw);
  }

  async bumpAccessGeneration(sub: string, atMs: number): Promise<void> {
    await this.redis.eval(
      BUMP_ACCESS_GENERATION_LUA,
      2,
      `${ACCESS_GENERATION_PREFIX}${sub}`,
      `${ACCESS_REVOKED_AT_PREFIX}${sub}`,
      String(atMs),
    );
  }

  async accessRevokedAtMs(sub: string): Promise<number | null> {
    const raw = await this.redis.get(`${ACCESS_REVOKED_AT_PREFIX}${sub}`);
    return raw === null ? null : Number(raw);
  }

  async createFromPending(
    session: AdminSessionRecord,
    pendingRef: string,
    generation: number,
  ): Promise<boolean> {
    const written = await this.redis.eval(
      CREATE_FROM_PENDING_LUA,
      5,
      `${PENDING_AUTH_PREFIX}${pendingRef}`,
      `${PENDING_AUTH_SUB_INDEX_PREFIX}${session.sub}`,
      `${ACCESS_GENERATION_PREFIX}${session.sub}`,
      `${ADMIN_SESSION_PREFIX}${session.sid}`,
      `${ADMIN_SESSION_SUB_INDEX_PREFIX}${session.sub}`,
      pendingRef,
      String(generation),
      JSON.stringify(session),
      ttlSecondsUntil(session.expiresAtMs),
      session.sid,
    );
    return written === 1;
  }

  async create(record: AdminSessionRecord): Promise<void> {
    const ttl = ttlSecondsUntil(record.expiresAtMs);
    await this.redis.set(
      `${ADMIN_SESSION_PREFIX}${record.sid}`,
      JSON.stringify(record),
      "EX",
      ttl,
    );
    // `sub → sids` index for the EARS-10 force-logout primitive; bumped to this
    // member's TTL so the index cannot outlive every session it tracks.
    const indexKey = `${ADMIN_SESSION_SUB_INDEX_PREFIX}${record.sub}`;
    await this.redis.sadd(indexKey, record.sid);
    await this.redis.expire(indexKey, ttl);
  }

  async get(sid: string): Promise<AdminSessionRecord | undefined> {
    const key = `${ADMIN_SESSION_PREFIX}${sid}`;
    const raw = await this.redis.get(key);
    if (!raw) return undefined;
    const record = JSON.parse(raw) as AdminSessionRecord;
    // Key TTL is the primary expiry mechanism, but it is a rounded, floored
    // approximation of the record's real deadline: `ttlSecondsUntil` ceils to
    // whole seconds and never writes below 1s (Redis rejects `EX 0`). So a
    // record can outlive its own `expiresAtMs` by up to a second — and the
    // record carries that deadline, so enforce it on read too. An expired
    // record is absent, the exact answer the in-memory store gives (EARS-10:
    // an expired session record refuses the request); the two adapters must
    // not disagree about when a session is over.
    if (record.expiresAtMs <= Date.now()) {
      await this.redis.del(key);
      return undefined;
    }
    return record;
  }

  async delete(sid: string): Promise<void> {
    const record = await this.get(sid);
    await this.redis.del(`${ADMIN_SESSION_PREFIX}${sid}`);
    if (record) {
      await this.redis.srem(
        `${ADMIN_SESSION_SUB_INDEX_PREFIX}${record.sub}`,
        sid,
      );
    }
  }

  async deleteBySub(sub: string): Promise<string[]> {
    const indexKey = `${ADMIN_SESSION_SUB_INDEX_PREFIX}${sub}`;
    const sids = await this.redis.smembers(indexKey);
    // The index outlives its members: a session key expires by TTL while its sid
    // stays listed (only an explicit `delete` prunes it), so with a 30-day TTL and
    // a daily login the set accumulates stale sids. Resolve each member against
    // the session key and return ONLY the ones that were actually live, pruning
    // the misses — otherwise force-logout would emit an
    // `auth.session.terminated` row for a session that ended days ago, breaking
    // EARS-9's one-terminal-row-per-lifecycle-event discipline. Same filter the
    // in-memory store applies, so the two adapters agree on what "revoked" means.
    // The stale members need no `srem` — the whole index key is dropped below.
    const revoked: string[] = [];
    for (const sid of sids) {
      // Through `get`, so a record that is present but past its own
      // `expiresAtMs` counts as dead here exactly as it does on a request.
      if (await this.get(sid)) {
        await this.redis.del(`${ADMIN_SESSION_PREFIX}${sid}`);
        revoked.push(sid);
      }
    }
    await this.redis.del(indexKey);
    return revoked;
  }

  async markMfaVerified(sid: string, atMs: number): Promise<boolean> {
    const record = await this.get(sid);
    if (!record) return false;
    // The TTL is recomputed from the record's own unchanged `expiresAtMs`, so the
    // session still ends when it would have; `XX` refuses the write if a
    // force-logout deleted the key between the read and here.
    const written = await this.redis.set(
      `${ADMIN_SESSION_PREFIX}${sid}`,
      JSON.stringify({ ...record, mfaVerifiedAtMs: atMs }),
      "EX",
      ttlSecondsUntil(record.expiresAtMs),
      "XX",
    );
    return written !== null;
  }
}

/**
 * Redis-backed {@link PendingAuthStore}. Minutes-long TTL (design §3) enforced by
 * key expiry, so an expired pending reference is absent rather than stale — the
 * uniform-failure discipline gets "unknown reference" for free.
 */
export class RedisPendingAuthStore implements PendingAuthStore {
  constructor(private readonly redis: RedisLike) {}

  async create(record: PendingAuthRecord): Promise<void> {
    const ttl = ttlSecondsUntil(record.expiresAtMs);
    await this.redis.set(
      `${PENDING_AUTH_PREFIX}${record.ref}`,
      JSON.stringify(record),
      "EX",
      ttl,
    );
    // `sub → refs` index for 047 EARS-7's revocation; bumped to this member's
    // TTL so the index cannot outlive every pending record it tracks.
    const indexKey = `${PENDING_AUTH_SUB_INDEX_PREFIX}${record.sub}`;
    await this.redis.sadd(indexKey, record.ref);
    await this.redis.expire(indexKey, ttl);
  }

  async get(ref: string): Promise<PendingAuthRecord | undefined> {
    const key = `${PENDING_AUTH_PREFIX}${ref}`;
    const raw = await this.redis.get(key);
    if (!raw) return undefined;
    const record = JSON.parse(raw) as PendingAuthRecord;
    // Same reason the session store re-checks its deadline on read:
    // `ttlSecondsUntil` ceils to whole seconds and never writes below 1s (Redis
    // rejects `EX 0`), so a record can outlive its own `expiresAtMs` by up to a
    // second. The record carries that deadline — enforce it here too, or the
    // second-factor window silently stretches past the minutes the design
    // grants it. An expired reference is absent, exactly the answer the
    // in-memory store gives; the two adapters must not disagree about when a
    // pending authentication is over.
    if (record.expiresAtMs <= Date.now()) {
      await this.redis.del(key);
      return undefined;
    }
    return record;
  }

  async delete(ref: string): Promise<void> {
    const key = `${PENDING_AUTH_PREFIX}${ref}`;
    const raw = await this.redis.get(key);
    await this.redis.del(key);
    if (raw) {
      const { sub } = JSON.parse(raw) as PendingAuthRecord;
      await this.redis.srem(`${PENDING_AUTH_SUB_INDEX_PREFIX}${sub}`, ref);
    }
  }

  async deleteBySub(sub: string): Promise<void> {
    const indexKey = `${PENDING_AUTH_SUB_INDEX_PREFIX}${sub}`;
    const refs = await this.redis.smembers(indexKey);
    // A member whose record already expired by TTL is simply absent; deleting
    // its key is a no-op, and the whole index key is dropped below.
    if (refs.length > 0) {
      await this.redis.del(
        ...refs.map((ref) => `${PENDING_AUTH_PREFIX}${ref}`),
      );
    }
    await this.redis.del(indexKey);
  }
}
