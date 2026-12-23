import { randomUUID } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import type pg from "pg";

import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import { readAccountMatcher } from "../account-match.js";
import { runImport, type ImportOptions } from "../import-run.js";
import { batches, readCarried, writeTraces } from "../source-traces.js";
import { buildLetters, readRawMessages } from "./message-records.js";
import { planMessages, type PlannedMessage } from "./messages-plan.js";
import { messagesReport, type MessagesReport } from "./messages-report.js";

export const MESSAGES_COMMAND = "old-platform:messages";

/**
 * #4613 — the old letters → `message_log`. One transaction (`runImport`); it
 * sends nothing. The same input a second time writes nothing.
 */
@Injectable()
export class OldPlatformMessages {
  // Explicit @Inject token — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(@Inject(DRIZZLE_POOL) private readonly pool: pg.Pool) {}

  /** A throw means nothing was written. */
  run({ rawPrefix, dryRun }: ImportOptions): Promise<MessagesReport> {
    return runImport(this.pool, MESSAGES_COMMAND, dryRun, async (client) => {
      const plan = planMessages({
        letters: buildLetters(await readRawMessages(client, rawPrefix)),
        accounts: await readAccountMatcher(client, {
          system: "directual",
          entity: "webuser",
        }),
        carried: await readCarried(client, "message_log"),
      });
      if (!dryRun) {
        const rows = plan.rows.map((r) => ({ ...r, id: randomUUID() }));
        await insertMessages(client, rows);
        await writeTraces(
          client,
          "message_log",
          rows.map((r) => ({ record: r.letter, targetId: r.id })),
          plan.touched,
        );
      }
      return messagesReport(plan, dryRun);
    });
  }
}

async function insertMessages(
  client: pg.ClientBase,
  messages: readonly (PlannedMessage & { readonly id: string })[],
): Promise<void> {
  for (const rows of batches(messages))
    await client.query(
      `INSERT INTO message_log
         (id, person_id, channel, template, sent_at, delivery_status, status_at,
          provider_message_id, source)
       SELECT s.id, s.person, 'email', s.template, s.sent, s.status, s.status_at,
              s.message, 'migration'
         FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::timestamptz[],
                     $5::text[], $6::timestamptz[], $7::text[])
           AS s(id, person, template, sent, status, status_at, message)`,
      [
        rows.map((r) => r.id),
        rows.map((r) => r.personId),
        rows.map((r) => r.letter.template),
        rows.map((r) => r.letter.sentAt),
        rows.map((r) => r.letter.status),
        rows.map((r) => r.letter.statusAt),
        rows.map((r) => r.letter.providerMessageId),
      ],
    );
}
