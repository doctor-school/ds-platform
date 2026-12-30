import { Inject, Injectable } from "@nestjs/common";
import type { Event, EventRecording } from "@ds/db";
import {
  type EventOrigin,
  type AttachRecordingRequest,
  type RecordingAdminDetail,
  type RecordingAdminList,
  type RecordingAdminListQuery,
  type RecordingCommand,
  type RecordingStatus,
  RECORDING_TRANSITIONS,
  taxonomyETag,
  type UpdateRecordingRequest,
  validRecordingCommands,
} from "@ds/schemas";
import { FilesService, type FilesTx } from "../files/index.js";
import {
  type IdempotencyLease,
  IdempotencyService,
} from "../taxonomy/idempotency.service.js";
import { MediaCleanupService } from "../taxonomy/media/media-cleanup.service.js";
import { markReplayable, TaxonomyError } from "../taxonomy/taxonomy.errors.js";
import { RecordingsRepository } from "./recordings.repository.js";

// 014 EARS-1 / EARS-2 (#1339) — the recording commands (014-design §3). The whole
// state machine of this feature lives here, and it is deliberately small:
//
//   attach  → one `draft` row, if the (event, kind) slot is free
//   publish → `draft → published`, ONLY while the event is exactly `ended`
//   unpublish / retire / restore → the remaining three edges of §3
//
// Two rules are worth stating out loud because they are what the spec is about:
//
// 1. The EVENT's own lifecycle state is never written here. Publishing a
//    recording is not an event transition; it reads `events.state` and never
//    touches it. Grep this file for `events` — the only write target is
//    `event_recordings`.
// 2. There is no delete. `retire` sets `deleted_at`, frees the `(event_id, kind)`
//    slot and leaves the row addressable forever; `restore` is its inverse. No
//    method here, and no route on the controller, can remove a row.

/** A command result plus the ETag the client must echo on its next write. */
export interface RecordingCommandResult {
  detail: RecordingAdminDetail;
  etag: string;
}

export interface AttachRecordingInput {
  eventId: string;
  payload: AttachRecordingRequest;
  lease: IdempotencyLease;
}

export interface UpdateRecordingInput {
  eventId: string;
  recordingId: string;
  payload: UpdateRecordingRequest;
  expectedVersion: number;
  lease: IdempotencyLease;
}

export interface RecordingTransitionInput {
  eventId: string;
  recordingId: string;
  command: RecordingCommand;
  expectedVersion: number;
  lease: IdempotencyLease;
}

@Injectable()
export class RecordingsService {
  // Every dependency carries an EXPLICIT @Inject token, including the class ones:
  // the root-level `endpoint-authz` gate boots this module graph under `tsx`,
  // whose esbuild transform emits no `design:paramtypes`, so a type-inferred
  // injection resolves to `undefined` there while working fine under `nest build`
  // (see `apps/api/src/taxonomy/README.md`).
  constructor(
    @Inject(RecordingsRepository) private readonly repo: RecordingsRepository,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(MediaCleanupService) private readonly cleanup: MediaCleanupService,
  ) {}

  /**
   * `GET /v1/admin/events/:id/recordings` — 014 EARS-22 (#1612): one filtered,
   * paginated page of the event's retained rows, plus the two kind slots
   * projected UNFILTERED so the panel renders its primary surface and its
   * history from a single response (see `RecordingAdminListSchema`).
   */
  async list(
    eventId: string,
    query: RecordingAdminListQuery,
  ): Promise<RecordingAdminList> {
    const event = await this.repo.findEvent(eventId);
    if (!event) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    const publishable = recordingPublishable(event);
    const [{ rows, total }, slots] = await Promise.all([
      this.repo.listByEvent(eventId, query),
      this.repo.listSlots(eventId),
    ]);
    const posters = await this.files.urlsOf(
      [...rows, ...slots].map((row) => row.posterFileId),
    );
    const detailOf = (row: EventRecording) =>
      toDetail(row, publishable, posters.get(row.posterFileId) ?? null);
    return {
      data: rows.map(detailOf),
      total,
      page: query.page,
      pageSize: query.pageSize,
      slots: slots.map(detailOf),
      eventState: event.state,
      recordingExpectedBy: event.recordingExpectedBy,
    };
  }

