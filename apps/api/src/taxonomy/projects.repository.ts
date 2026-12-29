import { Inject, Injectable } from "@nestjs/common";
import { and, asc, count, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import type { DrizzleHandle, Event, Project } from "@ds/db";
import {
  eventProjects,
  events,
  experts,
  organisations,
  projectExperts,
  projectOrganisations,
  projectResults,
  projects,
} from "@ds/db";
import type {
  AdminTaxonomyListQuery,
  EventAudience,
  ProjectStage,
} from "@ds/schemas";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { withRequestAuditContext } from "../audit/audit-context.tx.js";

// 012 EARS-1 (#1283) — Drizzle data access for the `projects` aggregate. Every
// mutating path runs through `withRequestAuditContext`, so feature 010's capture
// trigger attributes the resulting `data.projects.*` ledger rows to the acting
// admin without this layer knowing who that is.

type Db = DrizzleHandle["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface ProjectInsert {
  slug: string;
  title: string;
  /** 030 EARS-1 */
  stage: ProjectStage;
  /** 030 EARS-1 — present iff `stage = soon`. */
  stageNote: string | null;
  /** 030 EARS-21 — «Кого ищет проект»; null = none. */
  soughtExpert: string | null;
  /** 030 EARS-22 — «Показывать на главной». */
  showOnHome: boolean;
  /** 030 EARS-5 — a new project goes last. */
  displayPosition: number;
  description: string | null;
  coverFileId: string | null;
  /** 012 EARS-30 — prefills the audience of a new event linked to the project. */
  defaultAudience: EventAudience;
  /** The source's own dates (the old-platform import); left out — now. */
  createdAt?: Date;
  updatedAt?: Date;
}

/** 030 EARS-5 — one row of the «Порядок показа» list. */
export interface ProjectOrderRow {
  id: string;
  slug: string;
  title: string;
  status: "draft" | "published";
  stage: ProjectStage;
}

/** The field patch a PATCH applies. `undefined` means unchanged. */
export interface ProjectPatch {
  title?: string;
  /** 030 EARS-1 */
  stage?: ProjectStage;
  stageNote?: string | null;
  /** 030 EARS-21 — `null` clears «Кого ищет проект». */
  soughtExpert?: string | null;
  /** 030 EARS-22 — sets or clears «Показывать на главной». */
  showOnHome?: boolean;
  /** 012 EARS-30 — changing it rewrites no existing event. */
  defaultAudience?: EventAudience;
  description?: string | null;
  /** `undefined` keeps the current file; `null` unlinks it; an id replaces it. */
  coverFileId?: string | null;
}

/**
 * Everything a project retire/restore preview has to account for (012-design
 * §3.1): every retained relation the project is an endpoint of — retired ones
 * included, because a restore between preview and confirmation is exactly the
 * change the fingerprint has to notice — plus each relation's opposite-endpoint
 * eligibility inputs, and the project's results (030 EARS-17: ≥1 result is part
 * of what makes a published project public).
 */
export interface ProjectIncident {
  events: {
    relationId: string;
    version: number;
    status: "active" | "retired";
    event: Pick<
      Event,
      "id" | "title" | "state" | "recordStatus" | "cancelledFrom"
    >;
  }[];
  experts: {
    relationId: string;
    version: number;
    status: "active" | "retired";
    role: "curator" | "member";
    expert: {
      id: string;
      status: "draft" | "published" | "retired";
      familyName: string | null;
      givenName: string | null;
      patronymic: string | null;
    };
  }[];
  partners: {
    relationId: string;
    version: number;
    status: "active" | "retired";
    isPrimary: boolean;
    partner: {
      id: string;
      title: string;
      status: "draft" | "published" | "retired";
    };
  }[];
  results: { id: string; position: number }[];
}

/** The lifecycle columns a publish/retire/restore moves (012-design §2.1). */
export interface ProjectLifecyclePatch {
  status?: "draft" | "published" | "retired";
  deletedAt?: Date | null;
  /** 030 EARS-5 — a restored project goes last. */
  displayPosition?: number;
  /** Written by the FIRST publish only; never re-stamped (LD-3). */
  firstPublishedAt?: Date;
}

@Injectable()
export class ProjectsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: Db) {}

  /** Run `fn` in one audit-attributed transaction. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withRequestAuditContext(this.db, fn);
  }

  /**
   * The §3.1 confirmation transaction, run SERIALIZABLE; a serialization abort
   * is mapped to 412 `LIFECYCLE_IMPACT_STALE` by the caller. PostgreSQL detects
   * a concurrent phantom only when BOTH transactions are SERIALIZABLE, and the
   * relation writers run at READ COMMITTED — so what aborts this transaction on
   * an overlapping relation write is that the writer updates the project row
   * first: every link write claims it (`link-parent-claim.ts`), and the results
   * replace bumps its version. Not covered: opposite-endpoint lifecycle writes
   * (event state, organisation status) leave the project row alone, so such a
   * write overlapping the confirmation is not seen by it (public reads still
   * filter the retired endpoint out).
   */
  serializableTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withRequestAuditContext(this.db, fn, {
      isolationLevel: "serializable",
    });
  }

  /** {@link discoverIncident} against the pool — the preview's optimistic read. */
  discoverIncidentAnywhere(projectId: string): Promise<ProjectIncident> {
    return this.discoverIncident(this.db, projectId);
  }

  /**
   * Every retained relation of the project with its opposite endpoint's
   * eligibility inputs, and its results — each list in stable id order so the
   * fingerprint input is canonical. Retiring a project changes none of these
   * rows (EARS-13); it changes what they resolve to.
   */
  async discoverIncident(
    tx: Tx | Db,
    projectId: string,
  ): Promise<ProjectIncident> {
    const eventRows = await tx
      .select({
        relationId: eventProjects.id,
        version: eventProjects.version,
        status: eventProjects.status,
        event: {
          id: events.id,
          title: events.title,
          state: events.state,
          recordStatus: events.recordStatus,
          cancelledFrom: events.cancelledFrom,
        },
      })
      .from(eventProjects)
      .innerJoin(events, eq(events.id, eventProjects.eventId))
      .where(eq(eventProjects.projectId, projectId))
      .orderBy(asc(eventProjects.id));

    const expertRows = await tx
      .select({
        relationId: projectExperts.id,
        version: projectExperts.version,
        status: projectExperts.status,
        role: projectExperts.role,
        expert: {
          id: experts.id,
          status: experts.status,
          familyName: experts.familyName,
          givenName: experts.givenName,
          patronymic: experts.patronymic,
        },
      })
      .from(projectExperts)
      .innerJoin(experts, eq(experts.id, projectExperts.expertId))
      .where(eq(projectExperts.projectId, projectId))
      .orderBy(asc(projectExperts.id));

    const partnerRows = await tx
      .select({
        relationId: projectOrganisations.id,
        version: projectOrganisations.version,
        status: projectOrganisations.status,
        isPrimary: projectOrganisations.isPrimary,
        partner: {
          id: organisations.id,
          title: organisations.title,
          status: organisations.status,
        },
      })
      .from(projectOrganisations)
      .innerJoin(
        organisations,
        eq(organisations.id, projectOrganisations.organisationId),
      )
      .where(eq(projectOrganisations.projectId, projectId))
      .orderBy(asc(projectOrganisations.id));

    const resultRows = await tx
      .select({ id: projectResults.id, position: projectResults.position })
      .from(projectResults)
      .where(eq(projectResults.projectId, projectId))
      .orderBy(asc(projectResults.id));

    return {
      events: eventRows,
      experts: expertRows,
      partners: partnerRows,
      results: resultRows,
    };
  }

  /** Serialize allocation of one derived retained slug sequence. */
  async lockSlugSequence(tx: Tx, base: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${base}, 0))`,
    );
  }

  /**
   * 030 EARS-5 — the one lock every writer of the display order takes: a
   * create, a restore (both append last) and an order save. Transaction-scoped,
   * so it is released by the commit or rollback that ends the write.
   */
  async lockDisplayOrder(tx: Tx): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('projects-display-order', 0))`,
    );
  }

  /**
   * 030 EARS-5 — the next display position: last among non-retired rows.
   * Serialized by the display-order lock so two concurrent creates never take
   * the same slot and an order save never interleaves with an append.
   */
  async nextDisplayPosition(tx: Tx): Promise<number> {
    await this.lockDisplayOrder(tx);
    const [row] = await tx
      .select({
        next: sql<number>`coalesce(max(${projects.displayPosition}) + 1, 0)`,
      })
      .from(projects)
      .where(isNull(projects.deletedAt));
    return Number(row?.next ?? 0);
  }

  /**
   * 030 EARS-5 — every non-retired project in display order: the position, a
   * project without one last, the stable id breaking ties — the same order the
   * public catalog applies inside each stage group.
   */
  async displayOrder(tx?: Tx): Promise<ProjectOrderRow[]> {
    return (tx ?? this.db)
      .select({
        id: projects.id,
        slug: projects.slug,
        title: projects.title,
        status: projects.status,
        stage: projects.stage,
      })
      .from(projects)
      .where(isNull(projects.deletedAt))
      .orderBy(sql`${projects.displayPosition} ASC NULLS LAST`, asc(projects.id))
      .then((rows) =>
        rows.map((row) => ({
          ...row,
          status: row.status as ProjectOrderRow["status"],
        })),
      );
  }

  /**
   * 030 EARS-5 — store a whole order as ONE statement: position `i` for the
   * `i`-th id. The caller holds the display-order lock and has checked the ids
   * are exactly the non-retired set. The rows are locked in id order first: an
   * event copy claims several projects in that order (`link-parent-claim.ts`),
   * and the UPDATE alone would take them in plan order and could deadlock.
   */
  async writeDisplayOrder(tx: Tx, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .select({ id: projects.id })
      .from(projects)
      .where(inArray(projects.id, [...ids]))
      .orderBy(asc(projects.id))
      .for("no key update");
    const rows = sql.join(
      ids.map((id, index) => sql`(${id}::uuid, ${index}::integer)`),
      sql`, `,
    );
    await tx.execute(sql`
      update ${projects}
         set display_position = v.position
        from (values ${rows}) as v(id, position)
       where ${projects.id} = v.id`);
  }

  /** 030 EARS-6 / EARS-17 — how many results the project declares. */
  async resultCount(
    tx: Tx | Db | undefined,
    projectId: string,
  ): Promise<number> {
    const [row] = await (tx ?? this.db)
      .select({ value: count() })
      .from(projectResults)
      .where(eq(projectResults.projectId, projectId));
    return Number(row?.value ?? 0);
  }

  async insert(tx: Tx, values: ProjectInsert): Promise<Project> {
    const [row] = await tx.insert(projects).values(values).returning();
    if (!row) throw new Error("project insert returned no row");
    return row;
  }

  async findById(id: string, tx?: Tx): Promise<Project | null> {
    const [row] = await (tx ?? this.db)
      .select()
      .from(projects)
      .where(eq(projects.id, id));
    return row ?? null;
  }

  /** Read the row FOR UPDATE inside a transaction — the PATCH concurrency boundary. */
  async lockById(tx: Tx, id: string): Promise<Project | null> {
    const [row] = await tx
      .select()
      .from(projects)
      .where(eq(projects.id, id))
      .for("update");
    return row ?? null;
  }

  /** Whether a retained row already reserves this allocation candidate. */
  async slugTaken(tx: Tx | Db, slug: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.slug, slug))
      .limit(1);
    return Boolean(row);
  }

  /**
   * Apply a patch and bump `version` in one statement, guarded by the caller's
   * expected version. Zero rows ⇒ the row moved under the caller (412).
   */
  async updateVersioned(
    tx: Tx,
    id: string,
    expectedVersion: number,
    patch: ProjectPatch,
  ): Promise<Project | null> {
    const [row] = await tx
      .update(projects)
      .set({
        ...patch,
        version: sql`${projects.version} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(projects.id, id), eq(projects.version, expectedVersion)))
      .returning();
    return row ?? null;
  }

  /**
   * Move the row's LIFECYCLE and bump `version` in one statement, guarded by the
   * caller's expected version. Separate from {@link updateVersioned} because a
   * lifecycle move writes columns a PATCH may never touch — `status`,
   * `deleted_at` and the write-once `first_published_at` (012-design §2.1/LD-3).
   */
  async transitionVersioned(
    tx: Tx,
    id: string,
    expectedVersion: number,
    patch: ProjectLifecyclePatch,
  ): Promise<Project | null> {
    const [row] = await tx
      .update(projects)
      .set({
        ...patch,
        version: sql`${projects.version} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(projects.id, id), eq(projects.version, expectedVersion)))
      .returning();
    return row ?? null;
  }

  /**
   * The shared admin list read (012-design §5.1): offset pagination,
   * case-insensitive `q` over title and slug, explicit status filter, and
   * retired rows excluded unless asked for.
   */
  async list(
    query: AdminTaxonomyListQuery,
  ): Promise<{ rows: (Project & { resultCount: number })[]; total: number }> {
    const filters = [];
    if (query.status) {
      filters.push(eq(projects.status, query.status));
    } else if (!query.includeRetired) {
      // Default working set: everything that is not retired. Expressed as
      // `deleted_at IS NULL` so it reads off the same invariant the CHECK pins.
      filters.push(isNull(projects.deletedAt));
    }
    if (query.q) {
      const pattern = `%${escapeLike(query.q)}%`;
      filters.push(
        or(ilike(projects.title, pattern), ilike(projects.slug, pattern)),
      );
    }
    const where = filters.length > 0 ? and(...filters) : undefined;

    const counts = this.db
      .select({
        projectId: projectResults.projectId,
        n: count().as("n"),
      })
      .from(projectResults)
      .groupBy(projectResults.projectId)
      .as("result_counts");
    const joined = await this.db
      .select({ project: projects, n: counts.n })
      .from(projects)
      .leftJoin(counts, eq(counts.projectId, projects.id))
      .where(where)
      // Stable total order ending in id — two rows updated in the same
      // millisecond must not swap places between pages.
      .orderBy(asc(projects.title), asc(projects.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    // 030 EARS-17 — the list marks a project without results.
    const rows = joined.map(({ project, n }) => ({
      ...project,
      resultCount: Number(n ?? 0),
    }));

    const [totals] = await this.db
      .select({ value: count() })
      .from(projects)
      .where(where);
    return { rows, total: Number(totals?.value ?? 0) };
  }
}

/** Escape the LIKE wildcards so a search for `100%` is a literal search. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
