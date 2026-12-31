import { Inject, Injectable } from "@nestjs/common";
import { eventExperts, experts, organisations } from "@ds/db";
import { and, asc, eq, inArray } from "drizzle-orm";
import type pg from "pg";

import type { AuditedTransaction } from "../../audit/audit-context.tx.js";
import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import { publishExpert } from "../../taxonomy/expert-publication.js";
import { ExpertsRepository } from "../../taxonomy/experts.repository.js";
import { publishOrganisation } from "../../taxonomy/organisation-publication.js";
import { OrganisationsRepository } from "../../taxonomy/organisations.repository.js";
import { runImport, type ImportOptions } from "../import-run.js";
import { planPublish, toPublish, type PublishPlan } from "./publish-plan.js";
import { publishReport, type PublishReport } from "./publish-report.js";
import { readPublishState } from "./publish-state.js";

export const PUBLISH_COMMAND = "old-platform:publish";

/**
 * #4498 — publishes the experts and the organisations the import made as drafts,
 * by the rule of the admin's publish command. One transaction (`runImport`). A
 * second run writes nothing.
 */
@Injectable()
export class OldPlatformPublish {
  // Explicit @Inject tokens — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(
    @Inject(DRIZZLE_POOL) private readonly pool: pg.Pool,
    @Inject(ExpertsRepository) private readonly experts: ExpertsRepository,
    @Inject(OrganisationsRepository)
    private readonly organisations: OrganisationsRepository,
  ) {}

  /** A throw means nothing was written. */
  run({ dryRun }: Pick<ImportOptions, "dryRun">): Promise<PublishReport> {
    return runImport(this.pool, PUBLISH_COMMAND, dryRun, async (client, tx) => {
      const plan = planPublish(await readPublishState(client));
      if (!dryRun) await this.write(tx, plan);
      return publishReport(plan, dryRun);
    });
  }

  private async write(
    tx: AuditedTransaction,
    plan: PublishPlan,
  ): Promise<void> {
    const people = toPublish(plan.experts);
    const partners = toPublish(plan.organisations);
    await this.lock(
      tx,
      people.map((e) => e.id),
      partners.map((o) => o.id),
    );
    // One moment for the whole run (029 EARS-16).
    const at = new Date();
    for (const { id, version } of people)
      await publishExpert(this.experts, tx, {
        id,
        expectedVersion: version,
        at,
      });
    for (const { id, version } of partners)
      await publishOrganisation(this.organisations, tx, {
        id,
        expectedVersion: version,
        at,
      });
  }

  /**
   * Every row of the run before the first write, in the order of
   * `link-parent-claim.ts`: experts, their events, organisations. Expert by
   * expert, the events of the first would be locked before the second expert.
   */
  private async lock(
    tx: AuditedTransaction,
    expertIds: string[],
    organisationIds: string[],
  ): Promise<void> {
    if (expertIds.length > 0) {
      await tx
        .select({ id: experts.id })
        .from(experts)
        .where(inArray(experts.id, expertIds))
        .orderBy(asc(experts.id))
        .for("update");
      const links = await tx
        .select({ eventId: eventExperts.eventId })
        .from(eventExperts)
        .where(
          and(
            inArray(eventExperts.expertId, expertIds),
            eq(eventExperts.status, "active"),
          ),
        );
      await this.experts.lockEvents(
        tx,
        links.map((l) => l.eventId),
      );
    }
    if (organisationIds.length > 0)
      await tx
        .select({ id: organisations.id })
        .from(organisations)
        .where(inArray(organisations.id, organisationIds))
        .orderBy(asc(organisations.id))
        .for("update");
  }
}
