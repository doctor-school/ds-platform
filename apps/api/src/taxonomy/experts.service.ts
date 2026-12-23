import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Expert } from "@ds/db";
import {
  type AdminTaxonomyListQuery,
  type CreateExpertRequest,
  type EligibleExpertUserList,
  type EligibleExpertUserQuery,
  type ExpertAdminDetail,
  type ExpertAdminList,
  expertDisplayName,
  isPublicCancelled,
  type LifecycleImpact,
  type LifecycleImpactRow,
  OUTPUT_KIND_IN_USE_PATH_PREFIX,
  type PublicExpert,
  type PublicExpertCount,
  type OrganisationExperts,
  type PublicExpertList,
  type PublicExpertListItem,
  type PublicExpertListQuery,
  expertInitials,
  type TaxonomyLifecycleTransition,
  taxonomyETag,
  type UpdateExpertRequest,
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
import { PUBLIC_EVENT_STATES } from "./event-projects.repository.js";
import {
  type ExpertEventSlot,
  type ExpertIncident,
  ExpertsRepository,
} from "./experts.repository.js";
import {
  type IdempotencyLease,
  IdempotencyService,
} from "./idempotency.service.js";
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
import { PublicExpertResolver } from "./public-expert.resolver.js";
import {
  markReplayable,
  TaxonomyError,
  withSerializationAbortMapping,
} from "./taxonomy.errors.js";
import { allocateTaxonomySlug, taxonomySlugBase } from "./taxonomy-slug.js";

// 012 EARS-2 (#1284) — the expert authoring commands. Same §5.1 failure ORDER
// the project vertical established, against the SAME three shared services:
//
//   auth (guard) → key shape → fingerprint binding → normalization → upload →
//   domain transaction (precondition recheck → ref swap → audit → fenced record
//   completion).
//
// The expert-specific parts are only three: the slug is generated from the NAME
// rather than a title, the media slot is `photo`, and a photo-less row carries
// server-computed initials instead of an image (012-design §2.2).

/** Where expert photos live in the bucket. */
const PHOTO_PREFIX = "taxonomy/experts/photos";

export interface CreateExpertInput {
  payload: CreateExpertRequest;
  photo?: UploadedImage | undefined;
  lease: IdempotencyLease;
}

export interface UpdateExpertInput {
  id: string;
  payload: UpdateExpertRequest;
  photo?: UploadedImage | undefined;
  expectedVersion: number;
  lease: IdempotencyLease;
}

export interface PublishExpertInput {
  id: string;
  expectedVersion: number;
  lease: IdempotencyLease;
}

/** A retire or restore confirmation, carrying the §3.1 envelope (EARS-13/14). */
export interface ExpertTransitionInput {
  id: string;
  transition: TaxonomyLifecycleTransition;
  expectedVersion: number;
  impactToken: string;
  lease: IdempotencyLease;
}

/** A command result plus the ETag the client must echo on its next write. */
export interface ExpertCommandResult {
  detail: ExpertAdminDetail;
  etag: string;
}

@Injectable()
export class ExpertsService {
  private readonly logger = new Logger(ExpertsService.name);

  // Explicit @Inject tokens on every dependency, class ones included — the
  // root-level `endpoint-authz` gate boots this module graph under `tsx`, whose
  // esbuild transform emits no `design:paramtypes`, so a type-inferred injection
  // resolves to `undefined` there while working fine under `nest build`.
  constructor(
    @Inject(ExpertsRepository) private readonly repo: ExpertsRepository,
    @Inject(StillImageNormalizer)
    private readonly normalizer: StillImageNormalizer,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
    @Inject(MediaCleanupService) private readonly cleanup: MediaCleanupService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(LifecycleImpactService)
    private readonly impact: LifecycleImpactService,
    @Inject(PublicExpertResolver)
    private readonly publicExperts: PublicExpertResolver,
  ) {}

  /**
   * `GET /v1/admin/experts/:id/lifecycle-impact?transition=` (§3.1) — what the
   * transition would change, plus the signed envelope authorizing exactly THIS
   * transition against exactly this discovered set.
   */
  async lifecycleImpact(
    id: string,
    transition: TaxonomyLifecycleTransition,
  ): Promise<LifecycleImpact> {
    const target = await this.repo.findById(id);
    if (!target) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    assertExpertTransitionApplies(target.status, transition);

    const incident = await this.repo.discoverIncidentAnywhere(id);
    return {
      transition,
      version: target.version,
      affected: affectedRows(target, transition, incident),
      impactToken: this.impact.issue({
        transition,
        targetKind: "expert",
        targetId: target.id,
        targetVersion: target.version,
        fingerprint: this.impact.fingerprint(fingerprintTuples(incident)),
      }),
    };
  }

  /** `POST /v1/admin/experts` — create one draft expert. */
  create(input: CreateExpertInput): Promise<ExpertCommandResult> {
    return this.fenced(input.lease, () => this.createCommand(input));
  }

  /** `PATCH /v1/admin/experts/:id` — edit the SAME row. */
  update(input: UpdateExpertInput): Promise<ExpertCommandResult> {
    return this.fenced(input.lease, () => this.updateCommand(input));
  }

  /** `POST /v1/admin/experts/:id/publish` — `draft → published` (EARS-5). */
  publish(input: PublishExpertInput): Promise<ExpertCommandResult> {
    return this.fenced(input.lease, () => this.publishCommand(input));
  }

  /** `POST /v1/admin/experts/:id/retire|restore` (EARS-13/14). */
  transition(input: ExpertTransitionInput): Promise<ExpertCommandResult> {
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
    input: CreateExpertInput,
  ): Promise<ExpertCommandResult> {
    const name = expertDisplayName({
      familyName: input.payload.familyName,
      givenName: input.payload.givenName,
      patronymic: input.payload.patronymic ?? null,
    })!;
    const base = taxonomySlugBase(name, "expert");
    if (input.payload.userId) {
      await this.assertUserLinkAvailable(input.payload.userId);
    }

    const uploaded = input.photo
      ? await this.normalizeAndUpload(input.photo, input.lease)
      : null;

    const row = await this.repo.transaction(async (tx) => {
      await this.repo.lockSlugSequence(tx, base);
      const slug = await allocateTaxonomySlug(base, "expert", (candidate) =>
        this.repo.slugTaken(tx, candidate),
      );
      if (input.payload.userId) {
        const link = await this.repo.lockUserAndFindOwner(
          tx,
          input.payload.userId,
        );
        this.assertUserLinkState(link);
      }
      const fileId = uploaded ? await this.files.store(tx, uploaded) : null;
      const created = await this.repo.insert(tx, {
        slug,
        familyName: input.payload.familyName,
        givenName: input.payload.givenName,
        patronymic: input.payload.patronymic ?? null,
        userId: input.payload.userId ?? null,
        professionalRole: input.payload.professionalRole ?? null,
        credentials: input.payload.credentials ?? null,
        affiliation: input.payload.affiliation ?? null,
        bio: input.payload.bio ?? null,
        photoRef: uploaded?.storageKey ?? null,
        photoFileId: fileId,
      });
      const detail = await this.toDetail(created, tx);
      await this.idempotency.complete(tx, input.lease, {
        status: 201,
        body: detail,
        etag: taxonomyETag(created.version),
        location: `/v1/admin/experts/${created.id}`,
      });
      return created;
    });

    return {
      detail: await this.toDetail(row),
      etag: taxonomyETag(row.version),
    };
  }

  private async updateCommand(
    input: UpdateExpertInput,
  ): Promise<ExpertCommandResult> {
    const current = await this.repo.findById(input.id);
    if (!current) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    if (current.version !== input.expectedVersion) {
      throw new TaxonomyError(
        "PRECONDITION_FAILED",
        "the expert changed since it was read; reload and retry",
      );
    }
    // A person who asked to be taken off the site is never repopulated by an
    // ordinary edit (012-design §2.4 / EARS-14). #1306 owns the removal itself;
    // this refusal exists from day one so no window allows the repopulation.
    if (current.contentRemovedAt !== null) {
      throw new TaxonomyError(
        "CONTENT_REMOVED",
        "this expert record was editorially removed and cannot be repopulated",
      );
    }

    if (typeof input.payload.userId === "string") {
      await this.assertUserLinkAvailable(input.payload.userId, current.id);
    }

    const publishBlockers = publishRequirementBlockers(current, input.payload);
    if (current.status === "published" && publishBlockers.length > 0) {
      throw new TaxonomyError(
        "PUBLISH_REQUIREMENTS_NOT_MET",
        "a published expert cannot be edited into an incomplete projection",
        publishBlockers,
      );
    }

    const uploaded = input.photo
      ? await this.normalizeAndUpload(input.photo, input.lease)
      : null;
    const clearing = input.payload.mediaAction === "clear";

    const row = await this.repo.transaction(async (tx) => {
      // Re-read under the row lock: everything above was optimistic.
      const locked = await this.repo.lockById(tx, input.id);
      if (!locked) throw new TaxonomyError("RESOURCE_NOT_FOUND");
      if (locked.version !== input.expectedVersion) {
        throw new TaxonomyError(
          "PRECONDITION_FAILED",
          "the expert changed since it was read; reload and retry",
        );
      }
      if (locked.contentRemovedAt !== null) {
        throw new TaxonomyError(
          "CONTENT_REMOVED",
          "this expert record was editorially removed and cannot be repopulated",
        );
      }
      if (typeof input.payload.userId === "string") {
        const link = await this.repo.lockUserAndFindOwner(
          tx,
          input.payload.userId,
          locked.id,
        );
        this.assertUserLinkState(link);
      }
      const postLockBlockers = publishRequirementBlockers(
        locked,
        input.payload,
      );
      if (locked.status === "published" && postLockBlockers.length > 0) {
        throw new TaxonomyError(
          "PUBLISH_REQUIREMENTS_NOT_MET",
          "a published expert cannot be edited into an incomplete projection",
          postLockBlockers,
        );
      }

      const fileId = uploaded ? await this.files.store(tx, uploaded) : null;
      const updated = await this.repo.updateVersioned(
        tx,
        input.id,
        input.expectedVersion,
        {
          ...(input.payload.familyName !== undefined
            ? { familyName: input.payload.familyName }
            : {}),
          ...(input.payload.givenName !== undefined
            ? { givenName: input.payload.givenName }
            : {}),
          ...(input.payload.patronymic !== undefined
            ? { patronymic: input.payload.patronymic ?? null }
            : {}),
          ...(input.payload.userId !== undefined
            ? { userId: input.payload.userId }
            : {}),
          ...(input.payload.professionalRole !== undefined
            ? { professionalRole: input.payload.professionalRole ?? null }
            : {}),
          ...(input.payload.credentials !== undefined
            ? { credentials: input.payload.credentials ?? null }
            : {}),
          ...(input.payload.affiliation !== undefined
            ? { affiliation: input.payload.affiliation ?? null }
            : {}),
          ...(input.payload.bio !== undefined
            ? { bio: input.payload.bio ?? null }
            : {}),
          ...(uploaded || clearing
            ? { photoRef: uploaded?.storageKey ?? null, photoFileId: fileId }
            : {}),
        },
      );
      if (!updated) {
        throw new TaxonomyError(
          "PRECONDITION_FAILED",
          "the expert changed since it was read; reload and retry",
        );
      }
      // The released object's deletion obligation is durable and rides the SAME
      // transaction as the link change (012-design §5.1).
      const freedKey = await this.files.release(
        tx,
        locked.photoFileId,
        updated.photoFileId,
      );
      if (freedKey) {
        await this.cleanup.enqueue(tx, {
          cleanupKind: uploaded ? "replace" : "clear",
          entityKind: "expert",
          entityId: updated.id,
          slot: "photo",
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
   * `draft → published`, which is a change to the SPEAKER PROJECTION of every
   * event this expert is linked to (012-design §4), not just to one row.
   *
   * An active `event_experts` link is invisible while its expert is a draft:
   * `eligibleExpertLinks` filters on `experts.status = 'published'`. Publishing
   * therefore makes every one of this expert's slots appear at once. Since the
   * EARS-24 cutover (#1607) `event_experts` is the ONLY speaker source, and two
   * active links can never share a position (the partial unique index
   * `event_experts_event_position_active_uniq` forbids it regardless of anyone's
   * publication state), so publication itself can no longer double-book a
   * position.
   *
   * Lock order is the §3.1 one: the expert, then its events by ascending id —
   * the order every `event_experts` write takes, so the two queue instead of
   * deadlocking (#4737). A link set that moved between the discovery and the
   * locks is a 412, never a late event lock.
   */
  private async publishCommand(
    input: PublishExpertInput,
  ): Promise<ExpertCommandResult> {
    // Optimistic pre-flight OUTSIDE the transaction: a doomed request never
    // opens one. Every check below repeats under the locks.
    const current = await this.repo.findById(input.id);
    if (!current) throw new TaxonomyError("RESOURCE_NOT_FOUND");

    const row = await this.repo.transaction(async (tx) => {
      // 1. Discover the affected events BEFORE any lock.
      const discovered = await this.repo.activeEventSlots(tx, input.id);
      // 2. Lock the expert.
      const locked = await this.repo.lockById(tx, input.id);
      if (!locked) throw new TaxonomyError("RESOURCE_NOT_FOUND");
      // 3. Then the events, ascending stable id (the repository owns the ordering).
      await this.repo.lockEvents(
        tx,
        discovered.map((slot) => slot.eventId),
      );
      if (locked.version !== input.expectedVersion) {
        throw new TaxonomyError(
          "PRECONDITION_FAILED",
          "the expert changed since it was read; reload and retry",
        );
      }
      // §2.4: a person who asked to be taken off the site is never republished —
      // checked before the transition rule, because "removed" is the stronger
      // statement and must not be reported as a mere lifecycle mismatch.
      if (locked.contentRemovedAt !== null) {
        throw new TaxonomyError(
          "CONTENT_REMOVED",
          "this expert record was editorially removed and cannot be published",
        );
      }
      if (locked.status !== "draft") {
        throw new TaxonomyError(
          "INVALID_TRANSITION",
          locked.status === "published"
            ? "this expert is already published"
            : "this expert is retired; restore it before publishing it again",
        );
      }

      // 4. Re-run the discovery under the locks: a link added, retired or
      //    re-positioned since step 1 means this publish was decided against a
      //    projection the operator never saw.
      const confirmed = await this.repo.activeEventSlots(tx, input.id);
      if (!sameSlotSet(discovered, confirmed)) {
        throw new TaxonomyError(
          "PRECONDITION_FAILED",
          "this expert's event links changed while the publish was being decided; reload and retry",
        );
      }

      const blockers = publishRequirementBlockers(locked);
      if (blockers.length > 0) {
        throw new TaxonomyError(
          "PUBLISH_REQUIREMENTS_NOT_MET",
          "this expert is not complete enough to publish",
          blockers,
        );
      }

      const moved = await this.repo.transitionVersioned(
        tx,
        input.id,
        input.expectedVersion,
        {
          status: "published",
          deletedAt: null,
          // Set ONCE and never re-stamped: a republished expert keeps the date
          // it first became public, which is what pins its slug (LD-3).
          ...(locked.firstPublishedAt ? {} : { firstPublishedAt: new Date() }),
        },
      );
      if (!moved) {
        throw new TaxonomyError(
          "PRECONDITION_FAILED",
          "the expert changed since it was read; reload and retry",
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
   * 012 EARS-13/14 — retire or restore the SAME expert row behind the §3.1
   * envelope. Every join, school, column and lesson stays as it is: the public
   * reads drop the person by filtering.
   *
   * The refusal order is §6's: a stale version, envelope or dependency is
   * 412 `LIFECYCLE_IMPACT_STALE` before any 409 is considered.
   */
  private async transitionCommand(
    input: ExpertTransitionInput,
  ): Promise<ExpertCommandResult> {
    const row = await withSerializationAbortMapping(() =>
      this.repo.serializableTransaction(async (tx) => {
        const locked = await this.repo.lockById(tx, input.id);
        if (!locked) throw new TaxonomyError("RESOURCE_NOT_FOUND");
        if (locked.version !== input.expectedVersion) throw staleExpert();

        // §3.2 lock order: the expert, its events, its projects. A linked event
        // or project that moved since this snapshot aborts here as stale.
        const incident = await this.repo.discoverIncident(tx, input.id);
        await this.repo.lockEvents(
          tx,
          incident.events
            .filter((link) => link.status === "active")
            .map((link) => link.event.id),
        );
        await this.repo.lockProjects(
          tx,
          incident.projects
            .filter((link) => link.status === "active")
            .map((link) => link.project.id),
        );

        const expected: LifecycleImpactBinding = {
          transition: input.transition,
          targetKind: "expert",
          targetId: locked.id,
          targetVersion: locked.version,
          fingerprint: this.impact.fingerprint(fingerprintTuples(incident)),
        };
        this.impact.verify(input.impactToken, expected);

        assertExpertTransitionApplies(locked.status, input.transition);
        if (
          input.transition === "restore" &&
          locked.contentRemovedAt !== null
        ) {
          throw new TaxonomyError(
            "CONTENT_REMOVED",
            "this expert record was editorially removed and cannot be restored",
          );
        }
        if (input.transition === "retire") assertNoCuratedProject(incident);

        const moved = await this.repo.transitionVersioned(
          tx,
          input.id,
          input.expectedVersion,
          input.transition === "retire"
            ? { status: "retired", deletedAt: new Date() }
            : // An ordinary restore returns an entity to `draft`, never straight
              // back to `published`; `first_published_at` is kept (LD-3).
              { status: "draft", deletedAt: null },
        );
        if (!moved) throw staleExpert();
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

  /**
   * `GET /v1/public/experts/count` (029 EARS-4) — the published experts, read
   * live from the registry so a publish or a retire of a published expert
   * changes the next answer and a restore to `draft` does not.
   */
  async publicCount(): Promise<PublicExpertCount> {
    return { count: await this.repo.countPublished() };
  }

  /**
   * `GET /v1/public/experts` (029 EARS-16, 050 EARS-19) — the published experts
   * that match the search and the picked projects, earliest
   * `first_published_at` first (slug tie-break), each item exactly the 012
   * public summary + `initials` + `firstProject`. Read live, so a publish, a
   * retire or a link change shows on the next read.
   */
  async publicList(query: PublicExpertListQuery): Promise<PublicExpertList> {
    const list = await this.repo.listPublished(query);
    return {
      data: await this.publicListItems(list.rows, list.pickedProjects),
      total: list.total,
      listTotal: list.listTotal,
      facets: { project: list.projectOptions },
    };
  }

  /**
   * 032 EARS-31 — the public experts of an organisation's public projects and,
   * `withEvents`, of its events too, as the items of {@link publicList}.
   */
  async ofOrganisation(
    organisationId: string,
    limit: number,
    { withEvents }: { withEvents: boolean },
  ): Promise<OrganisationExperts> {
    const { rows, total } = await this.repo.listOfOrganisation(
      organisationId,
      limit,
      withEvents ? new Date() : null,
    );
    return { data: await this.publicListItems(rows), total };
  }

  private async publicListItems(
    rows: readonly Expert[],
    pickedProjects: readonly string[] = [],
  ): Promise<PublicExpertListItem[]> {
    const firstProjects = await this.repo.firstPublicProjects(
      rows.map((expert) => expert.id),
      pickedProjects,
    );
    const photos = await this.files.urlsOf(
      rows.map((expert) => expert.photoFileId),
    );
    return rows.map((expert) => ({
      ...this.publicSummary(expert, photos.get(expert.photoFileId) ?? null),
      firstProject: firstProjects.get(expert.id) ?? null,
    }));
  }

  /** `GET /v1/public/experts/:idOrSlug` (031 EARS-1) — `PublicExpert` of 012 §5.2. */
  async publicExpert(idOrSlug: string): Promise<PublicExpert> {
    const expert = await this.publicExperts.resolve(idOrSlug);
    const photoUrl = await this.files.urlOf(expert.photoFileId);
    return { ...this.publicSummary(expert, photoUrl), bio: expert.bio ?? "" };
  }

  /** The 012 §5.2 public summary of one public expert, plus the `initials`. */
  private publicSummary(
    expert: Expert,
    photoUrl: string | null,
  ): Omit<PublicExpert, "bio"> {
    // A public row has a display name by its query; the optional regalia
    // become "" on every public read (012 §5.2).
    const name = expertDisplayName(expert) ?? "";
    return {
      id: expert.id,
      slug: expert.slug,
      name,
      professionalRole: expert.professionalRole ?? "",
      credentials: expert.credentials ?? "",
      affiliation: expert.affiliation ?? "",
      photoUrl,
      initials: expertInitials(name),
    };
  }

  /** `GET /v1/admin/experts/:id` — detail by stable id, retired rows included. */
  async detail(id: string): Promise<ExpertCommandResult> {
    const row = await this.repo.findById(id);
    if (!row) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    return {
      detail: await this.toDetail(row),
      etag: taxonomyETag(row.version),
    };
  }

  /** `GET /v1/admin/experts` — the shared admin list with LD-6 name search. */
  async list(query: AdminTaxonomyListQuery): Promise<ExpertAdminList> {
    const { rows, total } = await this.repo.list(query);
    return {
      data: rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        name: expertDisplayName(row),
        professionalRole: row.professionalRole,
        status: row.status,
        version: row.version,
        updatedAt: row.updatedAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Expert-form selector; eligibility remains write-authoritative in the command. */
  async listEligibleUsers(
    query: EligibleExpertUserQuery,
  ): Promise<EligibleExpertUserList> {
    const { rows, total } = await this.repo.listEligibleUsers(query);
    return {
      data: rows,
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Normalize the upload and PUT the canonical bytes under a deterministic,
   * record-scoped key with write-once semantics. Byte-for-byte the project
   * vertical's flow against the SAME shared normalizer — there is no second
   * decoder and no expert-specific media profile (012-design §2.2).
   */
  private async normalizeAndUpload(
    photo: UploadedImage,
    lease: IdempotencyLease,
  ): Promise<StoredUpload> {
    const normalized = await this.normalizer.normalize(photo);
    const key = this.idempotency.objectKeyFor({
      lease,
      prefix: PHOTO_PREFIX,
      canonicalSha256: normalized.canonicalSha256,
      extension: "webp",
    });
    const upload: StoredUpload = {
      storageKey: key,
      kind: "expert_photo",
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
        this.logger.log(
          `photo object ${key} already present — resumed request`,
        );
        return upload;
      }
      this.logger.error(
        `object storage refused the photo PUT: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      throw new TaxonomyError(
        "MEDIA_STORAGE_UNAVAILABLE",
        "the photo could not be stored; no expert data changed",
      );
    }
    return upload;
  }

  private async toDetail(
    row: Expert,
    tx?: FilesTx,
  ): Promise<ExpertAdminDetail> {
    const name = expertDisplayName(row);
    return {
      id: row.id,
      slug: row.slug,
      name,
      familyName: row.familyName,
      givenName: row.givenName,
      patronymic: row.patronymic,
      userId: row.userId,
      professionalRole: row.professionalRole,
      credentials: row.credentials,
      affiliation: row.affiliation,
      bio: row.bio,
      photoUrl: await this.files.urlOf(row.photoFileId, tx),
      // Computed ONCE, server-side: the admin avatar, the public projection
      // (#1294) and the merged speaker projection (#1290) all render the same
      // fallback for the same person (012-design §2.2).
      initials: expertInitials(name),
      status: row.status,
      firstPublishedAt: row.firstPublishedAt?.toISOString() ?? null,
      contentRemovedAt: row.contentRemovedAt?.toISOString() ?? null,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async assertUserLinkAvailable(
    userId: string,
    exceptExpertId?: string,
  ): Promise<void> {
    this.assertUserLinkState(
      await this.repo.userLinkStateAnywhere(userId, exceptExpertId),
    );
  }

  private assertUserLinkState(link: { exists: boolean; owned: boolean }): void {
    if (!link.exists) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    if (link.owned) {
      throw new TaxonomyError(
        "USER_EXPERT_CONFLICT",
        "the selected User already owns another Expert",
      );
    }
  }
}

/**
 * What a published expert would still lack after the patch (EARS-5, the §2.2
 * publish matrix): a family name, a given name, and at least one of the
 * professional role and the credentials. Affiliation, bio and photo are
 * optional. The either-or requirement is ONE gap, so it is one blocker, at
 * `professionalRole` — the first of the two fields on the form. Publish and
 * the PATCH of a published expert share this rule.
 *
 * An empty value is null here: the request schemas trim and refuse a blank
 * string. The column CHECKs refuse only the zero-length string, so text of
 * spaces can come from direct SQL alone, and this rule would count it as filled.
 */
function publishRequirementBlockers(
  current: Expert,
  patch: UpdateExpertRequest = {},
): { path: string; message: string }[] {
  const filled = (
    field: "familyName" | "givenName" | "professionalRole" | "credentials",
  ) => (patch[field] === undefined ? current[field] : patch[field]) != null;
  const blockers: { path: string; message: string }[] = [];
  if (!filled("familyName")) {
    blockers.push({
      path: "familyName",
      message: "a published expert requires a family name",
    });
  }
  if (!filled("givenName")) {
    blockers.push({
      path: "givenName",
      message: "a published expert requires a given name",
    });
  }
  if (!filled("professionalRole") && !filled("credentials")) {
    blockers.push({
      path: "professionalRole",
      message: "a published expert requires a professional role or credentials",
    });
  }
  return blockers;
}

/** §5.3: a stale target version on retire/restore is a stale confirmation. */
function staleExpert(): TaxonomyError {
  return new TaxonomyError(
    "LIFECYCLE_IMPACT_STALE",
    "the expert changed since the preview; reload the preview and confirm again",
  );
}

/** `draft | published → retire`, `retired → restore` (012-design §2.1). */
function assertExpertTransitionApplies(
  status: Expert["status"],
  transition: TaxonomyLifecycleTransition,
): void {
  const applies =
    transition === "retire" ? status !== "retired" : status === "retired";
  if (applies) return;
  throw new TaxonomyError(
    "INVALID_TRANSITION",
    transition === "retire"
      ? "this expert is already retired"
      : "this expert is not retired, so there is nothing to restore",
  );
}

/**
 * §3.2: a published project keeps exactly one eligible curator, so its curator
 * cannot be retired. The refusal names every such project, so the operator knows
 * where to hand the seat over.
 */
function assertNoCuratedProject(incident: ExpertIncident): void {
  const curated = incident.projects.filter(
    (link) =>
      link.status === "active" &&
      link.role === "curator" &&
      link.project.status === "published",
  );
  if (curated.length === 0) return;
  throw new TaxonomyError(
    "PUBLISHED_PROJECT_REQUIRES_CURATOR",
    "this expert is the sole curator of published projects; hand each seat over first",
    curated.map(({ project }) => ({
      path: `${OUTPUT_KIND_IN_USE_PATH_PREFIX}${project.id}`,
      message: project.title,
    })),
  );
}

/** The role as the preview dialog shows it — the wording of the admin tables. */
const PROJECT_ROLE_LABEL = { curator: "куратор", member: "участник" } as const;

/**
 * What the operator is SHOWN (§3.1): only currently public pages that stop
 * naming the person. Retiring a draft withdraws nothing anyone can see, and a
 * restore returns a `draft`, so both truthfully list nothing. Event links come
 * last: they run to dozens and would push every other row out of sight.
 */
function affectedRows(
  expert: Expert,
  transition: TaxonomyLifecycleTransition,
  incident: ExpertIncident,
): LifecycleImpactRow[] {
  if (transition !== "retire" || expert.status !== "published") return [];
  const name = expertDisplayName(expert) ?? expert.slug;
  const join = { slug: null, status: "active" } as const;
  return [
    {
      kind: "expert",
      id: expert.id,
      title: name,
      slug: expert.slug,
      status: "published",
    },
    ...incident.projects
      .filter((link) => link.status === "active" && link.project.public)
      .map((link) => ({
        kind: "project↔expert" as const,
        id: link.relationId,
        title: `«${link.project.title} — ${name}, ${PROJECT_ROLE_LABEL[link.role]}»`,
        ...join,
      })),
    ...(["schools", "columns"] as const).flatMap((list) =>
      incident[list]
        .filter((row) => row.status === "published")
        .map((row) => ({
          kind:
            list === "schools" ? ("school" as const) : ("material" as const),
          id: row.id,
          title: row.title,
          slug: row.slug,
          status: "published" as const,
        })),
    ),
    ...incident.lessons
      .filter(
        (row) => row.status === "published" && row.courseStatus === "published",
      )
      .map((row) => ({
        kind: "lesson" as const,
        id: row.id,
        title: row.title,
        slug: null,
        status: "published" as const,
      })),
    ...incident.events
      .filter((link) => link.status === "active" && isPublicEvent(link.event))
      .map((link) => ({
        kind: "event↔expert" as const,
        id: link.relationId,
        title: `«${link.event.title} — ${name}»`,
        ...join,
      })),
  ];
}

/** The public-event test the event traversals apply (§5.2). */
function isPublicEvent(
  event: ExpertIncident["events"][number]["event"],
): boolean {
  return (
    event.recordStatus === "active" &&
    ((PUBLIC_EVENT_STATES as readonly string[]).includes(event.state) ||
      isPublicCancelled(event))
  );
}

/** The canonical fingerprint input (§3.1) — EVERY incident row, hidden ones included. */
function fingerprintTuples(incident: ExpertIncident): LifecycleImpactTuple[] {
  return [
    ...incident.events.map((link) => ({
      kind: "event_experts",
      id: link.relationId,
      version: link.version,
      state: link.status,
      eligibility: `${link.event.id}:${link.event.recordStatus}:${link.event.state}:${link.event.cancelledFrom ?? ""}`,
    })),
    ...incident.projects.map((link) => ({
      kind: "project_experts",
      id: link.relationId,
      version: link.version,
      state: `${link.status}:${link.role}`,
      eligibility: `${link.project.id}:${link.project.status}:${link.project.public}`,
    })),
    ...(["schools", "columns"] as const).flatMap((list) =>
      incident[list].map((row) => ({
        kind: list,
        id: row.id,
        version: row.version,
        state: row.status,
        eligibility: "own-state",
      })),
    ),
    ...incident.lessons.map((row) => ({
      kind: "lessons",
      id: row.id,
      version: row.version,
      state: row.status,
      eligibility: `${row.courseId}:${row.courseStatus}`,
    })),
  ];
}

/** Two slot sets are the same when every (link, event, position) triple matches. */
function sameSlotSet(
  a: readonly ExpertEventSlot[],
  b: readonly ExpertEventSlot[],
): boolean {
  if (a.length !== b.length) return false;
  // Both reads come back in the SAME repository-fixed order, so a positional
  // comparison is exact — no re-sorting that could hide a reordering.
  return a.every((slot, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      slot.linkId === other.linkId &&
      slot.eventId === other.eventId &&
      slot.position === other.position
    );
  });
}
