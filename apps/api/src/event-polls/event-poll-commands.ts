import { Inject, Injectable } from "@nestjs/common";
import type { DrizzleHandle } from "@ds/db";
import {
  type AuditedTransaction,
  withRequestAuditContext,
} from "../audit/audit-context.tx.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { IdempotencyService } from "../taxonomy/idempotency.service.js";

/** Who sends a command, and the request its `Idempotency-Key` is bound to. */
export interface PollCommand {
  actor: string | null;
  key: string;
  method: string;
  route: string;
  fingerprint: string;
}

/**
 * One command = one transaction, its key included: a refusal depends on the
 * state it met, so it frees the key and the same press can be repeated.
 */
@Injectable()
export class EventPollCommands {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
  ) {}

  /** A repeat gets the answer kept from the first time, without `work`. */
  run<T>(
    command: PollCommand,
    status: number,
    work: (tx: AuditedTransaction) => Promise<T>,
  ): Promise<T> {
    return withRequestAuditContext(this.db, async (tx) => {
      const begun = await this.idempotency.begin(
        {
          key: command.key,
          scope: "event-polls",
          actorId: command.actor,
          method: command.method,
          route: command.route,
          fingerprint: command.fingerprint,
        },
        tx,
      );
      if (begun.kind === "replay") return begun.replay.body as T;
      const body = await work(tx);
      await this.idempotency.complete(tx, begun.lease, { status, body });
      return body;
    });
  }
}
