import { Inject, Injectable } from "@nestjs/common";
import { and, asc, count, eq, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { DrizzleHandle, Event, EventOrganisation } from "@ds/db";
import {
  claimEvents,
  claimOrganisations,
  eventOrganisations,
  events,
  organisationRoleAssignments,
  organisationRoles,
  organisations,
  partnershipLevels,
} from "@ds/db";
import type {
  EventPartnerAdminListQuery,
  PartnershipLevelListQuery,
} from "@ds/schemas";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { withRequestAuditContext } from "../audit/audit-context.tx.js";
import { withRelationConflictMapping } from "./taxonomy.errors.js";

// ADR-0016 design §2.17 (#4609) — Drizzle data access for the
// `event_organisations` join, the event twin of `project-partners.repository`.
//
// The invariant is the project link's: at most one ACTIVE primary per event, a
// statement about ONE event's rows. Locking the parent event and then its
// relation set is the whole argument, in the same lock-order shape (parent
// first, its relation rows second, ascending stable id) as every other join.

type Db = DrizzleHandle["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The lifecycle facts a link decision needs about its organisation endpoint. */
export interface PartnerLifecycle {
  id: string;
  status: "draft" | "published" | "retired";
  deletedAt: Date | null;
}

/** One relation plus both endpoints' display forms — the admin projection input. */
export interface EventPartnerRow {
  relation: EventOrganisation;
  event: { id: string; slug: string; title: string };
  partner: { id: string; slug: string; title: string };
  role: { id: string; title: string };
  level: { id: string; title: string } | null;
}

/** One incident link plus both endpoints' lifecycle — the §3.1 preview input. */
export interface EventPartnerIncidentRow {
  relation: EventOrganisation;
  event: { id: string; title: string; state: string };
  partner: {
    id: string;
    title: string;
    status: "draft" | "published" | "retired";
  };
}

/** The field patch a write applies. `undefined` means unchanged. */
export interface EventPartnerPatch {
  roleId?: string;
  /** `null` clears the level. */
  partnershipLevelId?: string | null;
  /** `null` clears the note. */
  note?: string | null;
  isPrimary?: boolean;
  status?: "active" | "retired";
  deletedAt?: Date | null;
}

/** One partnership level of the reference book. */
export interface PartnershipLevelRow {
  id: string;
  slug: string;
  title: string;
  position: number;
  status: "active" | "retired";
}

const levels = alias(partnershipLevels, "link_level");

@Injectable()
export class EventPartnersRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: Db) {}

  /** Run `fn` in one audit-attributed transaction (feature 010 attribution). */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withRequestAuditContext(this.db, fn);
  }

  /**
   * The §3.1 retire/restore confirmation transaction, SERIALIZABLE — the same
   * reasoning as `ProjectPartnersRepository.serializableTransaction`: a link
   * writer's claim on the event and organisation rows is what aborts it.
   */
  serializableTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withRequestAuditContext(this.db, fn, {
      isolationLevel: "serializable",
    });
  }

  /** {@link discoverIncident} against the pool — the preview's optimistic read. */
  discoverIncidentAnywhere(
    eventId: string,
    partnerId: string,
  ): Promise<EventPartnerIncidentRow[]> {
    return this.discoverIncident(this.db, eventId, partnerId);
  }

  /**
   * Every retained link either endpoint of the target is part of — retired
   * ones included — with both endpoints' lifecycle (012-design §3.1).
   */
  async discoverIncident(
    tx: Tx | Db,
    eventId: string,
    partnerId: string,
  ): Promise<EventPartnerIncidentRow[]> {
    return tx
      .select({
        relation: eventOrganisations,
        event: {
          id: events.id,
          title: events.title,
          state: sql<string>`${events.state}::text`,
        },
        partner: {
          id: organisations.id,
          title: organisations.title,
          status: organisations.status,
        },
      })
      .from(eventOrganisations)
      .innerJoin(events, eq(events.id, eventOrganisations.eventId))
      .innerJoin(
        organisations,
        eq(organisations.id, eventOrganisations.organisationId),
      )
      .where(
        or(
          eq(eventOrganisations.eventId, eventId),
          eq(eventOrganisations.organisationId, partnerId),
        ),
      )
      .orderBy(asc(eventOrganisations.id));
  }

  /** Step 1 of the lock order: the parent event, claimed (`link-parent-claim.ts`). */
  lockEvents(tx: Tx, ids: string[]): Promise<Event[]> {
    return claimEvents(tx, ids);
  }

  /** Step 2: every relation of the event, FOR UPDATE, ascending relation id. */
  async lockRelationsOfEvent(
    tx: Tx,
    eventId: string,
  ): Promise<EventOrganisation[]> {
    return tx
      .select()
      .from(eventOrganisations)
      .where(eq(eventOrganisations.eventId, eventId))
      .orderBy(asc(eventOrganisations.id))
      .for("update");
  }

  /** The organisation endpoint, claimed after the event. */
  async claimPartner(tx: Tx, id: string): Promise<PartnerLifecycle | null> {
    const [row] = await claimOrganisations(tx, [id]);
    return row ?? null;
  }

  /** Whether `roleId` is one of the ACTIVE 032 roles the organisation holds. */
  async organisationHoldsActiveRole(
    tx: Tx,
    organisationId: string,
    roleId: string,
  ): Promise<boolean> {
    const [row] = await tx
      .select({ roleId: organisationRoleAssignments.roleId })
      .from(organisationRoleAssignments)
      .innerJoin(
        organisationRoles,
        eq(organisationRoles.id, organisationRoleAssignments.roleId),
      )
      .where(
        and(
          eq(organisationRoleAssignments.organisationId, organisationId),
          eq(organisationRoleAssignments.roleId, roleId),
          eq(organisationRoles.status, "active"),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** Whether `levelId` names an ACTIVE partnership level. */
  async levelIsActive(tx: Tx, levelId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: partnershipLevels.id })
      .from(partnershipLevels)
      .where(
        and(
          eq(partnershipLevels.id, levelId),
          eq(partnershipLevels.status, "active"),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async insert(
    tx: Tx,
    values: {
      eventId: string;
      partnerId: string;
      roleId: string;
      partnershipLevelId: string | null;
      note: string | null;
      isPrimary: boolean;
    },
  ): Promise<EventOrganisation> {
    return withRelationConflictMapping(async () => {
      const [row] = await tx
        .insert(eventOrganisations)
        .values({
          eventId: values.eventId,
          organisationId: values.partnerId,
          roleId: values.roleId,
          partnershipLevelId: values.partnershipLevelId,
          note: values.note,
          isPrimary: values.isPrimary,
        })
        .returning();
      if (!row) throw new Error("event_partner insert returned no row");
      return row;
    });
  }

  async findById(id: string): Promise<EventOrganisation | null> {
    const [row] = await this.db
      .select()
      .from(eventOrganisations)
      .where(eq(eventOrganisations.id, id));
    return row ?? null;
  }

  /**
   * Whether the `(eventId, partnerId)` pair is already held by a RETAINED row
   * other than `exceptId` — a retired relation is RESTORED, never reinserted.
   */
  async pairTaken(
    tx: Tx,
    eventId: string,
    partnerId: string,
    exceptId?: string,
  ): Promise<boolean> {
    const base = [
      eq(eventOrganisations.eventId, eventId),
      eq(eventOrganisations.organisationId, partnerId),
    ];
    if (exceptId) base.push(ne(eventOrganisations.id, exceptId));
    const [row] = await tx
      .select({ id: eventOrganisations.id })
      .from(eventOrganisations)
      .where(and(...base))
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
    patch: EventPartnerPatch,
  ): Promise<EventOrganisation | null> {
    return withRelationConflictMapping(async () => {
      const [row] = await tx
        .update(eventOrganisations)
        .set({
          ...patch,
          version: sql`${eventOrganisations.version} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(eventOrganisations.id, id),
            eq(eventOrganisations.version, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    });
  }

  /** Hydrate one relation with both endpoints' display forms (admin detail). */
  async hydrate(tx: Tx | Db, id: string): Promise<EventPartnerRow | null> {
    const [row] = await this.selectRows(tx).where(
      eq(eventOrganisations.id, id),
    );
    return row ? shape(row) : null;
  }

  /** {@link hydrate} against the pool — a read needs no transaction, no lock. */
  hydratePooled(id: string): Promise<EventPartnerRow | null> {
    return this.hydrate(this.db, id);
  }

  /**
   * The join admin list: offset pagination, either endpoint scopes it,
   * explicit status, retired rows excluded unless asked for. Primary first,
   * then the organisation's title, ending in the stable relation id.
   */
  async list(
    query: EventPartnerAdminListQuery,
  ): Promise<{ rows: EventPartnerRow[]; total: number }> {
    const filters = [];
    if (query.eventId) {
      filters.push(eq(eventOrganisations.eventId, query.eventId));
    }
    if (query.partnerId) {
      filters.push(eq(eventOrganisations.organisationId, query.partnerId));
    }
    if (query.isPrimary !== undefined) {
      filters.push(eq(eventOrganisations.isPrimary, query.isPrimary));
    }
    if (query.status) {
      filters.push(eq(eventOrganisations.status, query.status));
    } else if (!query.includeRetired) {
      filters.push(isNull(eventOrganisations.deletedAt));
    }
    const where = filters.length > 0 ? and(...filters) : undefined;

    const rows = await this.selectRows(this.db)
      .where(where)
      .orderBy(
        asc(events.title),
        sql`${eventOrganisations.isPrimary} DESC`,
        asc(organisations.title),
        asc(eventOrganisations.id),
      )
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    const [totals] = await this.db
      .select({ value: count() })
      .from(eventOrganisations)
      .where(where);

    return { rows: rows.map(shape), total: Number(totals?.value ?? 0) };
  }

  /** The partnership level reference book in `position` order. */
  async listLevels(
    query: PartnershipLevelListQuery,
  ): Promise<PartnershipLevelRow[]> {
    return this.db
      .select({
        id: partnershipLevels.id,
        slug: partnershipLevels.slug,
        title: partnershipLevels.title,
        position: partnershipLevels.position,
        status: partnershipLevels.status,
      })
      .from(partnershipLevels)
      .where(
        query.includeRetired
          ? undefined
          : eq(partnershipLevels.status, "active"),
      )
      .orderBy(asc(partnershipLevels.position), asc(partnershipLevels.id));
  }

  /** The one hydrated projection both the detail and the list read through. */
  private selectRows(handle: Tx | Db) {
    return handle
      .select({
        relation: eventOrganisations,
        eventId: events.id,
        eventSlug: events.slug,
        eventTitle: events.title,
        partnerId: organisations.id,
        partnerSlug: organisations.slug,
        partnerTitle: organisations.title,
        roleTitle: organisationRoles.title,
        levelTitle: levels.title,
      })
      .from(eventOrganisations)
      .innerJoin(events, eq(events.id, eventOrganisations.eventId))
      .innerJoin(
        organisations,
        eq(organisations.id, eventOrganisations.organisationId),
      )
      .innerJoin(
        organisationRoles,
        eq(organisationRoles.id, eventOrganisations.roleId),
      )
      .leftJoin(levels, eq(levels.id, eventOrganisations.partnershipLevelId));
  }
}

function shape(row: {
  relation: EventOrganisation;
  eventId: string;
  eventSlug: string;
  eventTitle: string;
  partnerId: string;
  partnerSlug: string;
  partnerTitle: string;
  roleTitle: string;
  levelTitle: string | null;
}): EventPartnerRow {
  return {
    relation: row.relation,
    event: { id: row.eventId, slug: row.eventSlug, title: row.eventTitle },
    partner: {
      id: row.partnerId,
      slug: row.partnerSlug,
      title: row.partnerTitle,
    },
    role: { id: row.relation.roleId, title: row.roleTitle },
    level:
      row.relation.partnershipLevelId && row.levelTitle !== null
        ? { id: row.relation.partnershipLevelId, title: row.levelTitle }
        : null,
  };
}
