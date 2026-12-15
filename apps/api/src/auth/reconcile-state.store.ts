/**
 * 003 EARS-19: where the account sync stands, kept outside the process so that a
 * restart neither loses the changes made meanwhile nor moves the daily sweep.
 * Both moments only ever move forward: two API instances overlap during a deploy.
 */
export interface ReconcileState {
  /** Every account change before this moment is in the mirror. */
  bookmark?: number | undefined;
  /** When the last finished full sweep ended. */
  sweptAt?: number | undefined;
}

export interface ReconcileStateStore {
  read(): Promise<ReconcileState>;
  /** Move the given moments forward; an earlier one is ignored. */
  advance(to: ReconcileState): Promise<void>;
}

/** DI token for the {@link ReconcileStateStore} port. */
export const RECONCILE_STATE_STORE = Symbol("RECONCILE_STATE_STORE");

/** Without `REDIS_URL` (dev stand, CI): every start begins with a full sweep. */
export class InMemoryReconcileStateStore implements ReconcileStateStore {
  private state: ReconcileState = {};

  read(): Promise<ReconcileState> {
    return Promise.resolve({ ...this.state });
  }

  advance(to: ReconcileState): Promise<void> {
    for (const key of ["bookmark", "sweptAt"] as const) {
      const value = to[key];
      if (value !== undefined)
        this.state[key] = Math.max(this.state[key] ?? value, value);
    }
    return Promise.resolve();
  }
}

/** The slice of `ioredis` the store needs. */
export interface ReconcileStateRedis {
  zadd(
    key: string,
    gt: "GT",
    ...scoreMembers: (string | number)[]
  ): Promise<unknown>;
  zscore(key: string, member: string): Promise<string | null>;
}

const KEY = "ds:auth-reconcile";

/** One sorted set: `ZADD GT` is Redis' own atomic "only forward". */
export class RedisReconcileStateStore implements ReconcileStateStore {
  constructor(private readonly redis: ReconcileStateRedis) {}

  async read(): Promise<ReconcileState> {
    const [bookmark, sweptAt] = await Promise.all([
      this.redis.zscore(KEY, "bookmark"),
      this.redis.zscore(KEY, "sweptAt"),
    ]);
    return {
      bookmark: bookmark === null ? undefined : Number(bookmark),
      sweptAt: sweptAt === null ? undefined : Number(sweptAt),
    };
  }

  async advance(to: ReconcileState): Promise<void> {
    const scoreMembers = (["bookmark", "sweptAt"] as const).flatMap((member) =>
      to[member] === undefined ? [] : [to[member], member],
    );
    if (scoreMembers.length > 0)
      await this.redis.zadd(KEY, "GT", ...scoreMembers);
  }
}
