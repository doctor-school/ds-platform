import { randomUUID } from "node:crypto";

import {
  claimEvents,
  claimExperts,
  claimOrganisations,
  claimProjects,
  eventExperts,
  eventPhotos,
  eventProgrammeFiles,
  eventRecordings,
  events,
  programmeDays,
  programmeSectionModerators,
  programmeSections,
  programmeTalks,
  programmeTalkSpeakers,
  projectExperts,
} from "@ds/db";
import { Inject, Injectable } from "@nestjs/common";
import { eq, inArray } from "drizzle-orm";
import type pg from "pg";

import type { AuditedTransaction } from "../../audit/audit-context.tx.js";
import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import { ExpertsRepository } from "../../taxonomy/experts.repository.js";
import { insertDraftExpert } from "../draft-expert.js";
import { PLACE_OFFSETS, type PlaceOffsets } from "../events/event-tables.js";
import { ImportRefusal, runImport, type ImportOptions } from "../import-run.js";
import { writeTraces } from "../source-traces.js";
import {
  inChunks,
  lockEventRows,
  nextVersion,
  sourceDates,
} from "../write-rows.js";
import { buildProgrammes, readRawProgrammes } from "./programme-records.js";
import {
  planProgrammes,
  type ProgrammesPlan,
  type TraceTarget,
} from "./programmes-plan.js";
import {
  programmesReport,
  type ProgrammesReport,
} from "./programmes-report.js";
import { readDsState } from "./programmes-state.js";

export const PROGRAMMES_COMMAND = "old-platform:programmes";

const TRACE_TABLES: Readonly<Record<TraceTarget, string>> = {
  eventExperts: "event_experts",
  projectExperts: "project_experts",
  days: "programme_days",
  sections: "programme_sections",
  talks: "programme_talks",
  programmeFiles: "event_programme_files",
};

/**
 * #4612 — the people of the old events and projects, the programmes, their
 * files, the photo reports and the posters. One transaction (`runImport`). The
 * same input a second time writes nothing.
 */
