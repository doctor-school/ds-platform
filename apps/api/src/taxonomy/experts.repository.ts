import { Inject, Injectable } from "@nestjs/common";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  isNotNull,
  inArray,
  isNull,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { DrizzleHandle, Event, Expert } from "@ds/db";
import {
  eventExperts,
  events,
  experts,
  learningCourses,
  learningLessons,
  learningModules,
  learningSchools,
  learningSteps,
  materials,
  projectExperts,
  projects,
  users,
} from "@ds/db";
import {
  type AdminTaxonomyListQuery,
  type EligibleExpertUserOption,
  type EligibleExpertUserQuery,
  PUBLIC_LIST_FACET_OPTIONS_MAX,
  type PublicExpertListQuery,
} from "@ds/schemas";
import { inBroadcastGroup } from "../events/events.repository.js";
import { textSearchCondition } from "../common/text-search.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { withRequestAuditContext } from "../audit/audit-context.tx.js";
import {
  publicExpertProjectLinkFilters,
  publicExpertProjectOrder,
} from "./project-experts.repository.js";
import {
  eventIdsOfOrganisation,
  projectIdsOfOrganisation,
} from "./organisation-links.js";
import { projectPubliclyVisible } from "./project-public-visibility.js";

// 012 EARS-2 (#1284) — Drizzle data access for the `experts` aggregate, shaped
// exactly like `ProjectsRepository`: every mutating path runs through
// `withRequestAuditContext`, so feature 010's capture trigger attributes the
// resulting `data.experts.*` ledger rows to the acting admin without this layer
// knowing who that is. Expert values are ordinary audited columns (012-design
// §6) — no masked-column registry entry, no separate classification workflow.

/** 050 EARS-19 — one answer of the public experts list, before its photos are signed. */
export interface PublishedExpertList {
  rows: Expert[];
  total: number;
  listTotal: number;
  projectOptions: { value: string; label: string; count: number }[];
  /** The picked projects the list knows: the facet as it was applied. */
  pickedProjects: string[];
}

/** The order of every public list of experts (029 EARS-16, 031 EARS-11). */
const PUBLIC_EXPERT_ORDER = [
  asc(experts.firstPublishedAt),
  asc(experts.slug),
] as const;

/** Every public expert (029 EARS-16): the list before its search and facet. */
function publicExpertFilters(): SQL[] {
  return [
    eq(experts.status, "published"),
    isNull(experts.deletedAt),
    isNull(experts.contentRemovedAt),
    isNotNull(experts.familyName),
    isNotNull(experts.givenName),
    isNotNull(experts.firstPublishedAt),
  ];
}

type Db = DrizzleHandle["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface ExpertInsert {
  slug: string;
  familyName: string;
  givenName: string;
  patronymic: string | null;
  userId: string | null;
  professionalRole: string | null;
  credentials: string | null;
  affiliation: string | null;
  bio: string | null;
  photoRef: string | null;
  photoFileId: string | null;
  /** The source's own dates (the old-platform import); left out — now. */
  createdAt?: Date;
  updatedAt?: Date;
}

/** The field patch a PATCH applies. `undefined` means unchanged. */
export interface ExpertPatch {
  slug?: string;
  familyName?: string;
  givenName?: string;
  patronymic?: string | null;
  userId?: string | null;
  professionalRole?: string | null;
  credentials?: string | null;
  affiliation?: string | null;
  bio?: string | null;
  /** `undefined` keeps the current reference; `null` clears it; a string replaces it. */
  photoRef?: string | null;
  /** Moves together with `photoRef`. */
  photoFileId?: string | null;
}

/** The lifecycle columns a publish/retire/restore moves (012-design §2.1). */
export interface ExpertLifecyclePatch {
  status?: "draft" | "published" | "retired";
  deletedAt?: Date | null;
  /** Written by the FIRST publish only; never re-stamped (LD-3). */
  firstPublishedAt?: Date;
}

/** One ACTIVE `event_experts` link of the expert whose visibility is changing. */
export interface ExpertEventSlot {
  linkId: string;
  eventId: string;
  position: number;
}

/**
 * Everything an expert retire/restore preview has to account for (012-design
 * §3.1): every retained event and project link — retired ones included, because
 * a restore between preview and confirmation is exactly the change the
 * fingerprint has to notice — with the opposite endpoint's eligibility inputs,
 * the schools and columns whose own row names the expert, and the lessons whose
 * interactive series does.
 */