  /** `POST /v1/admin/events/:id/recordings` — attach one `draft` recording. */
  attach(input: AttachRecordingInput): Promise<RecordingCommandResult> {
    return this.fenced(input.lease, () => this.attachCommand(input));
  }

  /** `PATCH …/:rid` — correct the source, poster or duration of the SAME row. */
  update(input: UpdateRecordingInput): Promise<RecordingCommandResult> {
    return this.fenced(input.lease, () => this.updateCommand(input));
  }

  /** `POST …/:rid/{publish,unpublish,retire,restore}` — one §3 edge. */
  transition(input: RecordingTransitionInput): Promise<RecordingCommandResult> {
    return this.fenced(input.lease, () => this.transitionCommand(input));
  }

  /**
   * Tag any DETERMINISTIC refusal with the idempotency record this request
   * already reserved, so the problem filter fenced-stores the outcome and an
   * exact retry replays the refusal instead of being told «still in progress»
   * (012-design §6 bullet 3, reused verbatim). A code outside the deterministic
   * set passes through untagged and stays takeover-eligible.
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

  private async attachCommand(
    input: AttachRecordingInput,
  ): Promise<RecordingCommandResult> {
    const event = await this.repo.findEvent(input.eventId);
    if (!event) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    // Pre-flight the occupied-slot refusal OUTSIDE the transaction so the
    // operator gets a message NAMING the row rather than an opaque unique
    // violation; the partial unique index remains the final race guard.
    const occupying = await this.repo.activeOfKindAnywhere(
      input.eventId,
      input.payload.kind,
    );
    if (occupying) throw kindOccupied(occupying);

    const detail = await this.repo.transaction(async (tx) => {
      // Re-check under the event row lock: everything above was optimistic.
      const lockedEvent = await this.repo.lockEvent(tx, input.eventId);
      if (!lockedEvent) throw new TaxonomyError("RESOURCE_NOT_FOUND");
      const raced = await this.repo.activeOfKind(
        tx,
        input.eventId,
        input.payload.kind,
      );
      if (raced) throw kindOccupied(raced);

      const created = await this.repo.insert(tx, {
        eventId: input.eventId,
        kind: input.payload.kind,
        provider: input.payload.provider,
        embedRef: input.payload.embedRef,
        posterRef: input.payload.posterRef ?? null,
        durationSec: input.payload.durationSec ?? null,
      });
      const detail = await this.detailOf(tx, created, lockedEvent);
      await this.idempotency.complete(tx, input.lease, {
        status: 201,
        body: detail,
        etag: taxonomyETag(created.version),
        location: `/v1/admin/events/${input.eventId}/recordings/${created.id}`,
      });
      return detail;
    });

    return { detail, etag: taxonomyETag(detail.version) };
  }

  private async updateCommand(
    input: UpdateRecordingInput,
  ): Promise<RecordingCommandResult> {
    const current = await this.loadOwned(input.eventId, input.recordingId);
    if (current.version !== input.expectedVersion) throw stalePrecondition();

    const detail = await this.repo.transaction(async (tx) => {
      const lockedEvent = await this.repo.lockEvent(tx, input.eventId);
      if (!lockedEvent) throw new TaxonomyError("RESOURCE_NOT_FOUND");
      const locked = await this.repo.lockById(tx, input.recordingId);
      if (!locked || locked.eventId !== input.eventId) {
        throw new TaxonomyError("RESOURCE_NOT_FOUND");
      }
      if (locked.version !== input.expectedVersion) throw stalePrecondition();
      // Editing the source of a RETIRED row is not a correction, it is a
      // resurrection through the back door: `restore` is the one way back, and
      // it re-checks the kind slot. Refused as the transition it pretends not
      // to be.
      if (locked.status === "retired") {
        throw new TaxonomyError(
          "INVALID_TRANSITION",
          "a retired recording is edited only after it is restored",
        );
      }

      // The linked file wins on every read, so an editor who changes the typed
      // poster unlinks it. A form that sends the stored value back does not; an
      // explicit removal does, whatever the typed value (EARS-20).
      const posterChanged =
        input.payload.posterRef !== undefined &&
        (input.payload.posterRef ?? null) !== locked.posterRef;

      const updated = await this.repo.updateVersioned(
        tx,
        input.recordingId,
        input.expectedVersion,
        {
          ...(input.payload.provider !== undefined
            ? { provider: input.payload.provider }
            : {}),
          ...(input.payload.embedRef !== undefined
            ? { embedRef: input.payload.embedRef }
            : {}),
          ...(input.payload.posterRef !== undefined
            ? { posterRef: input.payload.posterRef ?? null }
            : {}),
          ...(posterChanged || input.payload.posterAction === "clear"
            ? { posterFileId: null }
            : {}),
          ...(input.payload.durationSec !== undefined
            ? { durationSec: input.payload.durationSec ?? null }
            : {}),
        },
      );
      if (!updated) throw stalePrecondition();
      const freedKey = await this.files.release(
        tx,
        locked.posterFileId,
        updated.posterFileId,
      );
      if (freedKey) {
        await this.cleanup.enqueue(tx, {
          cleanupKind:
            posterChanged && updated.posterRef !== null ? "replace" : "clear",
          entityKind: "event_recording",
          entityId: updated.id,
          slot: "poster",
          objectKey: freedKey,
        });
      }
      const detail = await this.detailOf(tx, updated, lockedEvent);
      await this.idempotency.complete(tx, input.lease, {
        status: 200,
        body: detail,
        etag: taxonomyETag(updated.version),
      });
      return detail;
    });

    return { detail, etag: taxonomyETag(detail.version) };
  }

  private async transitionCommand(
    input: RecordingTransitionInput,
  ): Promise<RecordingCommandResult> {
    const current = await this.loadOwned(input.eventId, input.recordingId);
    if (current.version !== input.expectedVersion) throw stalePrecondition();

    const detail = await this.repo.transaction(async (tx) => {
      // The event lock is taken FIRST and always, in the same order everywhere
      // in this file — two commands racing on one event can then only queue,
      // never deadlock against each other.
      const lockedEvent = await this.repo.lockEvent(tx, input.eventId);
      if (!lockedEvent) throw new TaxonomyError("RESOURCE_NOT_FOUND");
      const locked = await this.repo.lockById(tx, input.recordingId);
      if (!locked || locked.eventId !== input.eventId) {
        throw new TaxonomyError("RESOURCE_NOT_FOUND");
      }
      if (locked.version !== input.expectedVersion) throw stalePrecondition();

      const edge = RECORDING_TRANSITIONS[input.command];
      if (!edge.from.includes(locked.status as RecordingStatus)) {
        throw new TaxonomyError(
          "INVALID_TRANSITION",
          `a ${locked.status} recording cannot be ${pastTense(input.command)}`,
        );
      }

      // §3: publication requires the event to be EXACTLY `ended`. `draft`,
      // `published`, `live` and `hidden` are each refused — `hidden` too,
      // because feature 004 routes a cancelled or never-aired event there and
      // handing it a player would advertise a broadcast that never happened.
      if (input.command === "publish" && !recordingPublishable(lockedEvent)) {
        throw new TaxonomyError(
          "EVENT_NOT_FINISHED",
          `publishing a recording requires a publishable event; a ${lockedEvent.origin} event in ${lockedEvent.state} is not`,
        );
      }
      // Restoring competes for the kind slot like a fresh attach does.
      if (input.command === "restore") {
        const occupying = await this.repo.activeOfKind(
          tx,
          input.eventId,
          locked.kind,
        );
        if (occupying) throw kindOccupied(occupying);
      }

      const patch = {
        status: edge.to,
        // Set ONCE on the first publish and never cleared: unpublish, retire and
        // restore all leave it alone, and the DB trigger refuses any attempt to
        // move it. A second publish therefore keeps the original instant.
        ...(edge.to === "published" && locked.firstPublishedAt === null
          ? { firstPublishedAt: new Date() }
          : {}),
        // `retired ⇔ deleted_at IS NOT NULL` is a DB CHECK; the two are written
        // together here so the row can never be half-retired.
        ...(edge.to === "retired"
          ? { deletedAt: new Date() }
          : locked.deletedAt !== null
            ? { deletedAt: null }
            : {}),
      };
      const updated = await this.repo.updateVersioned(
        tx,
        input.recordingId,
        input.expectedVersion,
        patch,
      );
      if (!updated) throw stalePrecondition();
      const detail = await this.detailOf(tx, updated, lockedEvent);
      await this.idempotency.complete(tx, input.lease, {
        status: 200,
        body: detail,
        etag: taxonomyETag(updated.version),
      });
      return detail;
    });

    return { detail, etag: taxonomyETag(detail.version) };
  }

  /** {@link toDetail} of a row this transaction has just written. */
  private async detailOf(
    tx: FilesTx,
    row: EventRecording,
    event: Event,
  ): Promise<RecordingAdminDetail> {
    return toDetail(
      row,
      recordingPublishable(event),
      await this.files.urlOf(row.posterFileId, tx),
    );
  }