@Injectable()
export class OldPlatformProgrammes {
  // Explicit @Inject tokens — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(
    @Inject(DRIZZLE_POOL) private readonly pool: pg.Pool,
    @Inject(ExpertsRepository) private readonly experts: ExpertsRepository,
    @Inject(PLACE_OFFSETS) private readonly offsets: PlaceOffsets,
  ) {}

  /** A throw means nothing was written. */
  run({ rawPrefix, dryRun }: ImportOptions): Promise<ProgrammesReport> {
    return runImport(
      this.pool,
      PROGRAMMES_COMMAND,
      dryRun,
      async (client, tx) => {
        const old = buildProgrammes(await readRawProgrammes(client, rawPrefix));
        const plan = planProgrammes(
          old,
          await readDsState(client),
          this.offsets,
          randomUUID,
        );
        const report = programmesReport(plan, dryRun);
        if (!dryRun) await this.write(client, tx, plan);
        return report;
      },
    );
  }

  private async write(
    client: pg.ClientBase,
    tx: AuditedTransaction,
    plan: ProgrammesPlan,
  ): Promise<void> {
    await this.writeDrafts(tx, plan);
    // The lock order of `link-parent-claim.ts`: experts, events, projects,
    // organisations, and the child rows last.
    await claimExperts(tx, [
      ...plan.people.map((l) => l.expertId),
      ...plan.projectPeople.map((l) => l.expertId),
      ...plan.moderators.map((l) => l.expertId),
      ...plan.speakers.map((l) => l.expertId),
    ]);
    await lockEventRows(tx, plan.eventIds);
    await claimEvents(tx, plan.eventIds);
    await claimProjects(
      tx,
      [...plan.projectPeople, ...plan.projectPeopleChanges].map(
        (l) => l.projectId,
      ),
    );
    await claimOrganisations(
      tx,
      plan.talks.flatMap((t) => t.organisationId ?? []),
    );

    await this.writePeople(tx, plan);
    await this.writeProgramme(tx, plan);
    await this.writeFiles(tx, plan);
    const targets = Object.keys(TRACE_TABLES) as TraceTarget[];
    for (const t of targets)
      await writeTraces(
        client,
        TRACE_TABLES[t],
        plan.traces[t],
        plan.touched[t],
      );
  }

  /** The drafts of people without a speaker card, linked to their accounts. */
  private async writeDrafts(
    tx: AuditedTransaction,
    plan: ProgrammesPlan,
  ): Promise<void> {
    for (const { accountId, namesakes: _, ...draft } of plan.drafts) {
      const link = await this.experts.lockUserAndFindOwner(tx, accountId);
      if (!link.exists || link.owned)
        throw new ImportRefusal("an account is gone or already linked");
      await insertDraftExpert(this.experts, tx, {
        ...draft,
        userId: accountId,
        credentials: null,
        createdAt: null,
        updatedAt: null,
      });
    }
  }

  private async writePeople(
    tx: AuditedTransaction,
    plan: ProgrammesPlan,
  ): Promise<void> {
    await inChunks(plan.people, (chunk) =>
      tx
        .insert(eventExperts)
        .values(chunk.map((l) => ({ ...l, ...sourceDates(l) }))),
    );
    for (const { id, patch } of plan.peopleChanges)
      await tx
        .update(eventExperts)
        .set({ ...patch, ...nextVersion(eventExperts.version) })
        .where(eq(eventExperts.id, id));

    // One active curator per project: the old one leaves the place first.
    const change = async (role: "member" | "curator") => {
      for (const { id, patch } of plan.projectPeopleChanges)
        if (patch.role === role)
          await tx
            .update(projectExperts)
            .set({ role, ...nextVersion(projectExperts.version) })
            .where(eq(projectExperts.id, id));
    };
    await change("member");
    await inChunks(plan.projectPeople, (chunk) =>
      tx
        .insert(projectExperts)
        .values(chunk.map((l) => ({ ...l, ...sourceDates(l) }))),
    );
    await change("curator");
  }

  private async writeProgramme(
    tx: AuditedTransaction,
    plan: ProgrammesPlan,
  ): Promise<void> {
    const updatedAt = new Date();
    await inChunks(plan.days, (chunk) =>
      tx
        .insert(programmeDays)
        .values(
          chunk.map(({ parentId, ...r }) => ({ ...r, eventId: parentId })),
        ),
    );
    for (const { id, patch } of plan.dayChanges)
      await tx
        .update(programmeDays)
        .set({ ...patch, updatedAt })
        .where(eq(programmeDays.id, id));
    await inChunks(plan.sections, (chunk) =>
      tx
        .insert(programmeSections)
        .values(chunk.map(({ parentId, ...r }) => ({ ...r, dayId: parentId }))),
    );
    for (const { id, patch } of plan.sectionChanges)
      await tx
        .update(programmeSections)
        .set({ ...patch, updatedAt })
        .where(eq(programmeSections.id, id));
    await inChunks(plan.talks, (chunk) =>
      tx
        .insert(programmeTalks)
        .values(
          chunk.map(({ parentId, ...r }) => ({ ...r, sectionId: parentId })),
        ),
    );
    for (const { id, patch } of plan.talkChanges)
      await tx
        .update(programmeTalks)
        .set({ ...patch, updatedAt })
        .where(eq(programmeTalks.id, id));
    await inChunks(plan.moderators, (chunk) =>
      tx
        .insert(programmeSectionModerators)
        .values(
          chunk.map(({ parentId, ...r }) => ({ ...r, sectionId: parentId })),
        ),
    );
    await inChunks(plan.speakers, (chunk) =>
      tx
        .insert(programmeTalkSpeakers)
        .values(
          chunk.map(({ parentId, ...r }) => ({ ...r, talkId: parentId })),
        ),
    );
  }

  private async writeFiles(
    tx: AuditedTransaction,
    plan: ProgrammesPlan,
  ): Promise<void> {
    await inChunks(plan.programmeFiles, (chunk) =>
      tx.insert(eventProgrammeFiles).values(chunk),
    );
    // The programme file is a part of the event form, so the version of the
    // event moves with it, as with an upload.
    await inChunks(
      [...new Set(plan.programmeFiles.map((l) => l.eventId))],
      (chunk) =>
        tx
          .update(events)
          .set(nextVersion(events.version))
          .where(inArray(events.id, chunk)),
    );
    await inChunks(plan.photos, (chunk) =>
      tx.insert(eventPhotos).values(chunk),
    );
    for (const { recordingId, fileId } of plan.posters)
      await tx
        .update(eventRecordings)
        .set({ posterFileId: fileId, ...nextVersion(eventRecordings.version) })
        .where(eq(eventRecordings.id, recordingId));
  }
}