export interface ExpertIncident {
  events: {
    relationId: string;
    version: number;
    status: "active" | "retired";
    event: Pick<
      Event,
      "id" | "title" | "state" | "recordStatus" | "cancelledFrom"
    >;
  }[];
  projects: {
    relationId: string;
    version: number;
    status: "active" | "retired";
    role: "curator" | "member";
    project: {
      id: string;
      title: string;
      status: "draft" | "published" | "retired";
      /** It has a public page now: `published` with a result (030 EARS-8 / EARS-17). */
      public: boolean;
    };
  }[];
  schools: ExpertOwnedRow[];
  columns: ExpertOwnedRow[];
  /** The lessons whose interactive series has an option of the expert (024 EARS-35). */
  lessons: ExpertLessonRow[];
}

/** A school or a column: a row that carries the expert itself. */
export interface ExpertOwnedRow {
  id: string;
  version: number;
  status: string;
  title: string;
  slug: string;
}

/** A lesson, with the course state that also decides whether a doctor opens it. */
export interface ExpertLessonRow {
  id: string;
  version: number;
  status: "draft" | "published";
  title: string;
  courseId: string;
  courseStatus: "draft" | "published";
}

@Injectable()
export class ExpertsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: Db) {}

  /** Run `fn` in one audit-attributed transaction. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withRequestAuditContext(this.db, fn);
  }

  /**
   * The §3.1 confirmation transaction, run SERIALIZABLE; a serialization abort
   * is mapped to 412 `LIFECYCLE_IMPACT_STALE` by the caller. Every writer that
   * names an expert updates the expert row first (`claimExperts`,
   * `link-parent-claim.ts`), so an overlapping one aborts this transaction.
   */
  serializableTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withRequestAuditContext(this.db, fn, {
      isolationLevel: "serializable",
    });
  }

  /** {@link discoverIncident} against the pool — the preview's optimistic read. */
  discoverIncidentAnywhere(expertId: string): Promise<ExpertIncident> {
    return this.discoverIncident(this.db, expertId);
  }

  /** Each list in stable id order, so the preview reads the same every time. */
  async discoverIncident(
    tx: Tx | Db,
    expertId: string,
  ): Promise<ExpertIncident> {
    const eventRows = await tx
      .select({
        relationId: eventExperts.id,
        version: eventExperts.version,
        status: eventExperts.status,
        event: {
          id: events.id,
          title: events.title,
          state: events.state,
          recordStatus: events.recordStatus,
          cancelledFrom: events.cancelledFrom,
        },
      })
      .from(eventExperts)
      .innerJoin(events, eq(events.id, eventExperts.eventId))
      .where(eq(eventExperts.expertId, expertId))
      .orderBy(asc(eventExperts.id));

    const projectRows = await tx
      .select({
        relationId: projectExperts.id,
        version: projectExperts.version,
        status: projectExperts.status,
        role: projectExperts.role,
        project: {
          id: projects.id,
          title: projects.title,
          status: projects.status,
          public: sql<boolean>`${projectPubliclyVisible}`,
        },
      })
      .from(projectExperts)
      .innerJoin(projects, eq(projects.id, projectExperts.projectId))
      .where(eq(projectExperts.expertId, expertId))
      .orderBy(asc(projectExperts.id));

    const schools = await tx
      .select({
        id: learningSchools.id,
        version: learningSchools.version,
        status: learningSchools.state,
        title: learningSchools.title,
        slug: learningSchools.slug,
      })
      .from(learningSchools)
      .where(eq(learningSchools.leadExpertId, expertId))
      .orderBy(asc(learningSchools.id));

    const columns = await tx
      .select({
        id: materials.id,
        version: materials.version,
        status: materials.status,
        title: materials.title,
        slug: materials.slug,
      })
      .from(materials)
      .where(eq(materials.expertId, expertId))
      .orderBy(asc(materials.id));

    const lessons = await tx
      .selectDistinct({
        id: learningLessons.id,
        version: learningLessons.version,
        status: learningLessons.state,
        title: learningLessons.title,
        courseId: learningCourses.id,
        courseStatus: learningCourses.state,
      })
      .from(learningSteps)
      .innerJoin(
        learningLessons,
        eq(learningLessons.id, learningSteps.lessonId),
      )
      .innerJoin(
        learningModules,
        eq(learningModules.id, learningLessons.moduleId),
      )
      .innerJoin(
        learningCourses,
        eq(learningCourses.id, learningModules.courseId),
      )
      .where(
        and(
          eq(learningSteps.type, "interactive-series"),
          isNull(learningSteps.removedAt),
          sql`${learningSteps.payload} @> ${JSON.stringify({ options: [{ expertId }] })}::jsonb`,
        ),
      )
      .orderBy(asc(learningLessons.id));

    return {
      events: eventRows,
      projects: projectRows,
      schools,
      columns,
      lessons,
    };
  }

  /**
   * Lock the projects of a retire, ASCENDING by stable id — after the expert and
   * the events, the §3.2 order.
   */
  async lockProjects(tx: Tx, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .select({ id: projects.id })
      .from(projects)
      .where(inArray(projects.id, ids))
      .orderBy(asc(projects.id))
      .for("update");
  }

  /** Serialize allocation of one derived retained slug sequence. */
  async lockSlugSequence(tx: Tx, base: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${base}, 0))`,
    );
  }

  async insert(tx: Tx, values: ExpertInsert): Promise<Expert> {
    const [row] = await tx.insert(experts).values(values).returning();
    if (!row) throw new Error("expert insert returned no row");
    return row;
  }

  /**
   * 029 EARS-4 — the `published` experts, read live. `published` excludes
   * drafts and retired rows by itself (`experts_retired_iff_deleted`).
   */
  async countPublished(): Promise<number> {
    const [row] = await this.db
      .select({ value: count() })
      .from(experts)
      .where(eq(experts.status, "published"));
    return Number(row?.value ?? 0);
  }

  /** 031 EARS-1 — one public expert by id or slug: the same rows the list holds. */
  async findPublic(
    key: { id: string } | { slug: string },
  ): Promise<Expert | null> {
    const [row] = await this.db
      .select()
      .from(experts)
      .where(
        and(
          "id" in key ? eq(experts.id, key.id) : eq(experts.slug, key.slug),
          ...publicExpertFilters(),
        ),
      );
    return row ?? null;
  }

  /**
   * 029 EARS-16 / 050 EARS-19 — the public experts list: the first `limit`
   * matches by `first_published_at`, then slug; both totals; the options of the
   * facet «Проект». Besides `published` (which already excludes drafts and
   * retired rows), a content-removed row and a row with no display name are
   * excluded explicitly, mirroring the 012 public projection rather than
   * relying on `experts_content_removed_shape` alone.
   */
  async listPublished(
    query: PublicExpertListQuery,
  ): Promise<PublishedExpertList> {
    const search = textSearchCondition(
      [experts.familyName, experts.givenName, experts.patronymic],
      query.q,
    );
    const projectOptions = await this.publicExpertProjectOptions(
      query.project,
      search,
    );
    // A picked value that is no option of the list is ignored (050 EARS-10).
    const known = new Set(projectOptions.map((option) => option.value));
    const pickedProjects = query.project.filter((slug) => known.has(slug));
    const matches = and(
      search,
      pickedProjects.length === 0
        ? undefined
        : inArray(
            experts.id,
            this.db
              .select({ id: projectExperts.expertId })
              .from(projectExperts)
              .innerJoin(projects, eq(projects.id, projectExperts.projectId))
              .where(
                and(
                  ...publicExpertProjectLinkFilters(),
                  inArray(projects.slug, pickedProjects),
                ),
              ),
          ),
    );
    const [rows, totals] = await Promise.all([
      this.db
        .select()
        .from(experts)
        .where(and(...publicExpertFilters(), matches))
        .orderBy(...PUBLIC_EXPERT_ORDER)
        .limit(query.limit),
      this.db
        .select({
          listTotal: count(),
          total: matches
            ? sql<number>`(count(*) FILTER (WHERE ${matches}))::int`
            : count(),
        })
        .from(experts)
        .where(and(...publicExpertFilters())),
    ]);
    return {
      rows,
      total: totals[0]!.total,
      listTotal: totals[0]!.listTotal,
      projectOptions,
      pickedProjects,
    };
  }

  /**
   * 032 EARS-31 — the public experts with an active link to a public project of
   * the organisation or, with `eventsAt`, to one of its events that stands in a
   * group of 031 EARS-3 at that moment: one query, the order of
   * {@link listPublished}, one total.
   */
  async listOfOrganisation(
    organisationId: string,
    limit: number,
    eventsAt: Date | null,
  ): Promise<{ rows: Expert[]; total: number }> {
    const ofProjects = inArray(
      experts.id,
      this.db
        .select({ id: projectExperts.expertId })
        .from(projectExperts)
        .innerJoin(projects, eq(projects.id, projectExperts.projectId))
        .where(
          and(
            ...publicExpertProjectLinkFilters(),
            inArray(
              projects.id,
              projectIdsOfOrganisation(this.db, organisationId),
            ),
          ),
        ),
    );
    const ofEvents =
      eventsAt &&
      inArray(
        experts.id,
        this.db
          .select({ id: eventExperts.expertId })
          .from(eventExperts)
          .innerJoin(events, eq(events.id, eventExperts.eventId))
          .where(
            and(
              eq(eventExperts.status, "active"),
              inBroadcastGroup(eventsAt),
              inArray(
                events.id,
                eventIdsOfOrganisation(this.db, organisationId),
              ),
            ),
          ),
      );
    const where = and(
      ...publicExpertFilters(),
      ofEvents ? or(ofProjects, ofEvents) : ofProjects,
    );
    const [rows, totals] = await Promise.all([
      this.db
        .select()
        .from(experts)
        .where(where)
        .orderBy(...PUBLIC_EXPERT_ORDER)
        .limit(limit),
      this.db.select({ value: count() }).from(experts).where(where),
    ]);
    return { rows, total: totals[0]!.value };
  }

  /**
   * 050 EARS-4 / EARS-19 — the public projects public experts take part in,
   * alphabetical, each with the experts it has under the search (the list has
   * no other facet). A project without a match stays at `0`; the picked ones
   * come before the cap.
   */
  private async publicExpertProjectOptions(
    picked: readonly string[],
    search: SQL | undefined,
  ): Promise<PublishedExpertList["projectOptions"]> {
    const options = this.db
      .select({
        value: projects.slug,
        label: projects.title,
        count: (search
          ? sql<number>`(count(DISTINCT ${experts.id}) FILTER (WHERE ${search}))::int`
          : sql<number>`count(DISTINCT ${experts.id})::int`
        ).as("matches"),
      })
      .from(projectExperts)
      .innerJoin(projects, eq(projects.id, projectExperts.projectId))
      .innerJoin(experts, eq(experts.id, projectExperts.expertId))
      .where(and(...publicExpertFilters(), ...publicExpertProjectLinkFilters()))
      .groupBy(projects.id)
      .orderBy(
        ...(picked.length > 0
          ? [desc(inArray(projects.slug, [...picked]))]
          : []),
        asc(projects.title),
        asc(projects.slug),
      )
      .limit(PUBLIC_LIST_FACET_OPTIONS_MAX)
      .as("options");
    return this.db
      .select()
      .from(options)
      .orderBy(asc(options.label), asc(options.value));
  }

  /**
   * 029 EARS-16 — each expert's first public project, in ONE query for the
   * whole page: exactly the filters and order of the reverse traversal
   * `GET /v1/public/experts/:key/projects`
   * (`ProjectExpertsRepository.listProjectsForExpert`), first row per expert
   * via `DISTINCT ON (expert_id)`. With `picked` only those projects count, so
   * the card names a project the visitor chose (050). An expert with no such
   * project is absent from the map.
   */
  async firstPublicProjects(
    expertIds: readonly string[],
    picked: readonly string[] = [],
  ): Promise<Map<string, { slug: string; title: string }>> {
    if (expertIds.length === 0) return new Map();
    const rows = await this.db
      .selectDistinctOn([projectExperts.expertId], {
        expertId: projectExperts.expertId,
        slug: projects.slug,
        title: projects.title,
      })
      .from(projectExperts)
      .innerJoin(projects, eq(projects.id, projectExperts.projectId))
      .where(
        and(
          inArray(projectExperts.expertId, [...expertIds]),
          ...publicExpertProjectLinkFilters(),
          picked.length > 0 ? inArray(projects.slug, [...picked]) : undefined,
        ),
      )
      .orderBy(asc(projectExperts.expertId), ...publicExpertProjectOrder());
    return new Map(
      rows.map((row) => [row.expertId, { slug: row.slug, title: row.title }]),
    );
  }

  async findById(id: string): Promise<Expert | null> {
    const [row] = await this.db
      .select()
      .from(experts)
      .where(eq(experts.id, id));
    return row ?? null;
  }

  /** Read the row FOR UPDATE inside a transaction — the PATCH concurrency boundary. */
  async lockById(tx: Tx, id: string): Promise<Expert | null> {
    const [row] = await tx
      .select()
      .from(experts)
      .where(eq(experts.id, id))
      .for("update");
    return row ?? null;
  }

  /** Lock the requested User and return whether another Expert already owns it. */
  async lockUserAndFindOwner(
    tx: Tx,
    userId: string,
    exceptExpertId?: string,
  ): Promise<{ exists: boolean; owned: boolean }> {
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");
    if (!user) return { exists: false, owned: false };

    const ownerWhere = exceptExpertId
      ? and(eq(experts.userId, userId), ne(experts.id, exceptExpertId))
      : eq(experts.userId, userId);
    const [owner] = await tx
      .select({ id: experts.id })
      .from(experts)
      .where(ownerWhere)
      .limit(1);
    return { exists: true, owned: Boolean(owner) };
  }

  /** Optimistic pre-flight used before media normalization/upload. */
  async userLinkStateAnywhere(
    userId: string,
    exceptExpertId?: string,
  ): Promise<{ exists: boolean; owned: boolean }> {
    const [user] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!user) return { exists: false, owned: false };
    const ownerWhere = exceptExpertId
      ? and(eq(experts.userId, userId), ne(experts.id, exceptExpertId))
      : eq(experts.userId, userId);
    const [owner] = await this.db
      .select({ id: experts.id })
      .from(experts)
      .where(ownerWhere)
      .limit(1);
    return { exists: true, owned: Boolean(owner) };
  }

  /**
   * Whether `slug` is held by any retained row — including
   * an editorially removed one (012-design §2.4): a removed expert permanently
   * keeps its slug, so the public URL can never later resolve to a different
   * person.
   */
  async slugTaken(tx: Tx | Db, slug: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: experts.id })
      .from(experts)
      .where(eq(experts.slug, slug))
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
    patch: ExpertPatch,
  ): Promise<Expert | null> {
    const [row] = await tx
      .update(experts)
      .set({
        ...patch,
        version: sql`${experts.version} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(experts.id, id), eq(experts.version, expectedVersion)))
      .returning();
    return row ?? null;
  }

  /**
   * The shared admin list read (012-design §5.1) with LD-6's search: offset
   * pagination, `ILIKE '%q%'` over structured names and `slug` served by pg_trgm
   * GIN indexes, explicit status filter, retired rows excluded
   * unless asked for. The predicate is SQL, never a full-roster scan filtered in
   * application code (EARS-15).
   */
  /**
   * Move the row's LIFECYCLE and bump `version`, guarded by the expected
   * version. Separate from {@link updateVersioned} because a lifecycle move
   * writes columns a PATCH may never touch — `status`, `deleted_at` and the
   * write-once `first_published_at` (012-design §2.1/LD-3).
   */
  async transitionVersioned(
    tx: Tx,
    id: string,
    expectedVersion: number,
    patch: ExpertLifecyclePatch,
  ): Promise<Expert | null> {
    const [row] = await tx
      .update(experts)
      .set({
        ...patch,
        version: sql`${experts.version} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(experts.id, id), eq(experts.version, expectedVersion)))
      .returning();
    return row ?? null;
  }

  /**
   * Every ACTIVE `event_experts` link this expert holds — the slots that BECOME
   * visible the moment the expert is published (012-design §4).
   *
   * Read before any lock is taken, so the publish command knows which parent
   * events it must lock; re-read under those locks to prove the set did not
   * move. Ascending by event id so the caller's lock order is already decided.
   */
  async activeEventSlots(
    tx: Tx | Db,
    expertId: string,
  ): Promise<ExpertEventSlot[]> {
    return tx
      .select({
        linkId: eventExperts.id,
        eventId: eventExperts.eventId,
        position: eventExperts.position,
      })
      .from(eventExperts)
      .where(
        and(
          eq(eventExperts.expertId, expertId),
          eq(eventExperts.status, "active"),
          isNull(eventExperts.deletedAt),
        ),
      )
      .orderBy(asc(eventExperts.eventId), asc(eventExperts.id));
  }

  /**
   * Lock the parent events of a visibility change, ASCENDING by stable id.
   *
   * Sorted and de-duplicated HERE so no call site can establish a second order:
   * the combined speaker projection of an event is recomputed under this lock,
   * and two publishes racing over the same two events must queue, not deadlock.
   */
  async lockEvents(tx: Tx, ids: string[]): Promise<string[]> {
    const ordered = [...new Set(ids)].sort();
    if (ordered.length === 0) return [];
    const rows = await tx
      .select({ id: events.id })
      .from(events)
      .where(inArray(events.id, ordered))
      .orderBy(asc(events.id))
      .for("update");
    return rows.map((row) => row.id);
  }

  async list(
    query: AdminTaxonomyListQuery,
  ): Promise<{ rows: Expert[]; total: number }> {
    const filters = [];
    if (query.status) {
      filters.push(eq(experts.status, query.status));
    } else if (!query.includeRetired) {
      filters.push(isNull(experts.deletedAt));
    }
    if (query.q) {
      // NFKC first: two visually identical inputs (a composed «й» and its
      // decomposed twin) must behave the same, and the stored column is NFKC
      // too, so normalizing here is what makes the comparison honest rather
      // than a lucky byte match (012-design §2.2 LD-6).
      const pattern = `%${escapeLike(query.q.normalize("NFKC"))}%`;
      filters.push(
        or(
          ilike(experts.familyName, pattern),
          ilike(experts.givenName, pattern),
          ilike(experts.patronymic, pattern),
          ilike(experts.slug, pattern),
        ),
      );
    }
    const where = filters.length > 0 ? and(...filters) : undefined;

    const rows = await this.db
      .select()
      .from(experts)
      .where(where)
      // Stable total order ending in id — two rows updated in the same
      // millisecond must not swap places between pages.
      .orderBy(
        asc(experts.familyName),
        asc(experts.givenName),
        asc(experts.patronymic),
        asc(experts.id),
      )
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    const [totals] = await this.db
      .select({ value: count() })
      .from(experts)
      .where(where);
    return { rows, total: Number(totals?.value ?? 0) };
  }

  /**
   * Expert-owned User selector. A LEFT JOIN makes eligibility one SQL predicate:
   * no retained Expert owns the User, or the sole owner is the Expert currently
   * being edited. The retained uniqueness index is the final write-race guard.
   */
  async listEligibleUsers(query: EligibleExpertUserQuery): Promise<{
    rows: EligibleExpertUserOption[];
    total: number;
  }> {
    const filters = [
      eq(users.recordStatus, "active"),
      isNull(users.deletedAt),
      isNull(users.deactivatedAt),
      query.currentExpertId
        ? or(isNull(experts.id), eq(experts.id, query.currentExpertId))!
        : isNull(experts.id),
    ];
    if (query.q) {
      const pattern = `%${escapeLike(query.q.normalize("NFKC"))}%`;
      filters.push(
        or(
          ilike(users.displayName, pattern),
          ilike(users.email, pattern),
          ilike(users.phone, pattern),
        )!,
      );
    }
    const where = and(...filters);
    // `users_email_or_phone` guarantees this expression is non-null. Expose one
    // operator label rather than ambiguous nullable contact fields.
    const identifier = sql<string>`coalesce(${users.email}::text, ${users.phone})`;
    // An edit must never page away its already-selected option. Pin only the
    // current Expert's linked User; every other eligible row keeps the ordinary
    // displayName → identifier → id order and therefore stable offset paging.
    const stableOrder = [
      asc(users.displayName),
      asc(identifier),
      asc(users.id),
    ];
    const order = query.currentExpertId
      ? [
          asc(
            sql<number>`case when ${experts.id} = ${query.currentExpertId} then 0 else 1 end`,
          ),
          ...stableOrder,
        ]
      : stableOrder;
    const selection = {
      id: users.id,
      displayName: users.displayName,
      identifier,
    };
    const rows = await this.db
      .select(selection)
      .from(users)
      .leftJoin(experts, eq(experts.userId, users.id))
      .where(where)
      .orderBy(...order)
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    const [totals] = await this.db
      .select({ value: count() })
      .from(users)
      .leftJoin(experts, eq(experts.userId, users.id))
      .where(where);
    return { rows, total: Number(totals?.value ?? 0) };
  }
}

/** Escape the LIKE wildcards so a search for `100%` is a literal search. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
