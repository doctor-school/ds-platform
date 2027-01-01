import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type pg from "pg";
import { FakeKinescopeApi } from "../../src/integrations/kinescope/kinescope-api.fake.js";
import { signDrmToken } from "../../src/integrations/kinescope/drm-token.js";
import {
  KINESCOPE_API,
  KINESCOPE_CONFIG,
  type KinescopeConfig,
  type KinescopeUploadOutcome,
  type KinescopeVideo,
} from "../../src/integrations/kinescope/kinescope.types.js";
import { loadEnv } from "../../src/config/env.schema.js";
import { VideoHandoffService } from "../../src/learning/video/video-handoff.service.js";
import { VideoReconcileSweep } from "../../src/learning/video/video-reconcile.sweep.js";
import { FakeObjectStorage } from "../../src/storage/storage.fake.js";
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from "../../src/storage/storage.types.js";
import {
  admin,
  bootHarness,
  buildCourse,
  call,
  doctor,
  publish,
  type BuiltCourse,
  type Harness,
  type Problem,
  type Reply,
} from "./harness.js";
import { mediaFile } from "../setup/media-files.js";

// 024 EARS-4/36, EARS-44…EARS-51 (#4574, 024-design §10) — lesson video on
// Kinescope over HTTP: the master upload into the private bucket (dev-stand S3,
// or the in-memory store without one), the handoff machine and its recovery
// over the Kinescope fake (V-21), the upload contract and the publish refusal
// (V-22), the Basic-auth webhook with its API re-read and the reconciliation
// (V-23), the DRM token on the step read and the `drm-auth` viewer check
// (V-24). Every handoff outcome is learnt from the fake's API answers only.

/** Records the handoff row as committed before every POST (EARS-47). */
class ProbingKinescope extends FakeKinescopeApi {
  pool: pg.Pool | null = null;
  readonly seenBeforePost: ({
    state: string;
    outcome_unknown: boolean;
  } | null)[] = [];

  override async uploadByUrl(input: {
    sourceUrl: string;
    title: string;
  }): Promise<KinescopeUploadOutcome> {
    const { rows } = await this.pool!.query<{
      state: string;
      outcome_unknown: boolean;
    }>(
      "SELECT state, outcome_unknown FROM learning_video_handoffs WHERE id = $1",
      [input.title],
    );
    this.seenBeforePost.push(rows[0] ?? null);
    return super.uploadByUrl(input);
  }

  /** Runs inside a pass, before its API re-read (a concurrent pass's work). */
  beforeGet: (() => Promise<void>) | null = null;

  override async getVideo(videoId: string): Promise<KinescopeVideo | null> {
    await this.beforeGet?.();
    return super.getVideo(videoId);
  }
}

const DRM_KEY = randomBytes(32);
const WEBHOOK = { login: "kinescope-hook", password: randomUUID() };
const DRM_AUTH = { login: "kinescope-drm", password: randomUUID() };
const GIVE_UP_HOURS = 48;
const HOUR = 3600 * 1000;

type Upload = {
  uploadId: string;
  state: string;
  errorReason: string | null;
  resendable: boolean;
  sizeBytes: number;
};
type Start = {
  uploadId: string;
  partSizeBytes: number;
  parts: { partNumber: number; url: string }[];
};
type AdminStep = {
  id: string;
  version: number;
  source: { provider: string; embedRef: string } | null;
  videoUpload: Upload | null;
  partVideoUploads: Record<string, Upload> | null;
  payload: Record<string, unknown>;
};

const basic = (c: { login: string; password: string }): string =>
  `Basic ${Buffer.from(`${c.login}:${c.password}`).toString("base64")}`;