  /**
   * The row, proven to belong to the addressed event. A recording of ANOTHER
   * event is `RESOURCE_NOT_FOUND` and not a 403: the path names a resource that
   * does not exist under it, and saying otherwise would confirm the id.
   */
  private async loadOwned(
    eventId: string,
    recordingId: string,
  ): Promise<EventRecording> {
    const row = await this.repo.findById(recordingId);
    if (!row || row.eventId !== eventId) {
      throw new TaxonomyError("RESOURCE_NOT_FOUND");
    }
    return row;
  }
}

/** 409 naming the row that holds the slot (EARS-1) — id and status, no source. */
function kindOccupied(row: EventRecording): TaxonomyError {
  return new TaxonomyError(
    "RECORDING_KIND_OCCUPIED",
    `recording ${row.id} (${row.status}) already holds the ${row.kind} slot of this event; retire it first`,
  );
}

function stalePrecondition(): TaxonomyError {
  return new TaxonomyError(
    "PRECONDITION_FAILED",
    "the recording changed since it was read; reload and retry",
  );
}

function pastTense(command: RecordingCommand): string {
  return command === "publish"
    ? "published"
    : command === "unpublish"
      ? "unpublished"
      : command === "retire"
        ? "retired"
        : "restored";
}

/**
 * Is this event's recording publishable at all (014-design §3 + §3.1)?
 *
 * On the PLATFORM machine the answer is 007's `ended` and nothing else: `draft`,
 * `published`, `live` and `hidden` are each refused — `hidden` too, because
 * feature 004 routes a cancelled or never-aired event there and handing it a
 * player would advertise a broadcast that never happened.
 *
 * On the LEGACY machine that gate is meaningless and, left in place, unsatisfiable:
 * an эфир held before features 006/007 existed never passed through the platform
 * room, so it can never reach `ended` (014-design §3.1 names exactly this trap),
 * while EARS-25 requires a PUBLISHED recording before «Архивировать» is legal.
 * Both legacy states are legitimate archival records of a broadcast that did air,
 * so publication is legal in either — the gate the platform machine needs has no
 * counterpart here, and 014 widens the precondition instead of loosening 007.
 */
function recordingPublishable(event: {
  state: string;
  origin: EventOrigin;
}): boolean {
  return event.origin === "legacy" || event.state === "ended";
}

/**
 * The admin projection of one row. `validCommands` is derived from the §3 table
 * plus the event's own state, so the panel renders exactly the buttons the server
 * will honour — a Publish button that always 409s is a worse surface than no
 * button, and this is the one place that decision is made.
 */
function toDetail(
  row: EventRecording,
  publishable: boolean,
  posterFileUrl: string | null,
): RecordingAdminDetail {
  const commands = validRecordingCommands(row.status as RecordingStatus).filter(
    (command) => command !== "publish" || publishable,
  );
  return {
    id: row.id,
    eventId: row.eventId,
    kind: row.kind,
    provider: row.provider,
    embedRef: row.embedRef,
    posterRef: row.posterRef,
    posterFileUrl,
    durationSec: row.durationSec,
    status: row.status,
    firstPublishedAt: row.firstPublishedAt?.toISOString() ?? null,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    version: row.version,
    validCommands: commands,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
