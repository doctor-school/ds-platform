import type { EventRegistrantNotices } from "./event-registrant-notices.js";
import type { EventPollsService } from "../event-polls/event-polls.service.js";
import { Logger } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Event } from "@ds/db";
import type {
  ObjectStorage,
  PutObjectInput,
  StorageProbeResult,
  StoredObject,
} from "../storage/index.js";
import type { EventsRepository, EventAggregate } from "./events.repository.js";
import type { SpeakerProjectionService } from "../taxonomy/speaker-projection.service.js";
import type { RecordingsProjectionService } from "../recordings/recordings.projection.js";
import type { PresencePublisher } from "../room/presence-publisher.service.js";
import type { AttendanceFactsProducer } from "../room/attendance-facts.producer.js";
import { EventsService, type UploadedPdf } from "./events.service.js";

// 007 EARS-2 — GC-on-supersede (#627). When a program-PDF replacement commits
// the reference swap, the superseded object key is deleted from object storage
// (the bucket's steady state stays exactly the referenced set). The delete is
// BEST-EFFORT and strictly AFTER the durable commit: a failed delete leaves a
// rare, warn-logged orphan but never fails the upload, and a crash before the
// commit never deletes a still-referenced object. The unit harness drives the
// service against an in-memory storage/repo pair so the failure branch (a
// throwing delete) is exercisable — the happy path against the real MinIO lives
// in test/admin/edit-event.e2e-spec.ts.

const OLD_KEY = "events/programs/test-event-1a2b/1000-program.pdf";

/** The seed «Вебинар» kind the fixture event carries (012 EARS-27). */
const KIND = {
  id: "22222222-2222-4222-8222-222222222222",
  slug: "vebinar",
  title: "Вебинар",
};

function baseEvent(programPdfRef: string | null): Event {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "test-event-1a2b",
    // 014 EARS-23 (#1741) — every event now declares which lifecycle machine it
    // is on; the 007 platform fixture is `platform`.
    origin: "platform",
    title: "Тестовое мероприятие",
    school: "Кардиология сегодня",
    startsAt: new Date("2026-07-17T16:00:00.000Z"),
    durationMin: 90,
    description: "",
    specialties: ["cardiology"],
    venue: null,
    programPdfRef,
    state: "published",
    // 020 (#1764) — attendance mode + remaining offline seats. The fixture is a
    // plain online webinar with no seat limit, the shipped corpus's shape.
    participationFormat: "online",
    // 012 EARS-26 / EARS-29 (#2509) — the event's kind and storefront audience.
    kindId: KIND.id,
    audience: "doctors",
    seatsLeft: null,
    // 007 EARS-12 (#2913) — the registrant count is shown (the default).
    hideSignUpCount: false,
    // 007 EARS-13 (#2911) — the live count is hidden from viewers (the default).
    showPresenceCount: false,
    liveAt: null,
    // 014 (#1339) — the operator's recording-readiness date; unset here.
    recordingExpectedBy: null,
    // 007 EARS-17 (#4427) — not cancelled: the cancellation columns are null.
    cancelledFrom: null,
    cancellationReason: null,
    cancellationPublicText: null,
    replacementEventId: null,
    // #1278 — the ADR-0003 §3.6 retained-row lifecycle. A fixture event is a
    // live record, so it is `active` with no `deleted_at`.
    recordStatus: "active",
    deletedAt: null,
    // #1593 — the optimistic-concurrency counter; a fresh fixture is at its
    // insert default.
    version: 1,
    createdAt: new Date("2026-07-01T00:00:00.000Z"),
    updatedAt: new Date("2026-07-01T00:00:00.000Z"),
  };
}

function aggregate(event: Event): EventAggregate {
  return { event, streamConfig: null };
}

/** In-memory storage recording call order; `delete` optionally throws. */
class RecordingStorage implements ObjectStorage {
  readonly ops: string[] = [];
  readonly deleted: string[] = [];
  deleteError: Error | null = null;

  put(input: PutObjectInput): Promise<StoredObject> {
    this.ops.push(`put:${input.key}`);
    return Promise.resolve({ key: input.key, url: `memory://${input.key}` });
  }

  urlFor(key: string): Promise<string> {
    return Promise.resolve(`memory://${key}`);
  }

  exists(): Promise<boolean> {
    return Promise.resolve(true);
  }

  getBytes(): Promise<Buffer | null> {
    return Promise.resolve(null);
  }

  delete(key: string): Promise<void> {
    this.ops.push(`delete:${key}`);
    if (this.deleteError) return Promise.reject(this.deleteError);
    this.deleted.push(key);
    return Promise.resolve();
  }

