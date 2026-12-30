import { randomUUID } from "node:crypto";

import { participationOutcomes, registrations } from "@ds/db";
import { Inject, Injectable } from "@nestjs/common";
import type pg from "pg";

import type { AuditedTransaction } from "../../audit/audit-context.tx.js";
import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import { runImport, type ImportOptions } from "../import-run.js";
import { batches, writeTraces } from "../source-traces.js";
import { inChunks } from "../write-rows.js";
import {
  buildRegistrations,
  readRawRegistrations,
} from "./registration-records.js";
import {
  planRegistrations,
  type RegistrationsPlan,
  type Target,
} from "./registrations-plan.js";
import {
  registrationsReport,
  type RegistrationsReport,
} from "./registrations-report.js";
import { readDsState } from "./registrations-state.js";

export const REGISTRATIONS_COMMAND = "old-platform:registrations";

/**
 * #4491 — the old registrations → `registrations` with their
 * `participation_outcomes`. One transaction (`runImport`). The same input a
 * second time writes nothing. It writes these two tables and the crosswalk:
 * no points, no learning fact, no letter, no presence beat.
 */
@Injectable()
export class OldPlatformRegistrations {
  // Explicit @Inject token — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(@Inject(DRIZZLE_POOL) private readonly pool: pg.Pool) {}

  /** A throw means nothing was written. */
  run({ rawPrefix, dryRun }: ImportOptions): Promise<RegistrationsReport> {
    return runImport(
      this.pool,
      REGISTRATIONS_COMMAND,
      dryRun,
      async (client, tx) => {
        const old = buildRegistrations(
          await readRawRegistrations(client, rawPrefix),
        );
        const plan = planRegistrations(old, await readDsState(client));
        const report = registrationsReport(plan, dryRun);
        if (!dryRun) await write(client, tx, plan);
        return report;
      },
    );
  }
}

async function write(
  client: pg.ClientBase,
  tx: AuditedTransaction,
  plan: RegistrationsPlan,
): Promise<void> {
  const made = new Map<Target, string>(
    plan.newRegistrations.map((t) => [t, randomUUID()]),
  );
  const idOf = (t: Target) => t.held?.id ?? made.get(t)!;
  await inChunks(plan.newRegistrations, (chunk) =>
    tx.insert(registrations).values(
      chunk.map((t) => ({
        id: idOf(t),
        userId: t.accountId,
        eventId: t.event.id,
        registeredAt: t.registeredAt,
      })),
    ),
  );
  await inChunks(plan.newOutcomes, (chunk) =>
    tx.insert(participationOutcomes).values(
      chunk.map((t) => ({
        registrationId: idOf(t),
        ...t.outcome,
        basis: "migrated" as const,
      })),
    ),
  );
  for (const rows of batches(plan.registrationChanges))
    await client.query(
      `UPDATE registrations r SET registered_at = s.at
         FROM unnest($1::uuid[], $2::timestamptz[]) AS s(id, at)
        WHERE r.id = s.id`,
      [rows.map((r) => r.id), rows.map((r) => r.registeredAt)],
    );
  for (const rows of batches(plan.outcomeChanges))
    await client.query(
      `UPDATE participation_outcomes o
          SET attended = s.attended, completed = s.completed, minutes = s.minutes,
              computed_at = now()
         FROM unnest($1::uuid[], $2::boolean[], $3::boolean[], $4::int[])
           AS s(id, attended, completed, minutes)
        WHERE o.id = s.id`,
      [
        rows.map((o) => o.id),
        rows.map((o) => o.attended),
        rows.map((o) => o.completed),
        rows.map((o) => o.minutes),
      ],
    );
  await writeTraces(
    client,
    "registrations",
    plan.traces.map(({ record, target }) => ({
      record,
      targetId: idOf(target),
    })),
    plan.touched,
  );
}
