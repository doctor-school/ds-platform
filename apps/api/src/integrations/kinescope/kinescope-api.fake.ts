import { randomUUID } from "node:crypto";
import type {
  KinescopeApi,
  KinescopeUploadOutcome,
  KinescopeVideo,
  KinescopeVideoStatus,
  KinescopeWebhook,
  KinescopeWebhookInput,
} from "./kinescope.types.js";

/**
 * An in-memory Kinescope for tests (unit and API e2e): one project's videos,
 * a scripted next upload outcome, and a call log a test asserts on. Never
 * bound outside tests — with no token the integration is off instead.
 */
export class FakeKinescopeApi implements KinescopeApi {
  readonly videos = new Map<string, KinescopeVideo>();
  readonly calls: { operation: string; arg?: unknown }[] = [];
  readonly webhooks: (KinescopeWebhook & KinescopeWebhookInput)[] = [];
  readonly drmAuth: { url: string; username: string; password: string }[] = [];
  /** Scripted outcomes of the next uploads, consumed in order; empty = accept. */
  readonly nextUploads: (
    "accept" | "refuse" | "unknown-created" | "unknown-lost"
  )[] = [];
  /** When set, every read call rejects (a Kinescope outage). */
  failing = false;
  private clock = Date.parse("2026-12-01T00:00:00Z");

  constructor(readonly projectId: string = randomUUID()) {}

  uploadByUrl(input: {
    sourceUrl: string;
    title: string;
  }): Promise<KinescopeUploadOutcome> {
    this.calls.push({ operation: "video.upload", arg: input });
    const next = this.nextUploads.shift() ?? "accept";
    if (next === "refuse") {
      return Promise.resolve({
        kind: "refused",
        httpStatus: 400,
        detail: "HTTP 400: bad source",
      });
    }
    if (next === "unknown-lost") {
      return Promise.resolve({ kind: "unknown", reason: "timeout" });
    }
    const video = this.addVideo(input.title, "processing");
    if (next === "unknown-created") {
      return Promise.resolve({ kind: "unknown", reason: "timeout" });
    }
    return Promise.resolve({ kind: "accepted", videoId: video.id });
  }

  getVideo(videoId: string): Promise<KinescopeVideo | null> {
    this.calls.push({ operation: "video.get", arg: videoId });
    if (this.failing) return Promise.reject(new Error("kinescope down"));
    return Promise.resolve(this.videos.get(videoId) ?? null);
  }

  listVideosByTitle(title: string): Promise<KinescopeVideo[]> {
    this.calls.push({ operation: "video.list", arg: title });
    if (this.failing) return Promise.reject(new Error("kinescope down"));
    return Promise.resolve(
      [...this.videos.values()]
        .filter((v) => v.title === title && v.project_id === this.projectId)
        .sort((a, b) => a.created_at.localeCompare(b.created_at)),
    );
  }

  deleteVideo(videoId: string): Promise<void> {
    this.calls.push({ operation: "video.delete", arg: videoId });
    const video = this.videos.get(videoId);
    if (video && video.project_id === this.projectId)
      this.videos.delete(videoId);
    return Promise.resolve();
  }

  putProjectDrmAuth(input: {
    url: string;
    username: string;
    password: string;
  }): Promise<void> {
    this.calls.push({ operation: "drm.project-auth.put", arg: this.projectId });
    this.drmAuth.push(input);
    return Promise.resolve();
  }

  listWebhooks(): Promise<KinescopeWebhook[]> {
    this.calls.push({ operation: "webhook.list" });
    return Promise.resolve(this.webhooks.map((w) => ({ ...w })));
  }

  createWebhook(input: KinescopeWebhookInput): Promise<void> {
    this.calls.push({ operation: "webhook.create" });
    this.webhooks.push({ id: randomUUID(), ...input });
    return Promise.resolve();
  }

  updateWebhook(id: string, input: KinescopeWebhookInput): Promise<void> {
    this.calls.push({ operation: "webhook.update", arg: id });
    const i = this.webhooks.findIndex((w) => w.id === id);
    if (i >= 0) this.webhooks[i] = { id, ...input };
    return Promise.resolve();
  }

  /** Put a video into the project (or another one), created one second after the previous. */
  addVideo(
    title: string,
    status: KinescopeVideoStatus,
    options: { projectId?: string; duration?: number } = {},
  ): KinescopeVideo {
    this.clock += 1000;
    const video: KinescopeVideo = {
      id: randomUUID(),
      title,
      status,
      duration: options.duration ?? 125.4,
      created_at: new Date(this.clock).toISOString(),
      project_id: options.projectId ?? this.projectId,
    };
    this.videos.set(video.id, video);
    return video;
  }

  setStatus(videoId: string, status: KinescopeVideoStatus): void {
    const video = this.videos.get(videoId);
    if (video) this.videos.set(videoId, { ...video, status });
  }

  /** The operations called, in order. */
  operations(): string[] {
    return this.calls.map((c) => c.operation);
  }
}