  copy(sourceKey: string, targetKey: string): Promise<void> {
    this.ops.push(`copy:${sourceKey}->${targetKey}`);
    return Promise.resolve();
  }

  probe(): Promise<StorageProbeResult> {
    return Promise.resolve({ ok: true });
  }

  // The 024 multipart video upload is not part of an event write.
  createMultipartUpload(): Promise<string> {
    return Promise.reject(new Error("not used by events"));
  }

  presignUploadPart(): Promise<string> {
    return Promise.reject(new Error("not used by events"));
  }

  completeMultipartUpload(): Promise<void> {
    return Promise.reject(new Error("not used by events"));
  }

  abortMultipartUpload(): Promise<void> {
    return Promise.reject(new Error("not used by events"));
  }

  head(): Promise<null> {
    return Promise.resolve(null);
  }
}

/** A repo stub whose `updateEvent` records the commit point and echoes the patch. */
function repoStub(current: EventAggregate, ops: string[]) {
  return {
    findById: vi.fn(() => Promise.resolve(current)),
    findKinds: vi.fn(() => Promise.resolve(new Map([[KIND.id, KIND]]))),
    updateEvent: vi.fn(
      (
        _id: string,
        patch: { programPdfRef?: string | null },
      ): Promise<EventAggregate> => {
        ops.push("commit");
        return Promise.resolve(
          aggregate({
            ...current.event,
            programPdfRef:
              patch.programPdfRef !== undefined
                ? patch.programPdfRef
                : current.event.programPdfRef,
          }),
        );
      },
    ),
  };
}

/**
 * The 012 EARS-8 merged speaker resolver as this admin-side unit sees it: the
 * suite drives `update()`, which never reads a public speaker projection, so the
 * double answers an empty projection and records nothing. It is a genuine stub
 * of a real collaborator, not a stand-in for missing behaviour — the merge
 * itself is proven end-to-end in `test/taxonomy/speaker-projection.e2e-spec.ts`.
 */
function speakerProjectionStub(): SpeakerProjectionService {
  return {
    resolve: () => Promise.resolve([]),
    resolveMany: (ids: string[]) =>
      Promise.resolve(new Map(ids.map((id) => [id, []]))),
  } as unknown as SpeakerProjectionService;
}

/**
 * The neutral recording answer: nothing published. These unit tests are about
 * the 004 allow-list and the lifecycle rules, not about EARS-3 resolution — the
 * projection's own behaviour is covered by `recordings.projection` and the 014
 * e2e suite.
 */
const PREPARING_PROJECTION = {
  state: "preparing" as const,
  primaryKind: null,
  secondaryKind: null,
  posterUrl: null,
  expectedBy: null,
  durationSec: null,
};

function service(
  storage: RecordingStorage,
  repo: unknown,
  attendanceFacts: unknown = {
    recordEventEnd: () => Promise.resolve(() => Promise.resolve()),
  },
): EventsService {
  return new EventsService(
    storage,
    repo as EventsRepository,
    speakerProjectionStub(),
    {
      // Both forms answer from ONE stub value: the real service derives the
      // single-event form from the batch form, so a fake that let them drift
      // would hide exactly the disagreement `toPublicPage` must not have.
      resolveRecordingProjections: (ids: string[]) =>
        Promise.resolve(new Map(ids.map((id) => [id, PREPARING_PROJECTION]))),
      resolveRecordingProjection: () => Promise.resolve(PREPARING_PROJECTION),
    } as unknown as RecordingsProjectionService,
    { refresh: () => Promise.resolve() } as unknown as PresencePublisher,
    attendanceFacts as AttendanceFactsProducer,
    {
      rescheduled: () => {},
      cancelled: () => {},
    } as unknown as EventRegistrantNotices,
    {
      closeAtEventEnd: () => Promise.resolve(() => {}),
      copyToEvent: () => Promise.resolve(),
    } as unknown as EventPollsService,
  );
}

