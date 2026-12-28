import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Organisation } from "@ds/db";
import {
  type OrganisationAdminListQuery,
  type OrganisationSimilarList,
  type OrganisationSimilarQuery,
  type CreateOrganisationRequest,
  type LifecycleImpact,
  type LifecycleImpactRow,
  type OrganisationAdminDetail,
  type OrganisationAdminList,
  taxonomyETag,
  type TaxonomyLifecycleTransition,
  type UpdateOrganisationRequest,
} from "@ds/schemas";
import {
  FilesService,
  type FilesTx,
  type StoredUpload,
} from "../files/index.js";
import {
  OBJECT_STORAGE,
  ObjectAlreadyExistsError,
  type ObjectStorage,
} from "../storage/index.js";
import {
  type IdempotencyLease,
  IdempotencyService,
} from "./idempotency.service.js";
import { isPublicEvent } from "./event-projects.service.js";
import {
  type LifecycleImpactBinding,
  LifecycleImpactService,
  type LifecycleImpactTuple,
} from "./lifecycle-impact.service.js";
import { MediaCleanupService } from "./media/media-cleanup.service.js";
import {
  StillImageNormalizer,
  type UploadedImage,
} from "./media/still-image-normalizer.js";
import {
  type OrganisationIncident,
  OrganisationsRepository,
} from "./organisations.repository.js";
import {
  markReplayable,
  TaxonomyError,
  withSerializationAbortMapping,
} from "./taxonomy.errors.js";
import { allocateTaxonomySlug, taxonomySlugBase } from "./taxonomy-slug.js";

// 012 EARS-4 (#1286) — the partner authoring commands. Same §5.1 failure ORDER
// the project and expert verticals established, against the SAME shared
// services:
//
//   auth (guard) → key shape → fingerprint binding → normalization → upload →
//   domain transaction (precondition recheck → ref swap → audit → fenced record
//   completion).
//
// Only two things are partner-specific: the media slot is `logo`, and the row
// carries an optional absolute-HTTPS `websiteUrl` whose shape is already settled
// by the Zod contract (and re-pinned by a DB CHECK). The ONE publish requirement
// is 032 EARS-6: a published organisation holds an active role. `logoUrl` and
// `websiteUrl` are nullable on §5.2's `PublicPartner`, so neither is one.

/** Where partner logos live in the bucket. */
const LOGO_PREFIX = "taxonomy/partners/logos";

export interface CreateOrganisationInput {
  payload: CreateOrganisationRequest;
  logo?: UploadedImage | undefined;
  lease: IdempotencyLease;
}

export interface UpdateOrganisationInput {
  id: string;
  payload: UpdateOrganisationRequest;
  logo?: UploadedImage | undefined;
  expectedVersion: number;
  lease: IdempotencyLease;
}

export interface PublishOrganisationInput {
  id: string;
  expectedVersion: number;
  lease: IdempotencyLease;
}

export interface OrganisationTransitionInput {
  id: string;
  transition: TaxonomyLifecycleTransition;
  expectedVersion: number;
  impactToken: string;
  lease: IdempotencyLease;
}

/** A command result plus the ETag the client must echo on its next write. */
export interface OrganisationCommandResult {
  detail: OrganisationAdminDetail;
  etag: string;
}

@Injectable()
export class OrganisationsService {
  private readonly logger = new Logger(OrganisationsService.name);

  // Explicit @Inject tokens on every dependency, class ones included — the
  // root-level `endpoint-authz` gate boots this module graph under `tsx`, whose
  // esbuild transform emits no `design:paramtypes`, so a type-inferred injection
  // resolves to `undefined` there while working fine under `nest build`.
  constructor(
    @Inject(OrganisationsRepository)
    private readonly repo: OrganisationsRepository,
    @Inject(StillImageNormalizer)
    private readonly normalizer: StillImageNormalizer,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
    @Inject(MediaCleanupService) private readonly cleanup: MediaCleanupService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(LifecycleImpactService)
    private readonly impact: LifecycleImpactService,
  ) {}

  /**
   * `GET /v1/admin/organisations/:id/lifecycle-impact?transition=` (032 EARS-7,
   * EARS-8; 012 §3.1) — what the transition would change, plus the signed
   * envelope authorizing exactly THIS transition against exactly this set.
   */
  async lifecycleImpact(
    id: string,
    transition: TaxonomyLifecycleTransition,
  ): Promise<LifecycleImpact> {
    const target = await this.repo.findById(id);
    if (!target) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    assertTransitionApplies(target.status, transition);
    const incident = await this.repo.discoverIncident(this.repo.db(), id);
    return {
      transition,
      version: target.version,
      affected: affectedRows(target, transition, incident),
      impactToken: this.impact.issue(
        this.impactBinding(target, transition, incident),
      ),
    };
  }