function b64url(v: unknown): string {
  return Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString(
    "base64url",
  );
}

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "024 learning — lesson video on Kinescope (e2e)",
  () => {
    let h: Harness;
    let kinescope: ProbingKinescope;
    let storage: ObjectStorage;
    let handoffs: VideoHandoffService;
    let sweep: VideoReconcileSweep;

    beforeAll(async () => {
      kinescope = new ProbingKinescope();
      const config: KinescopeConfig = {
        apiToken: "test-token-never-sent",
        projectId: kinescope.projectId,
        liveProjectId: null,
        drmCallback: null,
        drmAuthCredentials: DRM_AUTH,
        drmJwtKey: DRM_KEY,
        drmTokenTtlSec: 3600,
        liveDrmTokenTtlSec: 43_200,
        liveStateHoldMs: 5_000,
        webhookCredentials: WEBHOOK,
        applyAccountSettings: false,
        webhookUrl: null,
        production: false,
        reconcileEveryMin: 24 * 60,
        handoffGiveUpHours: GIVE_UP_HOURS,
      };
      h = await bootHarness((b) =>
        b
          .overrideProvider(KINESCOPE_CONFIG)
          .useValue(config)
          .overrideProvider(KINESCOPE_API)
          .useValue(kinescope),
      );
      kinescope.pool = h.pool;
      storage = h.app.get<ObjectStorage>(OBJECT_STORAGE);
      handoffs = h.app.get(VideoHandoffService);
      sweep = h.app.get(VideoReconcileSweep);
    });

    afterAll(async () => {
      await h?.close();
    });

    const ok = <T>(r: Reply<T>, status = 200): T => {
      expect(r.status, JSON.stringify(r.body)).toBe(status);
      return r.body;
    };

    /** The browser's part PUT: straight into the bucket by the presigned URL. */
    const putPart = async (url: string, body: Buffer): Promise<string> => {
      if (storage instanceof FakeObjectStorage) {
        const res = await storage.putPart(url, body);
        expect(res.status).toBe(200);
        return res.etag!;
      }
      const res = await fetch(url, { method: "PUT", body });
      expect(res.status, await res.clone().text()).toBe(200);
      return res.headers.get("etag")!;
    };

    const startUpload = (
      stepId: string,
      payload: Record<string, unknown>,
    ): Promise<Reply<Start & Problem>> =>
      admin<Start & Problem>(h, "POST", `/steps/${stepId}/video-uploads`, {
        payload: {
          fileName: "lachman.mp4",
          contentType: "video/mp4",
          ...payload,
        },
      });

    /** Upload a master through the real flow (start → part PUT → complete); returns the completion. */
    const upload = async (
      stepId: string,
      opts: { partId?: string; declared?: number; bytes?: Buffer } = {},
    ): Promise<{ uploadId: string; completed: Reply<Upload & Problem> }> => {
      const bytes = opts.bytes ?? Buffer.from(`master ${randomUUID()}`);
      const start = ok(
        await startUpload(stepId, {
          sizeBytes: opts.declared ?? bytes.length,
          ...(opts.partId ? { partId: opts.partId } : {}),
        }),
        201,
      );
      expect(start.parts).toHaveLength(1);
      const parts = [];
      for (const p of start.parts)
        parts.push({
          partNumber: p.partNumber,
          etag: await putPart(p.url, bytes),
        });
      const completed = await admin<Upload & Problem>(
        h,
        "POST",
        `/video-uploads/${start.uploadId}/complete`,
        { payload: { parts } },
      );
      return { uploadId: start.uploadId, completed };
    };

    const handoffsOf = async (uploadId: string) =>
      (
        await h.pool.query<{
          id: string;
          state: string;
          kinescope_video_id: string | null;
          outcome_unknown: boolean;
          error_reason: string | null;
          duration_sec: number | null;
        }>(
          "SELECT * FROM learning_video_handoffs WHERE master_id = $1 ORDER BY created_at",
          [uploadId],
        )
      ).rows;

    const lastHandoff = async (uploadId: string) => {
      const all = await handoffsOf(uploadId);
      return all[all.length - 1]!;
    };

    const masterOf = async (uploadId: string) =>
      (
        await h.pool.query<{
          state: string;
          object_key: string;
          size_bytes: string | null;
          etag: string | null;
        }>("SELECT * FROM learning_video_masters WHERE id = $1", [uploadId])
      ).rows[0]!;

    const stepOf = async (c: { lessonId: string }, stepId: string) => {
      const lesson = await admin<{ steps: AdminStep[] }>(
        h,
        "GET",
        `/lessons/${c.lessonId}`,
      );
      return lesson.body.steps.find((s) => s.id === stepId)!;
    };

    const publishLesson = async (lessonId: string) => {
      const lesson = await admin(h, "GET", `/lessons/${lessonId}`);
      return admin<Problem>(h, "POST", `/lessons/${lessonId}/publish`, {
        ifMatch: lesson.etag!,
      });
    };

    const callsFor = (operation: string, arg: unknown) =>
      kinescope.calls.filter((c) => c.operation === operation && c.arg === arg);

    const uploadsFor = (title: string) =>
      kinescope.calls.filter(
        (c) =>
          c.operation === "video.upload" &&
          (c.arg as { title: string }).title === title,
      );

    /** Upload into a fresh draft course's video step and wait for the inline handoff pass. */
    const handedOff = async (
      next?: "accept" | "refuse" | "unknown-created" | "unknown-lost",
    ): Promise<{ c: BuiltCourse; uploadId: string; handoffId: string }> => {
      const c = await buildCourse(h, { publish: false });
      if (next) kinescope.nextUploads.push(next);
      const { uploadId, completed } = await upload(c.videoId);
      ok(completed, 202);
      await handoffs.drain();
      return { c, uploadId, handoffId: (await lastHandoff(uploadId)).id };
    };

    type Series = AdminStep & {
      payload: {
        intro: { partId: string };
        choice: unknown;
        options: { partId: string; expertId: string; approach: string }[];
      };
    };

    /** A draft series step with `n` options of published experts, every part sourced from YouTube. */
    const sourcedSeries = async (
      c: BuiltCourse,
      n: number,
    ): Promise<Series> => {
      const experts: string[] = [];
      for (let i = 0; i < n; i += 1) {
        const id = randomUUID();
        await h.pool.query(
          `INSERT INTO experts (id, slug, family_name, given_name, status, photo_file_id, first_published_at)
           VALUES ($1, $2, 'Видео', $3, 'published'::taxonomy_status, $4, now())`,
          [
            id,
            `video-exp-${id.slice(0, 8)}`,
            `Эксперт ${i}`,
            await mediaFile(h.pool, "expert_photo", `experts/${id}.webp`),
          ],
        );
        experts.push(id);
      }
      let series = ok(
        await admin<Series>(h, "POST", "/steps", {
          payload: {
            lessonId: c.lessonId,
            type: "interactive-series",
            title: "Тактики",
            durationMin: 3,
            payload: {
              choice: { heading: "Кто прав?", prompt: "Выберите мнение" },
              options: experts.map((expertId, i) => ({
                expertId,
                approach: `Подход ${i + 1}`,
              })),
            },
          },
        }),
        201,
      );
      for (const partId of [
        series.payload.intro.partId,
        ...series.payload.options.map((o) => o.partId),
      ])
        series = ok(
          await admin<Series>(
            h,
            "PUT",
            `/steps/${series.id}/parts/${partId}/source`,
            {
              payload: {
                provider: "youtube",
                embedRef: "dQw4w9WgXcQ",
                durationSec: 40,
              },
              ifMatch: `W/"${series.version}"`,
            },
          ),
        );
      return series;
    };

    const webhook = (authorization: string | null, body: unknown) =>
      h.app.inject({
        method: "POST",
        url: "/v1/integrations/kinescope/webhook",
        headers: {
          "content-type": "application/json",
          ...(authorization ? { authorization } : {}),
        },
        payload: JSON.stringify(body),
      });

    const drmAuth = (
      authorization: string | null,
      body: unknown,
      userAgent = "Kinescope/1.0",
    ) =>
      h.app.inject({
        method: "POST",
        url: "/v1/integrations/kinescope/drm-auth",
        headers: {
          "content-type": "application/json",
          "user-agent": userAgent,
          ...(authorization ? { authorization } : {}),
        },
        payload: JSON.stringify(body),
      });

    // ── V-22: the upload contract (EARS-44, EARS-45) ─────────────────────

    it("EARS-45: an upload of a non-video type or over the size limit is refused before any URL and records nothing", async () => {
      const c = await buildCourse(h, { publish: false });
      const notVideo = await startUpload(c.videoId, {
        contentType: "application/pdf",
        sizeBytes: 10,
      });
      expect(notVideo.status).toBe(400);
      expect(notVideo.body.errors?.map((e) => e.path)).toContain("contentType");
      const oversize = await startUpload(c.videoId, {
        sizeBytes: 8 * 1024 * 1024 * 1024 + 1,
      });
      expect(oversize.status).toBe(400);
      expect(oversize.body.errors?.map((e) => e.path)).toContain("sizeBytes");
      expect(oversize.body).not.toHaveProperty("parts");
      const { rows } = await h.pool.query(
        "SELECT 1 FROM learning_video_masters WHERE step_id = $1",
        [c.videoId],
      );
      expect(rows).toHaveLength(0);
    });

    it("EARS-45/47: the master lands in the private bucket with its size and ETag, and the handoff is committed `sending` before the POST", async () => {
      const c = await buildCourse(h, { publish: false });
      const bytes = Buffer.from(`lachman master ${randomUUID()}`);
      const before = kinescope.seenBeforePost.length;
      const { uploadId, completed } = await upload(c.videoId, { bytes });
      expect(ok(completed, 202)).toMatchObject({
        uploadId,
        state: "sending",
        fileName: "lachman.mp4",
        sizeBytes: bytes.length,
        errorReason: null,
        resendable: false,
      });
      const master = await masterOf(uploadId);
      expect(master.state).toBe("stored");
      expect(master.object_key).toBe(`video-masters/${uploadId}`);
      expect(Number(master.size_bytes)).toBe(bytes.length);
      expect(master.etag).toBeTruthy();
      expect((await storage.head(master.object_key))?.sizeBytes).toBe(
        bytes.length,
      );
      // 010 EARS-8: the staff upload of a master is in the audit trail.
      const audited = await h.pool.query<{ event_type: string }>(
        `SELECT event_type FROM audit_ledger
          WHERE metadata->>'table' = 'learning_video_masters' AND metadata::text LIKE $1`,
        [`%${uploadId}%`],
      );
      expect(audited.rows.map((r) => r.event_type)).toEqual(
        expect.arrayContaining([
          "data.learning_video_masters.insert",
          "data.learning_video_masters.update",
        ]),
      );
      await handoffs.drain();
      const h1 = await lastHandoff(uploadId);
      // The POST saw its own row, committed, with the unknown outcome set first.
      expect(kinescope.seenBeforePost.slice(before)).toEqual([
        { state: "sending", outcome_unknown: true },
      ]);
      const post = uploadsFor(h1.id)[0]!.arg as { sourceUrl: string };
      expect(post.sourceUrl).toContain(`video-masters/${uploadId}`);
      expect(h1).toMatchObject({
        state: "processing",
        outcome_unknown: false,
      });
      expect(kinescope.videos.get(h1.kinescope_video_id!)?.title).toBe(h1.id);
      expect((await stepOf(c, c.videoId)).videoUpload).toMatchObject({
        uploadId,
        state: "processing",
      });
    });

    it("EARS-45: a stored size that differs from the declared one is refused and handed nowhere", async () => {
      const c = await buildCourse(h, { publish: false });
      const bytes = Buffer.from(`short ${randomUUID()}`);
      const { uploadId, completed } = await upload(c.videoId, {
        bytes,
        declared: bytes.length + 7,
      });
      expect(completed.status).toBe(400);
      expect(completed.body.errors?.map((e) => e.path)).toContain("parts");
      await handoffs.drain();
      expect((await masterOf(uploadId)).state).toBe("abandoned");
      expect(await handoffsOf(uploadId)).toHaveLength(0);
      expect((await stepOf(c, c.videoId)).videoUpload).toMatchObject({
        state: "error",
        errorReason: "abandoned",
        resendable: false,
      });
    });

    it("EARS-44: a typed `kinescope` source is refused on the step and the part source; a typed rutube source is accepted", async () => {
      const c = await buildCourse(h, { publish: false });
      const step = await stepOf(c, c.videoId);
      const typed = await admin<Problem>(
        h,
        "PUT",
        `/steps/${c.videoId}/source`,
        {
          payload: { provider: "kinescope", embedRef: randomUUID() },
          ifMatch: `W/"${step.version}"`,
        },
      );
      expect(typed.status).toBe(400);
      expect(typed.body.errors?.map((e) => e.path)).toContain("provider");
      expect((await stepOf(c, c.videoId)).source?.provider).toBe("youtube");
      const part = await admin<Problem>(
        h,
        "PUT",
        `/steps/${c.videoId}/parts/${randomUUID()}/source`,
        {
          payload: {
            provider: "kinescope",
            embedRef: randomUUID(),
            durationSec: 60,
          },
          ifMatch: `W/"${step.version}"`,
        },
      );
      expect(part.status).toBe(400);
      expect(part.body.errors?.map((e) => e.path)).toContain("provider");
      ok(
        await admin(h, "PUT", `/steps/${c.videoId}/source`, {
          payload: {
            provider: "rutube",
            embedRef: "c6cc4d620b1d4338901770a44b3e82f4",
          },
          ifMatch: `W/"${step.version}"`,
        }),
      );
    });

    it("EARS-45: every part URL stays valid for the whole upload window (the abandon setting, at most SigV4's 7 days), not one hour from the start", async () => {
      const c = await buildCourse(h, { publish: false });
      const spy = vi.spyOn(storage, "presignUploadPart");
      try {
        ok(await startUpload(c.videoId, { sizeBytes: 64 }), 201);
        expect(spy).toHaveBeenCalled();
        const window = Math.min(
          loadEnv().VIDEO_UPLOAD_ABANDON_HOURS * 3600,
          7 * 24 * 3600,
        );
        for (const call of spy.mock.calls) expect(call[3]).toBe(window);
      } finally {
        spy.mockRestore();
      }
    });

    // ── V-22: the publish refusal and the resend (EARS-4, EARS-46) ─────────

    it("EARS-4: publish is refused while the upload is uploading or processing and accepted once Kinescope reports done through the webhook (EARS-46, EARS-48)", async () => {
      const c = await buildCourse(h, { publish: false });
      const start = ok(await startUpload(c.videoId, { sizeBytes: 32 }), 201);
      expect((await stepOf(c, c.videoId)).videoUpload?.state).toBe("uploading");
      const uploading = await publishLesson(c.lessonId);
      expect(uploading.status).toBe(409);
      expect(uploading.body.errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      expect(uploading.body.errors?.map((e) => e.path)).toContain(
        "steps.0.videoUpload",
      );
      // A later upload of the same step supersedes the unfinished one.
      expect(start.uploadId).toBeTruthy();
      const { uploadId } = await upload(c.videoId);
      await handoffs.drain();
      const handoff = await lastHandoff(uploadId);
      expect(handoff.state).toBe("processing");
      const processing = await publishLesson(c.lessonId);
      expect(processing.status).toBe(409);
      expect(processing.body.errors?.map((e) => e.path)).toContain(
        "steps.0.videoUpload",
      );
      const videoId = handoff.kinescope_video_id!;
      kinescope.setStatus(videoId, "done");
      const hook = await webhook(basic(WEBHOOK), {
        event: "video.processed",
        data: { id: videoId, status: "done" },
      });
      expect(hook.statusCode).toBe(200);
      expect(callsFor("video.get", videoId).length).toBeGreaterThan(0);
      const step = await stepOf(c, c.videoId);
      expect(step.source).toMatchObject({
        provider: "kinescope",
        embedRef: videoId,
      });
      expect(step.videoUpload?.state).toBe("done");
      expect((await lastHandoff(uploadId)).duration_sec).toBe(125);
      ok(await publishLesson(c.lessonId));
    });

    it("EARS-46/47: a refused handoff is `error` with its master kept; «Отправить заново» resends the same master only from `error`", async () => {
      const { c, uploadId, handoffId } = await handedOff("refuse");
      expect(await lastHandoff(uploadId)).toMatchObject({
        id: handoffId,
        state: "error",
        error_reason: "refused",
      });
      const master = await masterOf(uploadId);
      expect(master.state).toBe("stored");
      expect(await storage.head(master.object_key)).not.toBeNull();
      expect((await stepOf(c, c.videoId)).videoUpload).toMatchObject({
        state: "error",
        errorReason: "refused",
        resendable: true,
      });
      const refused = await publishLesson(c.lessonId);
      expect(refused.status).toBe(409);
      expect(refused.body.errors?.map((e) => e.path)).toContain(
        "steps.0.videoUpload",
      );
      const resent = await admin<Upload>(
        h,
        "POST",
        `/video-uploads/${uploadId}/resend`,
      );
      expect(ok(resent, 202)).toMatchObject({ uploadId, state: "sending" });
      await handoffs.drain();
      const all = await handoffsOf(uploadId);
      expect(all).toHaveLength(2);
      expect(all[1]!.state).toBe("processing");
      expect(uploadsFor(all[1]!.id)).toHaveLength(1);
      const again = await admin<Problem>(
        h,
        "POST",
        `/video-uploads/${uploadId}/resend`,
      );
      expect(again.status).toBe(409);
      expect(again.body.errorCode).toBe("INVALID_TRANSITION");
      expect(await handoffsOf(uploadId)).toHaveLength(2);
    });

    // ── V-21: the handoff machine and its recovery (EARS-47, EARS-49) ─────

    it("EARS-47: an unknown outcome is searched first and the video Kinescope already made is adopted with no second POST", async () => {
      const { uploadId, handoffId } = await handedOff("unknown-created");
      expect(await lastHandoff(uploadId)).toMatchObject({
        state: "sending",
        kinescope_video_id: null,
        outcome_unknown: true,
      });
      await handoffs.process(handoffId);
      const after = await lastHandoff(uploadId);
      expect(after.state).toBe("processing");
      expect(after.outcome_unknown).toBe(false);
      expect(kinescope.videos.get(after.kinescope_video_id!)?.title).toBe(
        handoffId,
      );
      expect(callsFor("video.list", handoffId).length).toBeGreaterThan(0);
      expect(uploadsFor(handoffId)).toHaveLength(1);
    });

    it("EARS-47/49: an unknown outcome with no video found is sent again under the same id, and the recorded video wins over an earlier-created duplicate", async () => {
      const { uploadId, handoffId } = await handedOff("unknown-lost");
      expect((await lastHandoff(uploadId)).outcome_unknown).toBe(true);
      await handoffs.process(handoffId);
      expect(uploadsFor(handoffId)).toHaveLength(2);
      const recorded = (await lastHandoff(uploadId)).kinescope_video_id!;
      expect((await lastHandoff(uploadId)).state).toBe("processing");
      // The first POST's video shows up late, created before the recorded one.
      const late = kinescope.addVideo(handoffId, "processing");
      kinescope.videos.set(late.id, {
        ...late,
        created_at: new Date(
          Date.parse(kinescope.videos.get(recorded)!.created_at) - 60_000,
        ).toISOString(),
      });
      await handoffs.process(handoffId);
      expect((await lastHandoff(uploadId)).kinescope_video_id).toBe(recorded);
      expect(callsFor("video.delete", late.id)).toHaveLength(1);
      expect(kinescope.videos.has(late.id)).toBe(false);
      expect(kinescope.videos.has(recorded)).toBe(true);
    });

    it("EARS-47: of several videos found for an unknown outcome the earliest-created is adopted, the rest deleted, and no new POST is sent", async () => {
      const { uploadId, handoffId } = await handedOff("unknown-lost");
      const first = kinescope.addVideo(handoffId, "processing");
      const second = kinescope.addVideo(handoffId, "processing");
      await handoffs.process(handoffId);
      expect(await lastHandoff(uploadId)).toMatchObject({
        state: "processing",
        kinescope_video_id: first.id,
      });
      expect(callsFor("video.delete", second.id)).toHaveLength(1);
      expect(uploadsFor(handoffId)).toHaveLength(1);
    });

    it("EARS-46/47: an earlier upload reaching done leaves the latest upload's source alone; the latest one sets it", async () => {
      const c = await buildCourse(h, { publish: false });
      const a = await upload(c.videoId);
      const b = await upload(c.videoId);
      await handoffs.drain();
      const ha = await lastHandoff(a.uploadId);
      const hb = await lastHandoff(b.uploadId);
      kinescope.setStatus(ha.kinescope_video_id!, "done");
      await handoffs.process(ha.id);
      expect((await lastHandoff(a.uploadId)).state).toBe("done");
      let step = await stepOf(c, c.videoId);
      expect(step.source?.provider).toBe("youtube");
      expect(step.videoUpload).toMatchObject({
        uploadId: b.uploadId,
        state: "processing",
      });
      kinescope.setStatus(hb.kinescope_video_id!, "done");
      await handoffs.process(hb.id);
      step = await stepOf(c, c.videoId);
      expect(step.source).toMatchObject({
        provider: "kinescope",
        embedRef: hb.kinescope_video_id,
      });
    });

    it("EARS-49: a pass that outlived its lease leaves a newer pass's lease in place", async () => {
      const { handoffId } = await handedOff();
      const newer = new Date(Date.now() + HOUR);
      kinescope.beforeGet = async () => {
        // Another pass claimed the handoff while this one was still working.
        await h.pool.query(
          "UPDATE learning_video_handoffs SET lease_until = $2 WHERE id = $1",
          [handoffId, newer],
        );
      };
      try {
        await handoffs.process(handoffId);
      } finally {
        kinescope.beforeGet = null;
      }
      const { rows } = await h.pool.query<{ lease_until: Date | null }>(
        "SELECT lease_until FROM learning_video_handoffs WHERE id = $1",
        [handoffId],
      );
      expect(rows[0]!.lease_until?.getTime()).toBe(newer.getTime());
    });

    it("EARS-49: in a pass that has run for long, a handoff still gets a whole lease", async () => {
      const { handoffId } = await handedOff();
      let leaseUntil = 0;
      kinescope.beforeGet = async () => {
        const { rows } = await h.pool.query<{ lease_until: Date }>(
          "SELECT lease_until FROM learning_video_handoffs WHERE id = $1",
          [handoffId],
        );
        leaseUntil = rows[0]!.lease_until.getTime();
      };
      try {
        await handoffs.process(handoffId, new Date(Date.now() - 3 * 60_000));
      } finally {
        kinescope.beforeGet = null;
      }
      expect(leaseUntil).toBeGreaterThan(Date.now() + 60_000);
    });

    // ── V-23: the webhook and the reconciliation (EARS-48, EARS-49) ───────

    it("EARS-48: missing or wrong Basic credentials are 401 with no Kinescope call; a forged `done` body changes nothing; an unknown video is 200", async () => {
      const { c, uploadId, handoffId } = await handedOff();
      const videoId = (await lastHandoff(uploadId)).kinescope_video_id!;
      const calls = kinescope.calls.length;
      const forged = {
        event: "video.processed",
        data: { id: videoId, status: "done" },
      };
      const wrong = await webhook(
        basic({ login: WEBHOOK.login, password: "not-it" }),
        forged,
      );
      expect(wrong.statusCode).toBe(401);
      const none = await webhook(null, forged);
      expect(none.statusCode).toBe(401);
      expect(kinescope.calls.length).toBe(calls);
      const unparsable = await h.app.inject({
        method: "POST",
        url: "/v1/integrations/kinescope/webhook",
        headers: { "content-type": "application/json" },
        payload: "{not json",
      });
      expect(unparsable.statusCode).toBe(401);
      // Right credentials, a body claiming done; the API says processing.
      const hinted = await webhook(basic(WEBHOOK), forged);
      expect(hinted.statusCode).toBe(200);
      expect(callsFor("video.get", videoId).length).toBeGreaterThan(0);
      expect((await lastHandoff(uploadId)).id).toBe(handoffId);
      expect((await lastHandoff(uploadId)).state).toBe("processing");
      expect((await stepOf(c, c.videoId)).source?.provider).toBe("youtube");
      const foreign = randomUUID();
      const unknown = await webhook(basic(WEBHOOK), {
        event: "video.processed",
        data: { id: foreign, status: "done" },
      });
      expect(unknown.statusCode).toBe(200);
      expect(callsFor("video.get", foreign)).toHaveLength(0);
    });

    it("EARS-49: the reconciliation finishes a processing handoff whose webhook was lost, and gives up after the setting", async () => {
      const lost = await handedOff();
      const lostVideo = (await lastHandoff(lost.uploadId)).kinescope_video_id!;
      kinescope.setStatus(lostVideo, "done");
      const stuck = await handedOff();
      const pass = await sweep.runOnce();
      expect(pass.handoffs).toBeGreaterThanOrEqual(2);
      expect(await lastHandoff(lost.uploadId)).toMatchObject({
        state: "done",
      });
      expect((await stepOf(lost.c, lost.c.videoId)).source).toMatchObject({
        provider: "kinescope",
        embedRef: lostVideo,
      });
      expect((await lastHandoff(stuck.uploadId)).state).toBe("processing");
      await handoffs.process(
        stuck.handoffId,
        new Date(Date.now() + (GIVE_UP_HOURS + 1) * HOUR),
      );
      expect(await lastHandoff(stuck.uploadId)).toMatchObject({
        state: "error",
        error_reason: "gave-up",
      });
      expect((await masterOf(stuck.uploadId)).state).toBe("stored");
    });

    it("EARS-49: a duplicate that appears within 24 h of done is deleted with the source unchanged; after 24 h the handoff is searched no more", async () => {
      const { c, uploadId, handoffId } = await handedOff();
      const recorded = (await lastHandoff(uploadId)).kinescope_video_id!;
      kinescope.setStatus(recorded, "done");
      await handoffs.process(handoffId);
      expect((await lastHandoff(uploadId)).state).toBe("done");
      const dup = kinescope.addVideo(handoffId, "processing");
      await handoffs.process(handoffId, new Date(Date.now() + 2 * HOUR));
      expect(callsFor("video.delete", dup.id)).toHaveLength(1);
      expect((await lastHandoff(uploadId)).kinescope_video_id).toBe(recorded);
      expect((await stepOf(c, c.videoId)).source?.embedRef).toBe(recorded);
      const later = new Date(Date.now() + 25 * HOUR);
      expect(await handoffs.dueHandoffs(later)).not.toContain(handoffId);
      const searches = callsFor("video.list", handoffId).length;
      kinescope.addVideo(handoffId, "processing");
      await handoffs.process(handoffId, later);
      expect(callsFor("video.list", handoffId)).toHaveLength(searches);
    });

    // ── V-22: a series part's upload (EARS-36, EARS-47) ───────────────────

    it("EARS-36/47: a series part's upload blocks publish until done, then sets the part's source and media length", async () => {
      const c = await buildCourse(h, { publish: false });
      const experts: string[] = [];
      for (let i = 0; i < 2; i += 1) {
        const id = randomUUID();
        await h.pool.query(
          `INSERT INTO experts (id, slug, family_name, given_name, status, photo_file_id, first_published_at)
           VALUES ($1, $2, 'Видео', $3, 'published'::taxonomy_status, $4, now())`,
          [
            id,
            `video-exp-${id.slice(0, 8)}`,
            `Эксперт ${i}`,
            await mediaFile(h.pool, "expert_photo", `experts/${id}.webp`),
          ],
        );
        experts.push(id);
      }
      let series = ok(
        await admin<
          AdminStep & {
            payload: {
              intro: { partId: string };
              options: { partId: string }[];
            };
          }
        >(h, "POST", "/steps", {
          payload: {
            lessonId: c.lessonId,
            type: "interactive-series",
            title: "Две тактики",
            durationMin: 3,
            payload: {
              choice: { heading: "Кто прав?", prompt: "Выберите мнение" },
              options: experts.map((expertId, i) => ({
                expertId,
                approach: `Подход ${i + 1}`,
              })),
            },
          },
        }),
        201,
      );
      for (const partId of series.payload.options.map((o) => o.partId))
        series = ok(
          await admin<typeof series>(
            h,
            "PUT",
            `/steps/${series.id}/parts/${partId}/source`,
            {
              payload: {
                provider: "youtube",
                embedRef: "dQw4w9WgXcQ",
                durationSec: 40,
              },
              ifMatch: `W/"${series.version}"`,
            },
          ),
        );
      const introId = series.payload.intro.partId;
      const { uploadId } = await upload(series.id, { partId: introId });
      await handoffs.drain();
      const handoff = await lastHandoff(uploadId);
      expect(handoff.state).toBe("processing");
      const stepNow = await stepOf(c, series.id);
      expect(stepNow.partVideoUploads?.[introId]?.state).toBe("processing");
      const order = await admin<{ steps: { id: string }[] }>(
        h,
        "GET",
        `/lessons/${c.lessonId}`,
      );
      const at = order.body.steps.findIndex((s) => s.id === series.id);
      const refused = await publishLesson(c.lessonId);
      expect(refused.status).toBe(409);
      expect(refused.body.errors?.map((e) => e.path)).toContain(
        `steps.${at}.partVideoUploads.${introId}`,
      );
      kinescope.setStatus(handoff.kinescope_video_id!, "done");
      await handoffs.process(handoff.id);
      const done = await stepOf(c, series.id);
      expect((done.payload as { intro: unknown }).intro).toMatchObject({
        partId: introId,
        provider: "kinescope",
        embedRef: handoff.kinescope_video_id,
        durationSec: 125,
      });
      ok(await publishLesson(c.lessonId));
    });

    it("EARS-36/46: an upload left on a removed series option neither blocks publish nor shows on the step", async () => {
      const c = await buildCourse(h, { publish: false });
      let series = await sourcedSeries(c, 3);
      const gone = series.payload.options[2]!.partId;
      // Started and never completed: the upload stays `uploading`.
      ok(await startUpload(series.id, { sizeBytes: 64, partId: gone }), 201);
      expect((await stepOf(c, series.id)).partVideoUploads?.[gone]?.state).toBe(
        "uploading",
      );
      series = ok(
        await admin<Series>(h, "PATCH", `/steps/${series.id}`, {
          payload: {
            payload: {
              intro: { partId: series.payload.intro.partId },
              choice: series.payload.choice,
              options: series.payload.options.slice(0, 2).map((o) => ({
                partId: o.partId,
                expertId: o.expertId,
                approach: o.approach,
              })),
            },
          },
          ifMatch: `W/"${series.version}"`,
        }),
      );
      expect(series.payload.options).toHaveLength(2);
      expect((await stepOf(c, series.id)).partVideoUploads).toEqual({});
      ok(await publishLesson(c.lessonId));
    });

    it("EARS-37/47: a series part's video Kinescope reports done with no duration stays processing and sets no source until a duration arrives", async () => {
      const c = await buildCourse(h, { publish: false });
      const series = await sourcedSeries(c, 2);
      const introId = series.payload.intro.partId;
      const { uploadId } = await upload(series.id, { partId: introId });
      await handoffs.drain();
      const handoff = await lastHandoff(uploadId);
      const videoId = handoff.kinescope_video_id!;
      kinescope.videos.set(videoId, {
        ...kinescope.videos.get(videoId)!,
        status: "done",
        duration: null,
      });
      await handoffs.process(handoff.id);
      expect((await lastHandoff(uploadId)).state).toBe("processing");
      expect(
        ((await stepOf(c, series.id)).payload as { intro: unknown }).intro,
      ).toMatchObject({ provider: "youtube", durationSec: 40 });
      kinescope.videos.set(videoId, {
        ...kinescope.videos.get(videoId)!,
        duration: 77.6,
      });
      await handoffs.process(handoff.id);
      expect((await lastHandoff(uploadId)).state).toBe("done");
      expect(
        ((await stepOf(c, series.id)).payload as { intro: unknown }).intro,
      ).toMatchObject({
        provider: "kinescope",
        embedRef: videoId,
        durationSec: 78,
      });
    });

    // ── V-24: the DRM token and the viewer check (EARS-50, EARS-51) ───────

    describe("the DRM token and drm-auth", () => {
      let course: BuiltCourse;
      let first: string;
      let second: string;

      beforeAll(async () => {
        course = await buildCourse(h, { publish: false, lessons: 2 });
        const done = async (stepId: string): Promise<string> => {
          const { uploadId } = await upload(stepId);
          await handoffs.drain();
          const ho = await lastHandoff(uploadId);
          kinescope.setStatus(ho.kinescope_video_id!, "done");
          await handoffs.process(ho.id);
          expect((await lastHandoff(uploadId)).state).toBe("done");
          return ho.kinescope_video_id!;
        };
        first = await done(course.lessons[0]!.videoId);
        second = await done(course.lessons[1]!.videoId);
        await publish(h, course);
      });

      it("EARS-50: the step read carries a token bound to the Kinescope video with no personal claim", async () => {
        const d = await doctor(h);
        const read = await call<{
          body: {
            provider: string;
            embedRef: string;
            drmAuthToken: string | null;
          };
        }>(
          h,
          "GET",
          `/me/learning/steps/${course.lessons[0]!.videoId}`,
          d.headers,
        );
        expect(read.status, JSON.stringify(read.body)).toBe(200);
        expect(read.body.body).toMatchObject({
          provider: "kinescope",
          embedRef: first,
        });
        const token = read.body.body.drmAuthToken!;
        const [header, claims] = token
          .split(".")
          .slice(0, 2)
          .map(
            (p) =>
              JSON.parse(Buffer.from(p, "base64url").toString()) as Record<
                string,
                unknown
              >,
          );
        expect(header).toEqual({ alg: "HS256", typ: "JWT" });
        expect(Object.keys(claims!).sort()).toEqual([
          "exp",
          "iat",
          "pid",
          "vid",
        ]);
        expect(claims).toMatchObject({ vid: first });
        expect(JSON.stringify(claims)).not.toContain(d.personId);
        expect(
          (await drmAuth(basic(DRM_AUTH), { id: first, token, type: "vod" }))
            .statusCode,
        ).toBe(200);
      });

      it("EARS-50: a guest, a locked step and the path read carry no token", async () => {
        const guest = await call(
          h,
          "GET",
          `/me/learning/steps/${course.lessons[0]!.videoId}`,
        );
        expect(guest.status).toBe(401);
        expect(JSON.stringify(guest.body)).not.toContain("drmAuthToken");
        const d = await doctor(h);
        const locked = await call<Problem>(
          h,
          "GET",
          `/me/learning/steps/${course.lessons[1]!.videoId}`,
          d.headers,
        );
        expect(locked.status).toBe(403);
        expect(locked.body.errorCode).toBe("LEARNING_STEP_LOCKED");
        expect(JSON.stringify(locked.body)).not.toContain("drmAuthToken");
        const path = await call(
          h,
          "GET",
          `/learning/courses/${course.courseSlug}/path`,
          d.headers,
        );
        expect(path.status).toBe(200);
        expect(JSON.stringify(path.body)).not.toMatch(/"drmAuthToken":"/);
        expect(JSON.stringify(path.body)).not.toContain(second);
      });

      it("EARS-51: drm-auth answers 403 for wrong credentials, another video's token, an expired, foreign-signed, `alg: none` or missing token, and stores neither IP nor user agent", async () => {
        const since = (await h.pool.query<{ now: Date }>("SELECT now()"))
          .rows[0]!.now;
        const ua = `Kinescope-probe-${randomUUID()}`;
        const token = signDrmToken(DRM_KEY, first, 3600);
        const ask = async (auth: string | null, body: unknown) =>
          (await drmAuth(auth, { type: "vod", ...(body as object) }, ua))
            .statusCode;
        expect(
          await ask(basic(DRM_AUTH), {
            id: first,
            token,
            ip: "203.0.113.9",
            type: "vod",
            user_agent: ua,
          }),
        ).toBe(200);
        expect(
          await ask(basic({ ...DRM_AUTH, password: "nope" }), {
            id: first,
            token,
          }),
        ).toBe(403);
        expect(await ask(null, { id: first, token })).toBe(403);
        expect(await ask(basic(DRM_AUTH), { id: second, token })).toBe(403);
        const expired = signDrmToken(DRM_KEY, first, 60, Date.now() - 2 * HOUR);
        expect(await ask(basic(DRM_AUTH), { id: first, token: expired })).toBe(
          403,
        );
        const foreign = signDrmToken(randomBytes(32), first, 3600);
        expect(await ask(basic(DRM_AUTH), { id: first, token: foreign })).toBe(
          403,
        );
        const now = Math.floor(Date.now() / 1000);
        const none = `${b64url({ alg: "none", typ: "JWT" })}.${b64url({ vid: first, pid: randomUUID(), iat: now, exp: now + 600 })}.`;
        expect(await ask(basic(DRM_AUTH), { id: first, token: none })).toBe(
          403,
        );
        const body = `${b64url({ alg: "HS512", typ: "JWT" })}.${b64url({ vid: first, pid: randomUUID(), iat: now, exp: now + 600 })}`;
        const hs512 = `${body}.${createHmac("sha512", DRM_KEY).update(body).digest("base64url")}`;
        expect(await ask(basic(DRM_AUTH), { id: first, token: hs512 })).toBe(
          403,
        );
        expect(await ask(basic(DRM_AUTH), { id: first })).toBe(403);
        const unparsable = await h.app.inject({
          method: "POST",
          url: "/v1/integrations/kinescope/drm-auth",
          headers: {
            "content-type": "application/json",
            authorization: basic(DRM_AUTH),
          },
          payload: "{oops",
        });
        expect(unparsable.statusCode).toBe(403);
        const { rows } = await h.pool.query(
          `SELECT 1 FROM audit_ledger WHERE created_at >= $1
             AND (metadata::text LIKE $2 OR metadata::text LIKE '%203.0.113.9%')`,
          [since, `%${ua}%`],
        );
        expect(rows).toHaveLength(0);
      });
    });
  },
);
