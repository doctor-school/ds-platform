import type {
  AdminSessionRecord,
  AdminSessionStore,
  PendingAuthRecord,
  PendingAuthStore,
} from "./admin-session.types.js";

/**
 * In-memory {@link AdminSessionStore} / {@link PendingAuthStore} — the default
 * binding when no `REDIS_URL` is configured (the shared CI `api-e2e` job has no
 * Redis service), mirroring the 003 `InMemorySessionStore`. Both honour their TTL
 * by lazily evicting on read, so an expired record is indistinguishable from an
 * absent one — the same semantics Redis key expiry gives (EARS-10).
 */
export class InMemoryAdminSessionStore implements AdminSessionStore {
  private readonly bySid = new Map<string, AdminSessionRecord>();
  /** Secondary index `sub → live sids` so force-logout is targeted, not a scan. */
  private readonly bySub = new Map<string, Set<string>>();
  /** 047 EARS-7 — per-person access generation (absent = 0). */
  private readonly generations = new Map<string, number>();
  /** 003 EARS-12 — per-person instant of the last access revocation. */
  private readonly revokedAt = new Map<string, number>();

  /**
   * Holds the pending store it upgrades from, so {@link createFromPending} can
   * consume the pending record and write the session in one synchronous step —
   * the in-memory mirror of the Redis adapter's atomic script.
   */
  constructor(private readonly pending: InMemoryPendingAuthStore) {}

  accessGeneration(sub: string): Promise<number> {
    return Promise.resolve(this.generations.get(sub) ?? 0);
  }

  bumpAccessGeneration(sub: string, atMs: number): Promise<void> {
    this.generations.set(sub, (this.generations.get(sub) ?? 0) + 1);
    this.revokedAt.set(sub, Math.max(atMs, this.revokedAt.get(sub) ?? atMs));
    return Promise.resolve();
  }

  accessRevokedAtMs(sub: string): Promise<number | null> {
    return Promise.resolve(this.revokedAt.get(sub) ?? null);
  }

  createFromPending(
    session: AdminSessionRecord,
    pendingRef: string,
    generation: number,
  ): Promise<boolean> {
    if (!this.pending.take(pendingRef)) return Promise.resolve(false);
    if ((this.generations.get(session.sub) ?? 0) !== generation) {
      return Promise.resolve(false);
    }
    void this.create(session);
    return Promise.resolve(true);
  }

  create(record: AdminSessionRecord): Promise<void> {
    this.bySid.set(record.sid, record);
    let sids = this.bySub.get(record.sub);
    if (!sids) this.bySub.set(record.sub, (sids = new Set()));
    sids.add(record.sid);
    return Promise.resolve();
  }

  get(sid: string): Promise<AdminSessionRecord | undefined> {
    const record = this.bySid.get(sid);
    if (!record) return Promise.resolve(undefined);
    if (record.expiresAtMs <= Date.now()) {
      this.unlink(record);
      return Promise.resolve(undefined);
    }
    return Promise.resolve(record);
  }

  delete(sid: string): Promise<void> {
    const record = this.bySid.get(sid);
    if (record) this.unlink(record);
    return Promise.resolve();
  }

  deleteBySub(sub: string): Promise<string[]> {
    const revoked: string[] = [];
    for (const sid of [...(this.bySub.get(sub) ?? [])]) {
      const record = this.bySid.get(sid);
      if (record) {
        this.unlink(record);
        revoked.push(sid);
      }
    }
    this.bySub.delete(sub);
    return Promise.resolve(revoked);
  }

  async markMfaVerified(sid: string, atMs: number): Promise<boolean> {
    const record = await this.get(sid);
    if (!record) return false;
    this.bySid.set(sid, { ...record, mfaVerifiedAtMs: atMs });
    return true;
  }

  private unlink(record: AdminSessionRecord): void {
    this.bySid.delete(record.sid);
    const sids = this.bySub.get(record.sub);
    if (!sids) return;
    sids.delete(record.sid);
    if (sids.size === 0) this.bySub.delete(record.sub);
  }
}

/** In-memory {@link PendingAuthStore} — a separate map, mirroring the separate Redis namespace. */
export class InMemoryPendingAuthStore implements PendingAuthStore {
  private readonly byRef = new Map<string, PendingAuthRecord>();

  create(record: PendingAuthRecord): Promise<void> {
    this.byRef.set(record.ref, record);
    return Promise.resolve();
  }

  get(ref: string): Promise<PendingAuthRecord | undefined> {
    const record = this.byRef.get(ref);
    if (!record) return Promise.resolve(undefined);
    if (record.expiresAtMs <= Date.now()) {
      this.byRef.delete(ref);
      return Promise.resolve(undefined);
    }
    return Promise.resolve(record);
  }

  delete(ref: string): Promise<void> {
    this.byRef.delete(ref);
    return Promise.resolve();
  }

  /** Synchronous consume for {@link InMemoryAdminSessionStore.createFromPending}. */
  take(ref: string): PendingAuthRecord | undefined {
    const record = this.byRef.get(ref);
    this.byRef.delete(ref);
    return record;
  }

  deleteBySub(sub: string): Promise<void> {
    for (const [ref, record] of this.byRef) {
      if (record.sub === sub) this.byRef.delete(ref);
    }
    return Promise.resolve();
  }
}
