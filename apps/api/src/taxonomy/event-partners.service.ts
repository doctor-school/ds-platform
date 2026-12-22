import { Inject, Injectable } from "@nestjs/common";
import type { EventOrganisation } from "@ds/db";
import {
  type CreateEventPartnerRequest,
  type EventPartnerAdminDetail,
  type EventPartnerAdminList,
  type EventPartnerAdminListQuery,
  type LifecycleImpact,
  type LifecycleImpactRow,
  type PartnershipLevelList,
  type PartnershipLevelListQuery,
  type TaxonomyLifecycleTransition,
  taxonomyETag,
  type UpdateEventPartnerRequest,
} from "@ds/schemas";
import {
  type IdempotencyLease,
  IdempotencyService,
} from "./idempotency.service.js";
import {
  type LifecycleImpactBinding,
  LifecycleImpactService,
  type LifecycleImpactTuple,
} from "./lifecycle-impact.service.js";
import {
  type EventPartnerIncidentRow,
  type EventPartnerRow,
  EventPartnersRepository,
} from "./event-partners.repository.js";
import {
  markReplayable,
  TaxonomyError,
  withSerializationAbortMapping,
} from "./taxonomy.errors.js";

/** The §3.1 target kind this link's envelopes are bound to. */
const RELATION_KIND = "event↔partner" as const;

/** Event states whose page is public (`draft` has none). */
const PUBLIC_EVENT_STATES = new Set([
  "published",
  "live",
  "ended",
  "cancelled",
  "in_archive",
]);

// ADR-0016 design §2.17 (#4609) — the event↔organisation relationship commands,
// the event twin of `ProjectPartnersService` with the same contract: one
// active primary per event, pre-checked under the event lock so a refusal is a
// 409 with zero mutation and zero audit row; `If-Match` on every edit of an
// existing row; impact-gated retire/restore. On top of the project link it
// carries the partnership level (ADR-0016 design §2.17), which must be an
// ACTIVE level when set or changed.

export interface CreateEventPartnerInput {
  payload: CreateEventPartnerRequest;
  lease: IdempotencyLease;
}

export interface UpdateEventPartnerInput {
  id: string;
  payload: UpdateEventPartnerRequest;
  expectedVersion: number;
  lease: IdempotencyLease;
}

export interface TransitionEventPartnerInput {
  id: string;
  expectedVersion: number;
  impactToken: string;
  lease: IdempotencyLease;
}

/** A command result plus the ETag the client must echo on its next write. */
export interface EventPartnerCommandResult {
  detail: EventPartnerAdminDetail;
  etag: string;
}

type Tx = Parameters<Parameters<EventPartnersRepository["transaction"]>[0]>[0];

@Injectable()
export class EventPartnersService {
  // Explicit @Inject tokens — the root-level `endpoint-authz` gate boots this
  // module graph under `tsx`, which emits no `design:paramtypes`.
  constructor(
    @Inject(EventPartnersRepository)
    private readonly repo: EventPartnersRepository,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
    @Inject(LifecycleImpactService)
    private readonly impact: LifecycleImpactService,
  ) {}

  /** `GET /v1/admin/event-partners/:id/lifecycle-impact?transition=` (§3.1). */
  async lifecycleImpact(
    id: string,
    transition: TaxonomyLifecycleTransition,
  ): Promise<LifecycleImpact> {
    const seed = await this.repo.findById(id);
    if (!seed) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    const incident = await this.repo.discoverIncidentAnywhere(
      seed.eventId,
      seed.organisationId,
    );
    const target = incident.find((row) => row.relation.id === id);
    if (!target) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    assertLinkTransitionApplies(target.relation.status, transition);

    return {
      transition,
      version: target.relation.version,
      affected: affectedRows(target),
      impactToken: this.impact.issue({
        transition,
        targetKind: RELATION_KIND,
        targetId: target.relation.id,
        targetVersion: target.relation.version,
        fingerprint: this.impact.fingerprint(fingerprintTuples(incident)),
      }),
    };
  }

  /** `POST /v1/admin/event-partners` — list one organisation on one event. */
  create(input: CreateEventPartnerInput): Promise<EventPartnerCommandResult> {
    return this.fenced(input.lease, () => this.createCommand(input));
  }