  /** `POST /v1/admin/organisations` — create one draft partner. */
  create(input: CreateOrganisationInput): Promise<OrganisationCommandResult> {
    return this.fenced(input.lease, () => this.createCommand(input));
  }

  /** `PATCH /v1/admin/organisations/:id` — edit the SAME row. */
  update(input: UpdateOrganisationInput): Promise<OrganisationCommandResult> {
    return this.fenced(input.lease, () => this.updateCommand(input));
  }

  /** `POST /v1/admin/organisations/:id/publish` — `draft → published` (EARS-5). */
  publish(input: PublishOrganisationInput): Promise<OrganisationCommandResult> {
    return this.fenced(input.lease, () => this.publishCommand(input));
  }

  /** `POST /v1/admin/organisations/:id/retire|restore` (032 EARS-7, EARS-8). */
  transition(
    input: OrganisationTransitionInput,
  ): Promise<OrganisationCommandResult> {
    return this.fenced(input.lease, () => this.transitionCommand(input));
  }

  /**
   * Run a command that already reserved an idempotency record and tag any
   * DETERMINISTIC refusal with that record, so the problem filter fenced-stores
   * the outcome and an exact retry replays it (§6 bullet 3 / EARS-17).
   */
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
    input: CreateOrganisationInput,
  ): Promise<OrganisationCommandResult> {
    const base = taxonomySlugBase(input.payload.title, "partner");
    const roleIds = input.payload.roleIds ?? [];
    // Optimistic pre-check OUTSIDE the transaction: a doomed request never
    // uploads. The same check repeats under the role locks below.
    await this.assertAssignableRoles(this.repo.db(), roleIds, []);

    const uploaded = input.logo
      ? await this.normalizeAndUpload(input.logo, input.lease)
      : null;

    const row = await this.repo.transaction(async (tx) => {
      await this.repo.lockSlugSequence(tx, base);
      const slug = await allocateTaxonomySlug(base, "partner", (candidate) =>
        this.repo.slugTaken(tx, candidate),
      );
      const fileId = uploaded ? await this.files.store(tx, uploaded) : null;
      const created = await this.repo.insert(tx, {
        slug,
        title: input.payload.title,
        websiteUrl: input.payload.websiteUrl ?? null,
        logoFileId: fileId,
        description: emptyToNull(input.payload.description),
        publicNameVisible: input.payload.publicNameVisible ?? true,
        publicLogoVisible: input.payload.publicLogoVisible ?? true,
        catalogueHidden: input.payload.catalogueHidden ?? false,
      });
      await this.assertAssignableRoles(tx, roleIds, [], true);
      await this.repo.replaceRoles(tx, created.id, roleIds);
      const detail = await this.toDetail(created, tx);
      await this.idempotency.complete(tx, input.lease, {
        status: 201,
        body: detail,
        etag: taxonomyETag(created.version),
        location: `/v1/admin/organisations/${created.id}`,
      });
      return created;
    });

    return {
      detail: await this.toDetail(row),
      etag: taxonomyETag(row.version),
    };
  }

  private async updateCommand(
    input: UpdateOrganisationInput,
  ): Promise<OrganisationCommandResult> {
    const current = await this.repo.findById(input.id);
    if (!current) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    if (current.version !== input.expectedVersion) {
      throw new TaxonomyError(
        "PRECONDITION_FAILED",
        "the organisation changed since it was read; reload and retry",
      );
    }

    const roleIds = input.payload.roleIds;
    if (roleIds !== undefined) {
      await this.assertAssignableRoles(
        this.repo.db(),
        roleIds,
        await this.repo.heldRoleIds(this.repo.db(), input.id),
      );
    }
    if (current.status === "published") {
      await this.assertHoldsActiveRole(this.repo.db(), input.id, roleIds);
    }

    const uploaded = input.logo
      ? await this.normalizeAndUpload(input.logo, input.lease)
      : null;
    const clearing = input.payload.mediaAction === "clear";

    const row = await this.repo.transaction(async (tx) => {
      // Re-read under the row lock: everything above was optimistic.
      const locked = await this.repo.lockById(tx, input.id);
      if (!locked) throw new TaxonomyError("RESOURCE_NOT_FOUND");
      if (locked.version !== input.expectedVersion) {
        throw new TaxonomyError(
          "PRECONDITION_FAILED",
          "the organisation changed since it was read; reload and retry",
        );
      }
      if (roleIds !== undefined) {
        await this.assertAssignableRoles(
          tx,
          roleIds,
          await this.repo.heldRoleIds(tx, input.id),
          true,
        );
      }
      if (locked.status === "published") {
        await this.assertHoldsActiveRole(tx, input.id, roleIds, true);
      }
      const fileId = uploaded ? await this.files.store(tx, uploaded) : null;
      const updated = await this.repo.updateVersioned(
        tx,
        input.id,
        input.expectedVersion,
        {
          ...(input.payload.title !== undefined
            ? { title: input.payload.title }
            : {}),
          ...(input.payload.websiteUrl !== undefined
            ? { websiteUrl: input.payload.websiteUrl ?? null }
            : {}),
          ...(input.payload.description !== undefined
            ? { description: emptyToNull(input.payload.description) }
            : {}),
          ...(input.payload.publicNameVisible !== undefined
            ? { publicNameVisible: input.payload.publicNameVisible }
            : {}),
          ...(input.payload.publicLogoVisible !== undefined
            ? { publicLogoVisible: input.payload.publicLogoVisible }
            : {}),
          ...(input.payload.catalogueHidden !== undefined
            ? { catalogueHidden: input.payload.catalogueHidden }
            : {}),
          ...(uploaded || clearing ? { logoFileId: fileId } : {}),
        },
      );
      if (!updated) {
        throw new TaxonomyError(
          "PRECONDITION_FAILED",
          "the organisation changed since it was read; reload and retry",
        );
      }
      // EARS-2: the set is replaced in the SAME versioned transaction, so the
      // row's version moves with its roles and feature 010 attributes both.
      if (roleIds !== undefined) {
        await this.repo.replaceRoles(tx, updated.id, roleIds);
      }
      // The released object's deletion obligation is durable and rides the SAME
      // transaction as the link change (012-design §5.1).
      const freedKey = await this.files.release(
        tx,
        locked.logoFileId,
        updated.logoFileId,
      );
      if (freedKey) {
        await this.cleanup.enqueue(tx, {
          cleanupKind: uploaded ? "replace" : "clear",
          entityKind: "partner",
          entityId: updated.id,
          slot: "logo",
          objectKey: freedKey,
        });
      }
      const detail = await this.toDetail(updated, tx);
      await this.idempotency.complete(tx, input.lease, {
        status: 200,
        body: detail,
        etag: taxonomyETag(updated.version),
      });
      return updated;
    });

    return {
      detail: await this.toDetail(row),
      etag: taxonomyETag(row.version),
    };
  }

  /**
   * `draft → published`, with `first_published_at` stamped ONCE (LD-3).
   *
   * 032 EARS-6 — the one requirement is an active role: `title` is NOT NULL,
   * and §5.2 declares both `logoUrl` and `websiteUrl` nullable, so nothing else
   * makes the public projection incomplete.
   *
   * Lock order (032-design «Data model»): the organisation row, then the roles
   * it holds, FOR SHARE. A role retire takes the role row and then looks for
   * holders, so the two never leave a published organisation with only retired
   * roles.
   */
  private async publishCommand(
    input: PublishOrganisationInput,
  ): Promise<OrganisationCommandResult> {
    // Optimistic pre-flight OUTSIDE the transaction: a doomed request never
    // opens one. Every check below repeats under the lock.
    const current = await this.repo.findById(input.id);
    if (!current) throw new TaxonomyError("RESOURCE_NOT_FOUND");

    const row = await this.repo.transaction(async (tx) => {
      const locked = await this.repo.lockById(tx, input.id);
      if (!locked) throw new TaxonomyError("RESOURCE_NOT_FOUND");
      if (locked.version !== input.expectedVersion) {
        throw new TaxonomyError(
          "PRECONDITION_FAILED",
          "the organisation changed since it was read; reload and retry",
        );
      }
      if (locked.status !== "draft") {
        throw new TaxonomyError(
          "INVALID_TRANSITION",
          locked.status === "published"
            ? "this partner is already published"
            : "this partner is retired; restore it before publishing it again",
        );
      }
      await this.assertHoldsActiveRole(tx, input.id, undefined, true);

      const moved = await this.repo.transitionVersioned(
        tx,
        input.id,
        input.expectedVersion,
        {
          status: "published",
          deletedAt: null,
          // Set ONCE and never re-stamped: a republished partner keeps the date
          // it first became public, which is what pins its slug (LD-3).
          ...(locked.firstPublishedAt ? {} : { firstPublishedAt: new Date() }),
        },
      );
      if (!moved) {
        throw new TaxonomyError(
          "PRECONDITION_FAILED",
          "the organisation changed since it was read; reload and retry",
        );
      }
      const detail = await this.toDetail(moved, tx);
      await this.idempotency.complete(tx, input.lease, {
        status: 200,
        body: detail,
        etag: taxonomyETag(moved.version),
      });
      return moved;
    });

    return {
      detail: await this.toDetail(row),
      etag: taxonomyETag(row.version),
    };
  }

  /**
   * 032 EARS-7, EARS-8 (012 EARS-13/14) — retire or restore the SAME row behind
   * the §3.1 envelope. No link, course, lesson or material changes: the public
   * reads stop naming the organisation by filtering. A restore answers a
   * `draft`, never a published row, and keeps `first_published_at` (LD-3).
   *
   * The refusal order is §6's: a stale version, envelope or dependency is
   * 412 `LIFECYCLE_IMPACT_STALE` before any 409 is considered.
   */
  private async transitionCommand(
    input: OrganisationTransitionInput,
  ): Promise<OrganisationCommandResult> {
    const row = await withSerializationAbortMapping(() =>
      this.repo.serializableTransaction(async (tx) => {
        const locked = await this.repo.lockById(tx, input.id);
        if (!locked) throw new TaxonomyError("RESOURCE_NOT_FOUND");
        if (locked.version !== input.expectedVersion) throw staleImpact();

        const incident = await this.repo.discoverIncident(tx, input.id);
        this.impact.verify(
          input.impactToken,
          this.impactBinding(locked, input.transition, incident),
        );
        assertTransitionApplies(locked.status, input.transition);

        const moved = await this.repo.transitionVersioned(
          tx,
          input.id,
          input.expectedVersion,
          input.transition === "retire"
            ? { status: "retired", deletedAt: new Date() }
            : { status: "draft", deletedAt: null },
        );
        if (!moved) throw staleImpact();
        const detail = await this.toDetail(moved, tx);
        await this.idempotency.complete(tx, input.lease, {
          status: 200,
          body: detail,
          etag: taxonomyETag(moved.version),
        });
        return moved;
      }),
    );

    return {
      detail: await this.toDetail(row),
      etag: taxonomyETag(row.version),
    };
  }

  private impactBinding(
    target: Organisation,
    transition: TaxonomyLifecycleTransition,
    incident: OrganisationIncident,
  ): LifecycleImpactBinding {
    return {
      transition,
      targetKind: "partner",
      targetId: target.id,
      targetVersion: target.version,
      fingerprint: this.impact.fingerprint(fingerprintTuples(incident)),
    };
  }

  /** `GET /v1/admin/organisations/:id` — detail by stable id, retired rows included. */
  async detail(id: string): Promise<OrganisationCommandResult> {
    const row = await this.repo.findById(id);
    if (!row) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    return {
      detail: await this.toDetail(row),
      etag: taxonomyETag(row.version),
    };
  }

  /** 032 EARS-10 — advisory only: no write consults it. */
  async similar(
    query: OrganisationSimilarQuery,
  ): Promise<OrganisationSimilarList> {
    return { data: await this.repo.similar(query) };
  }

  /** `GET /v1/admin/organisations` — the shared admin list, LD-6 title search and the role facet. */
  async list(
    query: OrganisationAdminListQuery,
  ): Promise<OrganisationAdminList> {
    const { rows, total } = await this.repo.list(query);
    const roles = await this.repo.rolesFor(
      this.repo.db(),
      rows.map((row) => row.id),
    );
    return {
      data: rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        title: row.title,
        websiteUrl: row.websiteUrl,
        roles: roles.get(row.id) ?? [],
        status: row.status,
        version: row.version,
        updatedAt: row.updatedAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Normalize the upload and PUT the canonical bytes under a deterministic,
   * record-scoped key with write-once semantics. Byte-for-byte the project
   * vertical's flow against the SAME shared normalizer — a logo is not a
   * different kind of still image, so there is no second decoder and no
   * partner-specific media profile (012-design §2.2).
   */
  private async normalizeAndUpload(
    logo: UploadedImage,
    lease: IdempotencyLease,
  ): Promise<StoredUpload> {
    const normalized = await this.normalizer.normalize(logo);
    const key = this.idempotency.objectKeyFor({
      lease,
      prefix: LOGO_PREFIX,
      canonicalSha256: normalized.canonicalSha256,
      extension: "webp",
    });
    const upload: StoredUpload = {
      storageKey: key,
      kind: "logo",
      mimeType: normalized.contentType,
      sizeBytes: normalized.body.length,
      checksum: normalized.canonicalSha256,
    };
    // Record the locator BEFORE the PUT: an orphan we know about is reclaimable.
    await this.idempotency.noteUploadLocator(lease, key);
    try {
      await this.storage.put({
        key,
        body: normalized.body,
        contentType: normalized.contentType,
        onlyIfAbsent: true,
      });
    } catch (err) {
      if (err instanceof ObjectAlreadyExistsError) {
        this.logger.log(`logo object ${key} already present — resumed request`);
        return upload;
      }
      this.logger.error(
        `object storage refused the logo PUT: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      throw new TaxonomyError(
        "MEDIA_STORAGE_UNAVAILABLE",
        "the logo could not be stored; no partner data changed",
      );
    }
    return upload;
  }

  /**
   * EARS-2 — every requested role must exist and be active, or be one the
   * organisation already holds (a retired held role stays assignable, so an
   * unrelated edit never forces its removal). `locked` re-reads FOR SHARE
   * inside the transaction, so a role validated there cannot be retired under it.
   */
  private async assertAssignableRoles(
    tx: Parameters<OrganisationsRepository["lockRoles"]>[0],
    roleIds: readonly string[],
    held: readonly string[],
    locked = false,
  ): Promise<void> {
    if (roleIds.length === 0) return;
    const found = locked
      ? await this.repo.lockRoles(tx, roleIds)
      : await this.repo.readRoles(tx, roleIds);
    const status = new Map(found.map((r) => [r.id, r.status]));
    const refused = roleIds.filter(
      (id) =>
        !status.has(id) || (status.get(id) !== "active" && !held.includes(id)),
    );
    if (refused.length > 0) {
      throw new TaxonomyError(
        "VALIDATION_FAILED",
        "a role is unknown or retired",
        [
          {
            path: "roleIds",
            message: "a role is unknown or retired; choose an active role",
          },
        ],
      );
    }
  }

  /**
   * 032 EARS-6 — a published organisation holds at least one active role:
   * `roleIds` when the edit replaces the set, the roles it holds otherwise.
   * `locked` reads them FOR SHARE, so none is retired under this transaction.
   */
  private async assertHoldsActiveRole(
    tx: Parameters<OrganisationsRepository["lockRoles"]>[0],
    organisationId: string,
    roleIds: readonly string[] | undefined,
    locked = false,
  ): Promise<void> {
    const ids = roleIds ?? (await this.repo.heldRoleIds(tx, organisationId));
    const roles = locked
      ? await this.repo.lockRoles(tx, ids)
      : await this.repo.readRoles(tx, ids);
    if (roles.some((role) => role.status === "active")) return;
    throw new TaxonomyError(
      "PUBLISH_REQUIREMENTS_NOT_MET",
      "a published organisation requires an active role",
      [
        {
          path: "roleIds",
          message: "a published organisation requires an active role",
        },
      ],
    );
  }

  private async toDetail(
    row: Organisation,
    tx?: FilesTx,
  ): Promise<OrganisationAdminDetail> {
    const roles = await this.repo.rolesFor(tx ?? this.repo.db(), [row.id]);
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      logoUrl: await this.files.urlOf(row.logoFileId, tx),
      websiteUrl: row.websiteUrl,
      description: row.description,
      publicNameVisible: row.publicNameVisible,
      publicLogoVisible: row.publicLogoVisible,
      catalogueHidden: row.catalogueHidden,
      roles: roles.get(row.id) ?? [],
      status: row.status,
      firstPublishedAt: row.firstPublishedAt?.toISOString() ?? null,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

/** EARS-1 — an empty description clears it; absent/null stays null. */
function emptyToNull(value: string | null | undefined): string | null {
  return value ? value : null;
}

/** §5.3: a stale target version on retire/restore is a stale confirmation. */
function staleImpact(): TaxonomyError {
  return new TaxonomyError(
    "LIFECYCLE_IMPACT_STALE",
    "the organisation changed since the preview; reload the preview and confirm again",
  );
}

/** `draft | published → retire`, `retired → restore` (012-design §2.1). */
function assertTransitionApplies(
  status: Organisation["status"],
  transition: TaxonomyLifecycleTransition,
): void {
  if ((status === "retired") === (transition === "restore")) return;
  throw new TaxonomyError(
    "INVALID_TRANSITION",
    transition === "retire"
      ? "this organisation is already retired"
      : "this organisation is not retired, so there is nothing to restore",
  );
}

/**
 * 032 EARS-7 — what the operator is SHOWN: every currently public row that
 * names the organisation and will stop naming it. A draft, and an organisation
 * whose name rule is off (EARS-5), are named nowhere, and a restore returns a
 * `draft`, so all three truthfully list nothing. Its own row is listed only
 * while it has a page (EARS-33). Event links come last: they run to dozens and
 * would push every other row out of sight.
 */
function affectedRows(
  organisation: Organisation,
  transition: TaxonomyLifecycleTransition,
  incident: OrganisationIncident,
): LifecycleImpactRow[] {
  if (
    transition !== "retire" ||
    organisation.status !== "published" ||
    !organisation.publicNameVisible
  ) {
    return [];
  }
  const { title } = organisation;
  const link = { slug: null, status: "active" } as const;
  const published = { status: "published" } as const;
  // A lesson can hold several steps of the organisation; it is one row.
  const lessons = new Map(
    incident.steps
      .filter(
        (step) =>
          !step.removed &&
          step.lesson.state === "published" &&
          step.course.state === "published",
      )
      .map(({ lesson }) => [lesson.id, lesson]),
  );
  return [
    ...(organisation.catalogueHidden
      ? []
      : [
          {
            kind: "partner" as const,
            id: organisation.id,
            title,
            slug: organisation.slug,
            ...published,
          },
        ]),
    ...incident.projects
      .filter((row) => row.status === "active" && row.project.public)
      .map((row) => ({
        kind: "project↔partner" as const,
        id: row.relationId,
        title: `«${row.project.title} — ${title}»`,
        ...link,
      })),
    ...incident.courses
      .filter((row) => row.state === "published")
      .map((row) => ({
        kind: "course" as const,
        id: row.id,
        title: row.title,
        slug: row.slug,
        ...published,
      })),
    ...[...lessons.values()].map((lesson) => ({
      kind: "lesson" as const,
      id: lesson.id,
      title: lesson.title,
      slug: null,
      ...published,
    })),
    ...incident.materials
      .filter((row) => row.public)
      .map((row) => ({
        kind: "material" as const,
        id: row.id,
        title: row.title,
        slug: row.slug,
        ...published,
      })),
    ...incident.events
      .filter((row) => row.status === "active" && isPublicEvent(row.event))
      .map((row) => ({
        kind: "event↔partner" as const,
        id: row.relationId,
        title: `«${row.event.title} — ${title}»`,
        ...link,
      })),
  ];
}

/** The canonical fingerprint input (§3.1) — EVERY incident row, hidden ones included. */
function fingerprintTuples(
  incident: OrganisationIncident,
): LifecycleImpactTuple[] {
  return [
    ...incident.projects.map((row) => ({
      kind: "project_organisations",
      id: row.relationId,
      version: row.version,
      state: row.status,
      eligibility: `${row.project.id}:${row.project.public}`,
    })),
    ...incident.events.map((row) => ({
      kind: "event_organisations",
      id: row.relationId,
      version: row.version,
      state: row.status,
      eligibility: `${row.event.id}:${row.event.recordStatus}:${row.event.state}:${row.event.cancelledFrom ?? ""}`,
    })),
    ...incident.courses.map((row) => ({
      kind: "learning_courses",
      id: row.id,
      version: row.version,
      state: row.state,
      eligibility: "own-state",
    })),
    ...incident.steps.map((row) => ({
      kind: "learning_steps",
      id: row.id,
      version: row.version,
      state: row.removed ? "removed" : "active",
      eligibility: `${row.lesson.id}:${row.lesson.state}:${row.course.id}:${row.course.state}`,
    })),
    ...incident.materials.map((row) => ({
      kind: "materials",
      id: row.id,
      version: row.version,
      state: "retained",
      eligibility: String(row.public),
    })),
  ];
}
