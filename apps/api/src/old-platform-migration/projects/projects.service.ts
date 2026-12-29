import { Inject, Injectable } from "@nestjs/common";
import type pg from "pg";

import type { AuditedTransaction } from "../../audit/audit-context.tx.js";
import { DRIZZLE_POOL } from "../../database/database.tokens.js";
import { OrganisationsRepository } from "../../taxonomy/organisations.repository.js";
import { ProjectPartnersRepository } from "../../taxonomy/project-partners.repository.js";
import { ProjectsRepository } from "../../taxonomy/projects.repository.js";
import {
  allocateTaxonomySlug,
  taxonomySlugBase,
} from "../../taxonomy/taxonomy-slug.js";
import { ImportRefusal, runImport, type ImportOptions } from "../import-run.js";
import { writeTraces } from "../source-traces.js";
import { buildProjects, readRawProjects } from "./project-records.js";
import {
  planProjects,
  type OrganisationTarget,
  type ProjectsPlan,
  type ProjectTarget,
} from "./projects-plan.js";
import { projectsReport, type ProjectsReport } from "./projects-report.js";
import { readDsState } from "./projects-state.js";

export const PROJECTS_COMMAND = "old-platform:projects";

const changed = (t: { patch: object }) => Object.keys(t.patch).length > 0;
const sourceDates = (t: {
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
}) => ({
  ...(t.createdAt === null ? {} : { createdAt: t.createdAt }),
  ...(t.updatedAt === null ? {} : { updatedAt: t.updatedAt }),
});

/**
 * #4612 — the old partners → `organisations`, the old projects → `projects`,
 * the partners of projects → `project_organisations`. One transaction
 * (`runImport`). The same input a second time writes nothing.
 */