const replacementPdf: UploadedPdf = {
  filename: "program-v2.pdf",
  contentType: "application/pdf",
  body: Buffer.from("%PDF-1.4\nV2\n%%EOF"),
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("007 EARS-2 — superseded program-PDF GC (unit; #627)", () => {
  it("EARS-2: a successful supersede deletes the superseded object key — strictly after the reference swap commits", async () => {
    const storage = new RecordingStorage();
    const repo = repoStub(aggregate(baseEvent(OLD_KEY)), storage.ops);
    const svc = service(storage, repo);

    const detail = await svc.update(
      "11111111-1111-4111-8111-111111111111",
      {},
      replacementPdf,
    );

    // The old key — and only the old key — was deleted.
    expect(storage.deleted).toEqual([OLD_KEY]);
    // …and only AFTER the reference swap durably committed (never before — a
    // crash between delete and commit must not lose a still-referenced object).
    const commitAt = storage.ops.indexOf("commit");
    const deleteAt = storage.ops.indexOf(`delete:${OLD_KEY}`);
    expect(commitAt).toBeGreaterThanOrEqual(0);
    expect(deleteAt).toBeGreaterThan(commitAt);
    // The new reference is what the detail serves.
    expect(detail?.programPdfRef).not.toBe(OLD_KEY);
    expect(detail?.programPdfRef).toContain("program-v2.pdf");
  });

  it("EARS-2: a failed superseded-object delete is best-effort — the edit still succeeds serving the new file, and the orphan key is warn-logged", async () => {
    const storage = new RecordingStorage();
    storage.deleteError = new Error("minio: connection reset");
    const repo = repoStub(aggregate(baseEvent(OLD_KEY)), storage.ops);
    const svc = service(storage, repo);
    const warn = vi
      .spyOn(Logger.prototype, "warn")
      .mockImplementation(() => undefined);

    const detail = await svc.update(
      "11111111-1111-4111-8111-111111111111",
      {},
      replacementPdf,
    );

    // The upload is NOT failed by the delete error: the swap stands.
    expect(detail).not.toBeNull();
    expect(detail?.programPdfRef).not.toBe(OLD_KEY);
    expect(detail?.programPdfRef).toContain("program-v2.pdf");
    // The orphan is surfaced as a structured warn carrying the orphan key.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain(OLD_KEY);
  });

  it("EARS-2: no storage delete fires when the event had no prior PDF, nor when no replacement rides the request", async () => {
    // No prior PDF: a replacement stores the first key — nothing to GC.
    const noPrior = new RecordingStorage();
    const svcA = service(
      noPrior,
      repoStub(aggregate(baseEvent(null)), noPrior.ops),
    );
    await svcA.update(
      "11111111-1111-4111-8111-111111111111",
      {},
      replacementPdf,
    );
    expect(noPrior.deleted).toEqual([]);
    expect(noPrior.ops.filter((o) => o.startsWith("delete:"))).toEqual([]);

    // No replacement: a field-only edit leaves the stored object untouched.
    const noPdf = new RecordingStorage();
    const svcB = service(
      noPdf,
      repoStub(aggregate(baseEvent(OLD_KEY)), noPdf.ops),
    );
    await svcB.update("11111111-1111-4111-8111-111111111111", {
      title: "Обновлено",
    });
    expect(noPdf.deleted).toEqual([]);
    expect(noPdf.ops.filter((o) => o.startsWith("delete:"))).toEqual([]);
  });
});

// 007 EARS-1 — the created event's slug (#2616). The slug base is the title
// folded through the canonical taxonomy slugify (Cyrillic transliterated, same
// as directions/projects/experts); uniqueness stays the event's own random
// 8-hex suffix; a title with no sluggable character falls back to `event`.
describe("007 EARS-1 — event slug from the title (unit; #2616)", () => {
  async function createdSlug(title: string): Promise<string> {
    const insert = vi.fn((row: Event) =>
      Promise.resolve(
        aggregate({ ...baseEvent(null), ...row, state: "draft" }),
      ),
    );
    const repo = { ...repoStub(aggregate(baseEvent(null)), []), insert };
    await service(new RecordingStorage(), repo).create({
      title,
      school: "Кардиология сегодня",
      startsAtMsk: "2026-07-17T19:00",
      durationMin: 90,
      description: "",
      specialties: ["cardiology"],
      kindId: KIND.id,
      participationFormat: "online",
      audience: "doctors",
    } as Parameters<EventsService["create"]>[0]);
    return insert.mock.calls[0]![0].slug;
  }

  it("EARS-1: a Cyrillic title keeps its words in the slug, transliterated", async () => {
    expect(await createdSlug("Конгресс по ортобиологии")).toMatch(
      /^kongress-po-ortobiologii-[0-9a-f]{8}$/,
    );
  });

  it("EARS-1: a Latin title keeps its existing slug shape", async () => {
    expect(await createdSlug("Cardio Update 2026!")).toMatch(
      /^cardio-update-2026-[0-9a-f]{8}$/,
    );
  });

  it("EARS-1: a title with no sluggable character falls back to `event`", async () => {
    expect(await createdSlug("★ ✦ ★")).toMatch(/^event-[0-9a-f]{8}$/);
  });
});

describe("025 EARS-9 — the event's end reports attendance (unit; #3845)", () => {
  const ID = "11111111-1111-4111-8111-111111111111";
  const TX = { tx: true };

  /** A `live` event whose `updateStateWithAudit` runs the fence, then commits or rolls back. */
  function endingRepo(ops: string[], rollback: boolean) {
    const live = aggregate({ ...baseEvent(null), state: "live" });
    const ended = aggregate({
      ...live.event,
      state: "ended",
      updatedAt: new Date("2026-07-17T17:30:00.000Z"),
    });
    return {
      findById: vi.fn(() => Promise.resolve(live)),
      findKinds: vi.fn(() => Promise.resolve(new Map([[KIND.id, KIND]]))),
      updateStateWithAudit: vi.fn(
        async (
          _id: string,
          _to: string,
          _audit: unknown,
          fence?: (tx: unknown, row: EventAggregate) => Promise<void>,
        ) => {
          await fence?.(TX, ended);
          if (rollback) throw new Error("rolled back");
          ops.push("commit");
          return ended;
        },
      ),
    };
  }

  function producer(ops: string[]) {
    return {
      recordEventEnd: vi.fn(() => {
        ops.push("record");
        return Promise.resolve(() => {
          ops.push("publish");
          return Promise.resolve();
        });
      }),
    };
  }

  it("EARS-9: CloseRoom records attendance inside the end's transaction (scheduled duration, end instant) and publishes only after the commit", async () => {
    const ops: string[] = [];
    const facts = producer(ops);
    const svc = service(new RecordingStorage(), endingRepo(ops, false), facts);

    await svc.closeRoom(ID, null);

    expect(facts.recordEventEnd).toHaveBeenCalledWith(TX, {
      id: ID,
      durationMin: 90,
      endedAt: new Date("2026-07-17T17:30:00.000Z"),
    });
    expect(ops).toEqual(["record", "commit", "publish"]);
  });

  it("EARS-9: the generic transition into `ended` reports attendance the same way", async () => {
    const ops: string[] = [];
    const facts = producer(ops);
    const svc = service(new RecordingStorage(), endingRepo(ops, false), facts);

    await svc.transition(ID, "ended", null);

    expect(ops).toEqual(["record", "commit", "publish"]);
  });

  it("EARS-9: an end that rolls back never publishes PointsCredited", async () => {
    const ops: string[] = [];
    const facts = producer(ops);
    const svc = service(new RecordingStorage(), endingRepo(ops, true), facts);

    await expect(svc.closeRoom(ID, null)).rejects.toThrow("rolled back");

    expect(ops).toEqual(["record"]);
  });
});

describe("007 EARS-22 — CopyEvent program-PDF copy (unit; #4432)", () => {
  const SOURCE_ID = "11111111-1111-4111-8111-111111111111";
  const startsAt = "2027-03-04T16:30:00.000Z";

  function copyRepo(storage: RecordingStorage, fail: Error | null) {
    return {
      findById: vi.fn(() => Promise.resolve(aggregate(baseEvent(OLD_KEY)))),
      findKinds: vi.fn(() => Promise.resolve(new Map([[KIND.id, KIND]]))),
      insertCopy: vi.fn((row: Event) => {
        storage.ops.push("insert");
        if (fail) return Promise.reject(fail);
        return Promise.resolve(
          aggregate({ ...baseEvent(row.programPdfRef), ...row } as Event),
        );
      }),
    };
  }

  it("007 EARS-22: the PDF is copied to a new key BEFORE the insert, and the copy references the new key", async () => {
    const storage = new RecordingStorage();
    const svc = service(storage, copyRepo(storage, null));
    const detail = await svc.copy(SOURCE_ID, { startsAt }, null);
    expect(detail?.programPdfRef).toBeTruthy();
    expect(detail?.programPdfRef).not.toBe(OLD_KEY);
    expect(storage.ops).toEqual([
      `copy:${OLD_KEY}->${detail!.programPdfRef}`,
      "insert",
    ]);
    expect(storage.deleted).toEqual([]);
  });

  it("007 EARS-22: a refused insert deletes the copied object best-effort; a failed delete is warn-logged with the orphan key and the refusal still surfaces", async () => {
    const refusal = new Error("kind retired");
    const storage = new RecordingStorage();
    const svc = service(storage, copyRepo(storage, refusal));
    await expect(svc.copy(SOURCE_ID, { startsAt }, null)).rejects.toBe(refusal);
    const copied = storage.ops[0]!.split("->")[1]!;
    expect(storage.deleted).toEqual([copied]);

    const failing = new RecordingStorage();
    failing.deleteError = new Error("minio: connection reset");
    const warn = vi
      .spyOn(Logger.prototype, "warn")
      .mockImplementation(() => undefined);
    await expect(
      service(failing, copyRepo(failing, refusal)).copy(
        SOURCE_ID,
        { startsAt },
        null,
      ),
    ).rejects.toBe(refusal);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain(
      failing.ops[0]!.split("->")[1]!,
    );
  });
});