  /** `PATCH /v1/admin/event-partners/:id` — role, level, note, primary. */
  update(input: UpdateEventPartnerInput): Promise<EventPartnerCommandResult> {
    return this.fenced(input.lease, () => this.updateCommand(input));
  }

  /** `POST /v1/admin/event-partners/:id/retire` — `active → retired`. */
  retire(
    input: TransitionEventPartnerInput,
  ): Promise<EventPartnerCommandResult> {
    return this.fenced(input.lease, () =>
      this.transitionCommand(input, "retire"),
    );
  }

  /** `POST /v1/admin/event-partners/:id/restore` — `retired → active`. */
  restore(
    input: TransitionEventPartnerInput,
  ): Promise<EventPartnerCommandResult> {
    return this.fenced(input.lease, () =>
      this.transitionCommand(input, "restore"),
    );
  }

  /** `GET /v1/admin/event-partners/:id` — detail by id, retired included. */
  async detail(id: string): Promise<EventPartnerCommandResult> {
    const row = await this.repo.hydratePooled(id);
    if (!row) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    return { detail: toDetail(row), etag: taxonomyETag(row.relation.version) };
  }

  /** `GET /v1/admin/event-partners` — the filtered join list. */
  async list(query: EventPartnerAdminListQuery): Promise<EventPartnerAdminList> {
    const { rows, total } = await this.repo.list(query);
    return {
      data: rows.map(toDetail),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** `GET /v1/admin/partnership-levels` — the level reference book. */
  async levels(query: PartnershipLevelListQuery): Promise<PartnershipLevelList> {
    return { data: await this.repo.listLevels(query) };
  }

  private async fenced<T>(
    lease: IdempotencyLease,
    run: () => Promise<T>,
  ): Promise<T> {
    try {
      return await run();
    } catch (err) {
      throw markReplayable(err, lease);
    }
  }

  private async createCommand(
    input: CreateEventPartnerInput,
  ): Promise<EventPartnerCommandResult> {
    const { eventId, partnerId, roleId, isPrimary } = input.payload;
    const note = input.payload.note ?? null;
    const partnershipLevelId = input.payload.partnershipLevelId ?? null;

    const created = await this.repo.transaction(async (tx) => {
      const [event] = await this.repo.lockEvents(tx, [eventId]);
      if (!event) throw new TaxonomyError("RESOURCE_NOT_FOUND");
      // Only a non-retired organisation of the 032 registry.
      const partner = await this.repo.claimPartner(tx, partnerId);
      if (!partner || partner.deletedAt) {
        throw new TaxonomyError("RESOURCE_NOT_FOUND");
      }
      await this.assertRoleHeld(tx, partnerId, roleId);
      if (partnershipLevelId !== null) {
        await this.assertLevelActive(tx, partnershipLevelId);
      }
      const relations = await this.repo.lockRelationsOfEvent(tx, eventId);

      if (await this.repo.pairTaken(tx, eventId, partnerId)) {
        throw new TaxonomyError(
          "RELATIONSHIP_CONFLICT",
          "this organisation is already listed on this event; restore that relation instead of creating a second one",
        );
      }
      if (isPrimary) assertPrimaryFree(relations);

      const row = await this.repo.insert(tx, {
        eventId,
        partnerId,
        roleId,
        partnershipLevelId,
        note,
        isPrimary,
      });
      const hydrated = await this.repo.hydrate(tx, row.id);
      if (!hydrated) throw new Error("event_partner hydrate returned no row");
      await this.idempotency.complete(tx, input.lease, {
        status: 201,
        body: toDetail(hydrated),
        etag: taxonomyETag(row.version),
        location: `/v1/admin/event-partners/${row.id}`,
      });
      return hydrated;
    });

    return {
      detail: toDetail(created),
      etag: taxonomyETag(created.relation.version),
    };
  }

  private async updateCommand(
    input: UpdateEventPartnerInput,
  ): Promise<EventPartnerCommandResult> {
    const seed = await this.repo.findById(input.id);
    if (!seed) throw new TaxonomyError("RESOURCE_NOT_FOUND");

    const updated = await this.repo.transaction(async (tx) => {
      const [event] = await this.repo.lockEvents(tx, [seed.eventId]);
      if (!event) throw new TaxonomyError("RESOURCE_NOT_FOUND");
      await this.repo.claimPartner(tx, seed.organisationId);
      const relations = await this.repo.lockRelationsOfEvent(
        tx,
        seed.eventId,
      );
      const current = relations.find((row) => row.id === input.id);
      if (!current) throw new TaxonomyError("RESOURCE_NOT_FOUND");
      assertVersion(current, input.expectedVersion);

      const { roleId, note, partnershipLevelId } = input.payload;
      if (roleId !== undefined && roleId !== current.roleId) {
        await this.assertRoleHeld(tx, current.organisationId, roleId);
      }
      if (
        partnershipLevelId !== undefined &&
        partnershipLevelId !== null &&
        partnershipLevelId !== current.partnershipLevelId
      ) {
        await this.assertLevelActive(tx, partnershipLevelId);
      }
      const nextPrimary = input.payload.isPrimary ?? current.isPrimary;
      if (nextPrimary && !current.isPrimary && current.status === "active") {
        assertPrimaryFree(relations, current.id);
      }

      const row = await this.repo.updateVersioned(
        tx,
        current.id,
        input.expectedVersion,
        {
          ...(roleId !== undefined ? { roleId } : {}),
          ...(partnershipLevelId !== undefined ? { partnershipLevelId } : {}),
          ...(note !== undefined ? { note } : {}),
          ...(input.payload.isPrimary !== undefined
            ? { isPrimary: nextPrimary }
            : {}),
        },
      );
      if (!row) throw stale();
      const hydrated = await this.repo.hydrate(tx, row.id);
      if (!hydrated) throw new Error("event_partner hydrate returned no row");
      await this.idempotency.complete(tx, input.lease, {
        status: 200,
        body: toDetail(hydrated),
        etag: taxonomyETag(row.version),
      });
      return hydrated;
    });

    return {
      detail: toDetail(updated),
      etag: taxonomyETag(updated.relation.version),
    };
  }

  /** The link's role is one of the ACTIVE roles the organisation holds. */
  private async assertRoleHeld(
    tx: Tx,
    organisationId: string,
    roleId: string,
  ): Promise<void> {
    if (await this.repo.organisationHoldsActiveRole(tx, organisationId, roleId)) {
      return;
    }
    throw new TaxonomyError(
      "VALIDATION_FAILED",
      "the organisation does not hold this role",
      [{ path: "roleId", message: "the organisation does not hold this role" }],
    );
  }

  /** A level set or changed is an ACTIVE level of the reference book. */
  private async assertLevelActive(tx: Tx, levelId: string): Promise<void> {
    if (await this.repo.levelIsActive(tx, levelId)) return;
    throw new TaxonomyError(
      "VALIDATION_FAILED",
      "the partnership level is unknown or retired",
      [
        {
          path: "partnershipLevelId",
          message: "the partnership level is unknown or retired",
        },
      ],
    );
  }

  private async transitionCommand(
    input: TransitionEventPartnerInput,
    transition: "retire" | "restore",
  ): Promise<EventPartnerCommandResult> {
    const seed = await this.repo.findById(input.id);
    if (!seed) throw new TaxonomyError("RESOURCE_NOT_FOUND");

    const updated = await withSerializationAbortMapping(() =>
      this.repo.serializableTransaction(async (tx) => {
        const [event] = await this.repo.lockEvents(tx, [seed.eventId]);
        if (!event) throw new TaxonomyError("RESOURCE_NOT_FOUND");
        await this.repo.claimPartner(tx, seed.organisationId);
        const relations = await this.repo.lockRelationsOfEvent(
          tx,
          seed.eventId,
        );
        const current = relations.find((row) => row.id === input.id);
        if (!current) throw new TaxonomyError("RESOURCE_NOT_FOUND");
        assertVersion(current, input.expectedVersion);
        assertLinkTransitionApplies(current.status, transition);
        const nextStatus = transition === "retire" ? "retired" : "active";

        const incident = await this.repo.discoverIncident(
          tx,
          current.eventId,
          current.organisationId,
        );
        const expected: LifecycleImpactBinding = {
          transition,
          targetKind: RELATION_KIND,
          targetId: current.id,
          targetVersion: current.version,
          fingerprint: this.impact.fingerprint(fingerprintTuples(incident)),
        };
        this.impact.verify(input.impactToken, expected);
        if (transition === "restore" && current.isPrimary) {
          assertPrimaryFree(relations, current.id);
        }

        const row = await this.repo.updateVersioned(
          tx,
          current.id,
          input.expectedVersion,
          {
            status: nextStatus,
            deletedAt: transition === "retire" ? new Date() : null,
          },
        );
        if (!row) throw stale();
        const hydrated = await this.repo.hydrate(tx, row.id);
        if (!hydrated) throw new Error("event_partner hydrate returned no row");
        await this.idempotency.complete(tx, input.lease, {
          status: 200,
          body: toDetail(hydrated),
          etag: taxonomyETag(row.version),
        });
        return hydrated;
      }),
    );

    return {
      detail: toDetail(updated),
      etag: taxonomyETag(updated.relation.version),
    };
  }
}

function assertLinkTransitionApplies(
  status: "active" | "retired",
  transition: TaxonomyLifecycleTransition,
): void {
  const next = transition === "retire" ? "retired" : "active";
  if (status !== next) return;
  throw new TaxonomyError(
    "INVALID_TRANSITION",
    `the relation is already ${next}`,
  );
}

/**
 * The §3.1 affected list for a link move: the link itself, only when both
 * endpoints are currently public (an event with a public page, a published
 * organisation).
 */
function affectedRows(row: EventPartnerIncidentRow): LifecycleImpactRow[] {
  if (
    !PUBLIC_EVENT_STATES.has(row.event.state) ||
    row.partner.status !== "published"
  ) {
    return [];
  }
  return [
    {
      kind: RELATION_KIND,
      id: row.relation.id,
      title: `«${row.event.title} — ${row.partner.title}»`,
      slug: null,
      status: row.relation.status,
    },
  ];
}

/** The canonical fingerprint input (§3.1): every incident link and each endpoint's lifecycle. */
function fingerprintTuples(
  rows: readonly EventPartnerIncidentRow[],
): LifecycleImpactTuple[] {
  const tuples: LifecycleImpactTuple[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    tuples.push({
      kind: "event_organisations",
      id: row.relation.id,
      version: row.relation.version,
      state: `${row.relation.status}:${row.relation.isPrimary ? "primary" : "secondary"}`,
      eligibility: `${row.event.id}>${row.partner.id}`,
    });
    for (const [kind, endpoint, state] of [
      ["events", row.event, row.event.state],
      ["organisations", row.partner, row.partner.status],
    ] as const) {
      if (seen.has(endpoint.id)) continue;
      seen.add(endpoint.id);
      tuples.push({
        kind,
        id: endpoint.id,
        version: null,
        state,
        eligibility: state,
      });
    }
  }
  return tuples;
}

function assertPrimaryFree(
  relations: readonly EventOrganisation[],
  exceptId?: string,
): void {
  const held = relations.some(
    (row) =>
      row.id !== exceptId && row.status === "active" && row.isPrimary === true,
  );
  if (held) {
    throw new TaxonomyError(
      "RELATIONSHIP_CONFLICT",
      "this event already has a primary partner; clear that flag before setting another",
    );
  }
}

function assertVersion(row: EventOrganisation, expected: number): void {
  if (row.version !== expected) throw stale();
}

function stale(): TaxonomyError {
  return new TaxonomyError(
    "PRECONDITION_FAILED",
    "the relation changed since it was read; reload and retry",
  );
}

/** The admin projection of one relation — both endpoints' display forms inline. */
function toDetail(row: EventPartnerRow): EventPartnerAdminDetail {
  return {
    id: row.relation.id,
    eventId: row.event.id,
    eventTitle: row.event.title,
    eventSlug: row.event.slug,
    partnerId: row.partner.id,
    partnerTitle: row.partner.title,
    partnerSlug: row.partner.slug,
    roleId: row.role.id,
    roleTitle: row.role.title,
    partnershipLevelId: row.level?.id ?? null,
    partnershipLevelTitle: row.level?.title ?? null,
    note: row.relation.note,
    isPrimary: row.relation.isPrimary,
    status: row.relation.status,
    version: row.relation.version,
    createdAt: row.relation.createdAt.toISOString(),
    updatedAt: row.relation.updatedAt.toISOString(),
  };
}