@Injectable()
export class OldPlatformProjects {
  // Explicit @Inject tokens — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(
    @Inject(DRIZZLE_POOL) private readonly pool: pg.Pool,
    @Inject(OrganisationsRepository)
    private readonly organisations: OrganisationsRepository,
    @Inject(ProjectsRepository) private readonly projects: ProjectsRepository,
    @Inject(ProjectPartnersRepository)
    private readonly links: ProjectPartnersRepository,
  ) {}

  /** A throw means nothing was written. */
  run({ rawPrefix, dryRun }: ImportOptions): Promise<ProjectsReport> {
    return runImport(
      this.pool,
      PROJECTS_COMMAND,
      dryRun,
      async (client, tx) => {
        const old = buildProjects(await readRawProjects(client, rawPrefix));
        const { investorRoleId, state } = await readDsState(client);
        const plan = planProjects(old, state);
        const made = dryRun
          ? new Map<ProjectTarget | OrganisationTarget, string>()
          : await this.write(client, tx, plan, investorRoleId);
        return projectsReport(
          plan,
          dryRun,
          (row) => row.held?.id ?? made.get(row) ?? null,
        );
      },
    );
  }

  /** Projects, then organisations, then links: the lock order of `link-parent-claim.ts`. */
  private async write(
    client: pg.ClientBase,
    tx: AuditedTransaction,
    plan: ProjectsPlan,
    investorRoleId: string,
  ): Promise<Map<ProjectTarget | OrganisationTarget, string>> {
    await this.lockStored(tx, plan);
    const projectIds = new Map<ProjectTarget, string>();
    for (const t of plan.projects)
      projectIds.set(t, await this.writeProject(tx, t));
    const organisationIds = new Map<OrganisationTarget, string>();
    for (const t of plan.organisations)
      organisationIds.set(
        t,
        await this.writeOrganisation(tx, t, investorRoleId),
      );
    const linkTraces = await this.writeLinks(tx, plan, {
      project: (t) => t.held?.id ?? projectIds.get(t)!,
      organisation: (t) => t.held?.id ?? organisationIds.get(t)!,
      investorRoleId,
    });

    await writeTraces(
      client,
      "organisations",
      plan.organisations.flatMap((t) =>
        t.traces.map((record) => ({
          record,
          targetId: organisationIds.get(t)!,
        })),
      ),
      plan.touched.organisations,
    );
    await writeTraces(
      client,
      "projects",
      plan.projects.flatMap((t) =>
        t.traces.map((record) => ({ record, targetId: projectIds.get(t)! })),
      ),
      plan.touched.projects,
    );
    await writeTraces(
      client,
      "project_organisations",
      linkTraces,
      plan.touched.links,
    );
    await writeTraces(
      client,
      "partnership_levels",
      plan.levels.map(({ record, levelId }) => ({
        record,
        targetId: levelId,
      })),
      [],
    );
    return new Map<ProjectTarget | OrganisationTarget, string>([
      ...projectIds,
      ...organisationIds,
    ]);
  }

  /** Every stored row the run changes or links, each table once in the order of the ids. */
  private async lockStored(
    tx: AuditedTransaction,
    plan: ProjectsPlan,
  ): Promise<void> {
    const links = plan.links.filter((t) => t.held === null || changed(t));
    const projectIds = [
      ...plan.projects.filter(changed).map((t) => t.held!.id),
      ...links.flatMap((t) =>
        t.ends === null ? t.held!.projectId : (t.ends.project.held?.id ?? []),
      ),
    ];
    const organisationIds = [
      ...plan.organisations.flatMap((t) =>
        t.held !== null && (changed(t) || t.addInvestor) ? t.held.id : [],
      ),
      ...links.flatMap((t) =>
        t.ends === null
          ? t.held!.organisationId
          : (t.ends.organisation.held?.id ?? []),
      ),
    ];
    await this.links.lockProjects(tx, projectIds);
    for (const id of [...new Set(organisationIds)].sort())
      await this.links.claimPartner(tx, id);
  }

  private async writeProject(
    tx: AuditedTransaction,
    t: ProjectTarget,
  ): Promise<string> {
    if (t.held !== null) {
      const { id, version } = t.held;
      if (
        changed(t) &&
        (await this.projects.updateVersioned(tx, id, version, t.patch)) === null
      )
        throw new ImportRefusal("a project changed during the run");
      return id;
    }
    const base = taxonomySlugBase(t.slugText, "project");
    await this.projects.lockSlugSequence(tx, base);
    const row = await this.projects.insert(tx, {
      slug: await allocateTaxonomySlug(base, "project", (candidate) =>
        this.projects.slugTaken(tx, candidate),
      ),
      ...t.values,
      stageNote: null,
      soughtExpert: null,
      showOnHome: false,
      displayPosition: await this.projects.nextDisplayPosition(tx),
      coverFileId: null,
      defaultAudience: "doctors",
      ...sourceDates(t),
    });
    return row.id;
  }

  private async writeOrganisation(
    tx: AuditedTransaction,
    t: OrganisationTarget,
    investorRoleId: string,
  ): Promise<string> {
    let id: string;
    if (t.held !== null) {
      id = t.held.id;
      // 032 EARS-2: the version of the row moves with its roles.
      if (
        (changed(t) || t.addInvestor) &&
        (await this.organisations.updateVersioned(
          tx,
          id,
          t.held.version,
          t.patch,
        )) === null
      )
        throw new ImportRefusal("an organisation changed during the run");
    } else {
      const base = taxonomySlugBase(t.values.title, "partner");
      await this.organisations.lockSlugSequence(tx, base);
      const row = await this.organisations.insert(tx, {
        slug: await allocateTaxonomySlug(base, "partner", (candidate) =>
          this.organisations.slugTaken(tx, candidate),
        ),
        ...t.values,
        logoFileId: null,
        publicNameVisible: true,
        publicLogoVisible: true,
        catalogueHidden: false,
        ...sourceDates(t),
      });
      id = row.id;
    }
    if (t.addInvestor)
      await this.organisations.replaceRoles(tx, id, [
        ...(await this.organisations.heldRoleIds(tx, id)),
        investorRoleId,
      ]);
    return id;
  }

  /** The crosswalk rows of the links. */
  private async writeLinks(
    tx: AuditedTransaction,
    plan: ProjectsPlan,
    ids: {
      readonly project: (t: ProjectTarget) => string;
      readonly organisation: (t: OrganisationTarget) => string;
      readonly investorRoleId: string;
    },
  ) {
    const writes = plan.links.filter((t) => t.held === null || changed(t));
    const made = new Map<(typeof writes)[number], string>();
    for (const t of writes) {
      if (t.held !== null) {
        const { id, version } = t.held;
        if (
          (await this.links.updateVersioned(tx, id, version, t.patch)) === null
        )
          throw new ImportRefusal("a partner link changed during the run");
        continue;
      }
      const row = await this.links.insert(tx, {
        projectId: ids.project(t.ends!.project),
        partnerId: ids.organisation(t.ends!.organisation),
        roleId: ids.investorRoleId,
        ...t.values,
        isPrimary: t.isPrimary,
        ...sourceDates(t),
      });
      made.set(t, row.id);
    }
    return plan.links.flatMap((t) =>
      t.traces.map((record) => ({
        record,
        targetId: t.held?.id ?? made.get(t)!,
      })),
    );
  }
}
