import { Inject, Injectable } from "@nestjs/common";
import {
  and,
  asc,
  count,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import type { DrizzleHandle, Event, Organisation } from "@ds/db";
import {
  eventOrganisations,
  events,
  experts,
  expertPubliclyVisible,
  learningCourses,
  learningLessons,
  learningModules,
  learningSteps,
  materials,
  organisationRoleAssignments,
  organisationRoles,
  organisations,
  projectOrganisations,
  projects,
} from "@ds/db";
import type { OrganisationRoleRef } from "@ds/schemas";
import {
  ORGANISATION_SIMILAR_LIMIT,
  type OrganisationAdminListQuery,
  type OrganisationSimilarQuery,
} from "@ds/schemas";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { withRequestAuditContext } from "../audit/audit-context.tx.js";
import { projectPubliclyVisible } from "./project-public-visibility.js";

// 032 EARS-1, EARS-2 (#3492; 012 EARS-4, #1286) — Drizzle data access for the
// `organisations` aggregate and its `organisation_role_assignments` role set,
// shaped exactly like `ProjectsRepository` / `ExpertsRepository`: every mutating
// path runs through `withRequestAuditContext`, so feature 010's capture trigger
// attributes the resulting `data.organisations.*` ledger rows to the acting
// admin without this layer knowing who that is. An organisation's title and
// website are ordinary audited columns (012-design §6) — no masked-column
// registry entry.

type Db = DrizzleHandle["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface OrganisationInsert {
  slug: string;
  title: string;
  websiteUrl: string | null;
  logoFileId: string | null;
  description: string | null;
  publicNameVisible: boolean;
  publicLogoVisible: boolean;
  catalogueHidden: boolean;
  /** The source's own dates (the old-platform import); left out — now. */
  createdAt?: Date;
  updatedAt?: Date;
}

/** The field patch a PATCH applies. `undefined` means unchanged. */
export interface OrganisationPatch {
  title?: string;
  websiteUrl?: string | null;
  description?: string | null;
  publicNameVisible?: boolean;
  publicLogoVisible?: boolean;
  catalogueHidden?: boolean;
  /** `undefined` keeps the current file; `null` unlinks it; an id replaces it. */
  logoFileId?: string | null;
}

/** The lifecycle columns a publish/retire/restore moves (012-design §2.1). */
export interface OrganisationLifecyclePatch {
  status?: "draft" | "published" | "retired";
  deletedAt?: Date | null;
  /** Written by the FIRST publish only; never re-stamped (LD-3). */
  firstPublishedAt?: Date;
}

/**
 * 032 EARS-7 — every retained row that names the organisation on a public read,
 * hidden and retired ones included, with what decides whether it is public now:
 * its project and event links, the courses and lesson steps it is the partner
 * of (023 EARS-22, 024 EARS-16) and the materials that carry it (048 EARS-19).
 *
 * Not here, because no public read names an organisation through them:
 * memberships and points postings. Its role set is replaced only together with
 * its own `version`, which the envelope binds already.
 */
export interface OrganisationIncident {
  projects: {
    relationId: string;
    version: number;
    status: "active" | "retired";
    /** It has a public page now (030 EARS-8). */
    project: { id: string; title: string; public: boolean };
  }[];
  events: {
    relationId: string;
    version: number;
    status: "active" | "retired";
    event: Pick<
      Event,
      "id" | "title" | "state" | "recordStatus" | "cancelledFrom"
    >;
  }[];
  courses: {
    id: string;
    version: number;
    state: "draft" | "published";
    title: string;
    slug: string;
  }[];
  steps: {
    id: string;
    version: number;
    removed: boolean;
    lesson: { id: string; title: string; state: "draft" | "published" };
    course: { id: string; state: "draft" | "published" };
  }[];
  materials: {
    id: string;
    version: number;
    title: string;
    slug: string;
    /** Published, and a column only while its author is public (048 EARS-11). */
    public: boolean;
  }[];
}

@Injectable()
export class OrganisationsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly handle: Db) {}

  /** The pool handle, for reads outside a transaction. */
  db(): Db {
    return this.handle;
  }

  /** Run `fn` in one audit-attributed transaction. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withRequestAuditContext(this.handle, fn);
  }

  /**
   * The §3.1 confirmation transaction, run SERIALIZABLE; a serialization abort
   * is mapped to 412 `LIFECYCLE_IMPACT_STALE` by the caller. Every writer that
   * names an organisation updates its row first (`claimOrganisations`,
   * `link-parent-claim.ts`), so an overlapping one aborts this transaction.
   */
  serializableTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withRequestAuditContext(this.handle, fn, {
      isolationLevel: "serializable",
    });
  }

  /** Each list in the order the preview shows it, so it reads the same every time. */
  async discoverIncident(
    tx: Tx | Db,
    organisationId: string,
  ): Promise<OrganisationIncident> {
    const projectRows = await tx
      .select({
        relationId: projectOrganisations.id,
        version: projectOrganisations.version,
        status: projectOrganisations.status,
        project: {
          id: projects.id,
          title: projects.title,
          public: sql<boolean>`${projectPubliclyVisible}`,
        },
      })
      .from(projectOrganisations)
      .innerJoin(projects, eq(projects.id, projectOrganisations.projectId))
      .where(eq(projectOrganisations.organisationId, organisationId))
      .orderBy(asc(projects.title), asc(projectOrganisations.id));

    const eventRows = await tx
      .select({
        relationId: eventOrganisations.id,
        version: eventOrganisations.version,
        status: eventOrganisations.status,
        event: {
          id: events.id,
          title: events.title,
          state: events.state,
          recordStatus: events.recordStatus,
          cancelledFrom: events.cancelledFrom,
        },
      })
      .from(eventOrganisations)
      .innerJoin(events, eq(events.id, eventOrganisations.eventId))
      .where(eq(eventOrganisations.organisationId, organisationId))
      .orderBy(asc(events.title), asc(eventOrganisations.id));

    const courses = await tx
      .select({
        id: learningCourses.id,
        version: learningCourses.version,
        state: learningCourses.state,
        title: learningCourses.title,
        slug: learningCourses.slug,
      })
      .from(learningCourses)
      .where(eq(learningCourses.partnerOrganisationId, organisationId))
      .orderBy(asc(learningCourses.title), asc(learningCourses.id));

    const steps = await tx
      .select({
        id: learningSteps.id,
        version: learningSteps.version,
        removed: sql<boolean>`${learningSteps.removedAt} IS NOT NULL`,
        lesson: {
          id: learningLessons.id,
          title: learningLessons.title,
          state: learningLessons.state,
        },
        course: { id: learningCourses.id, state: learningCourses.state },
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
      .where(eq(learningSteps.partnerOrganisationId, organisationId))
      .orderBy(asc(learningLessons.title), asc(learningSteps.id));

    const materialRows = await tx
      .select({
        id: materials.id,
        version: materials.version,
        title: materials.title,
        slug: materials.slug,
        public: sql<boolean>`(${materials.status} = 'published' AND (${materials.kind} = 'news' OR coalesce(${expertPubliclyVisible}, false)))`,
      })
      .from(materials)
      .leftJoin(experts, eq(experts.id, materials.expertId))
      .where(eq(materials.partnerOrganisationId, organisationId))
      .orderBy(asc(materials.title), asc(materials.id));

    return {
      projects: projectRows,
      events: eventRows,
      courses,
      steps,
      materials: materialRows,
    };
  }

  /** Serialize allocation of one derived retained slug sequence. */
  async lockSlugSequence(tx: Tx, base: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${base}, 0))`,
    );
  }

  async insert(tx: Tx, values: OrganisationInsert): Promise<Organisation> {
    const [row] = await tx.insert(organisations).values(values).returning();
    if (!row) throw new Error("partner insert returned no row");
    return row;
  }

  async findById(id: string): Promise<Organisation | null> {
    const [row] = await this.handle
      .select()
      .from(organisations)
      .where(eq(organisations.id, id));
    return row ?? null;
  }

  /** Read the row FOR UPDATE inside a transaction — the PATCH concurrency boundary. */
  async lockById(tx: Tx, id: string): Promise<Organisation | null> {
    const [row] = await tx
      .select()
      .from(organisations)
      .where(eq(organisations.id, id))
      .for("update");
    return row ?? null;
  }

  /**
   * Whether `slug` is held by any retained row, retired ones included
   * (012-design §2.1): a retired partner permanently keeps its
   * slug, so the public URL can never later resolve to a different organization.
   */
  async slugTaken(tx: Tx | Db, slug: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: organisations.id })
      .from(organisations)
      .where(eq(organisations.slug, slug))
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
    patch: OrganisationPatch,
  ): Promise<Organisation | null> {
    const [row] = await tx
      .update(organisations)
      .set({
        ...patch,
        version: sql`${organisations.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(organisations.id, id),
          eq(organisations.version, expectedVersion),
        ),
      )
      .returning();
    return row ?? null;
  }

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
    patch: OrganisationLifecyclePatch,
  ): Promise<Organisation | null> {
    const [row] = await tx
      .update(organisations)
      .set({
        ...patch,
        version: sql`${organisations.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(organisations.id, id),
          eq(organisations.version, expectedVersion),
        ),
      )
      .returning();
    return row ?? null;
  }

  /**
   * The shared admin list read (012-design §5.1) with LD-6's search: offset
   * pagination, `ILIKE '%q%'` over `title` and `slug` served by the pg_trgm GIN
   * indexes from this vertical's migration, explicit status filter, retired rows
   * excluded unless asked for. The predicate is SQL, never a full-roster scan
   * filtered in application code (EARS-15).
   */
  // ── 032 EARS-2: the role set ───────────────────────────────────────────

  /**
   * The requested roles with their status, read FOR SHARE: role retirement
   * (EARS-4) takes the role row lock before checking holders, so a role
   * validated here cannot be retired under this transaction.
   */
  async lockRoles(
    tx: Tx | Db,
    ids: readonly string[],
  ): Promise<{ id: string; status: "active" | "retired" }[]> {
    if (ids.length === 0) return [];
    return tx
      .select({ id: organisationRoles.id, status: organisationRoles.status })
      .from(organisationRoles)
      .where(inArray(organisationRoles.id, [...ids]))
      .for("share");
  }

  /** The requested roles with their status, unlocked (optimistic pre-check). */
  async readRoles(
    tx: Tx | Db,
    ids: readonly string[],
  ): Promise<{ id: string; status: "active" | "retired" }[]> {
    if (ids.length === 0) return [];
    return tx
      .select({ id: organisationRoles.id, status: organisationRoles.status })
      .from(organisationRoles)
      .where(inArray(organisationRoles.id, [...ids]));
  }

  /** The role ids `organisationId` holds now. */
  async heldRoleIds(tx: Tx | Db, organisationId: string): Promise<string[]> {
    const rows = await tx
      .select({ roleId: organisationRoleAssignments.roleId })
      .from(organisationRoleAssignments)
      .where(eq(organisationRoleAssignments.organisationId, organisationId));
    return rows.map((r) => r.roleId);
  }

  /** Replace the set: delete the missing assignments, insert the new ones. */
  async replaceRoles(
    tx: Tx,
    organisationId: string,
    roleIds: readonly string[],
  ): Promise<void> {
    const keep = [...roleIds];
    await tx
      .delete(organisationRoleAssignments) // retained-data-ok: a role set is a membership join, replaced delete-missing + insert-new by design (032-design §Data model); each removal is a feature-010 ledger row (EARS-13)
      .where(
        keep.length > 0
          ? and(
              eq(organisationRoleAssignments.organisationId, organisationId),
              notInArray(organisationRoleAssignments.roleId, keep),
            )
          : eq(organisationRoleAssignments.organisationId, organisationId),
      );
    if (keep.length > 0) {
      await tx
        .insert(organisationRoleAssignments)
        .values(keep.map((roleId) => ({ organisationId, roleId })))
        .onConflictDoNothing();
    }
  }

  /** The held roles of each organisation, ordered by title (retired ones included). */
  async rolesFor(
    tx: Tx | Db,
    organisationIds: readonly string[],
  ): Promise<Map<string, OrganisationRoleRef[]>> {
    const out = new Map<string, OrganisationRoleRef[]>();
    if (organisationIds.length === 0) return out;
    const rows = await tx
      .select({
        organisationId: organisationRoleAssignments.organisationId,
        id: organisationRoles.id,
        slug: organisationRoles.slug,
        title: organisationRoles.title,
        status: organisationRoles.status,
      })
      .from(organisationRoleAssignments)
      .innerJoin(
        organisationRoles,
        eq(organisationRoles.id, organisationRoleAssignments.roleId),
      )
      .where(
        inArray(organisationRoleAssignments.organisationId, [
          ...organisationIds,
        ]),
      )
      .orderBy(asc(organisationRoles.title), asc(organisationRoles.id));
    for (const { organisationId, ...role } of rows) {
      const list = out.get(organisationId) ?? [];
      list.push(role);
      out.set(organisationId, list);
    }
    return out;
  }

  async list(
    query: OrganisationAdminListQuery,
  ): Promise<{ rows: Organisation[]; total: number }> {
    const filters = [];
    if (query.status) {
      filters.push(eq(organisations.status, query.status));
    } else if (!query.includeRetired) {
      filters.push(isNull(organisations.deletedAt));
    }
    if (query.roleId) {
      filters.push(
        exists(
          this.handle
            .select({ one: sql`1` })
            .from(organisationRoleAssignments)
            .where(
              and(
                eq(
                  organisationRoleAssignments.organisationId,
                  organisations.id,
                ),
                eq(organisationRoleAssignments.roleId, query.roleId),
              ),
            ),
        ),
      );
    }
    if (query.q) {
      // NFKC first: two visually identical inputs (a composed «й» and its
      // decomposed twin) must behave the same, and the stored column is NFKC
      // too, so normalizing here is what makes the comparison honest rather
      // than a lucky byte match (012-design §2.2 LD-6).
      const pattern = `%${escapeLike(query.q.normalize("NFKC"))}%`;
      filters.push(
        or(
          ilike(organisations.title, pattern),
          ilike(organisations.slug, pattern),
        ),
      );
    }
    const where = filters.length > 0 ? and(...filters) : undefined;

    const rows = await this.handle
      .select()
      .from(organisations)
      .where(where)
      // Stable total order ending in id — two rows updated in the same
      // millisecond must not swap places between pages.
      .orderBy(asc(organisations.title), asc(organisations.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    const [totals] = await this.handle
      .select({ value: count() })
      .from(organisations)
      .where(where);
    return { rows, total: Number(totals?.value ?? 0) };
  }

  /**
   * 032 EARS-10 — the look-alikes among ALL retained rows. The stored value and
   * the asked one go through the same SQL expression, so the two sides of a
   * comparison cannot drift apart.
   */
  async similar(
    query: OrganisationSimilarQuery,
  ): Promise<{ id: string; title: string }[]> {
    const matches: SQL[] = [];
    if (query.title !== undefined) {
      matches.push(
        sql`${titleKey(organisations.title)} = ${titleKey(sql`${query.title}::text`)}`,
      );
    }
    if (query.websiteUrl !== undefined) {
      matches.push(
        sql`${hostKey(organisations.websiteUrl)} = ${hostKey(sql`${query.websiteUrl}::text`)}`,
      );
    }
    // No criterion must never read as «every organisation».
    if (matches.length === 0) return [];
    return this.handle
      .select({ id: organisations.id, title: organisations.title })
      .from(organisations)
      .where(
        and(
          or(...matches),
          query.excludeId ? ne(organisations.id, query.excludeId) : undefined,
        ),
      )
      .orderBy(asc(organisations.title), asc(organisations.id))
      .limit(ORGANISATION_SIMILAR_LIMIT);
  }
}

const titleKey = (value: SQLWrapper): SQL => sql`lower(trim(${value}))`;

/** The host of an https address without user, port and one leading `www.`. */
const hostKey = (value: SQLWrapper): SQL =>
  sql`regexp_replace(lower(substring(${value} from '^https://(?:[^/?#@]*@)?([^/?#:]+)')), '^www[.]', '')`;

/** Escape the LIKE wildcards so a search for `100%` is a literal search. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
