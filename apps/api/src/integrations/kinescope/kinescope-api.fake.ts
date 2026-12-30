import { randomUUID } from "node:crypto";
import { liveEventName } from "./kinescope-api.client.js";
import { KinescopeApiError } from "./kinescope.types.js";
import type {
  KinescopeApi,
  KinescopeLiveCreateInput,
  KinescopeLiveCreateOutcome,
  KinescopeLiveEvent,
  KinescopeLiveIngest,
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
  readonly liveEvents = new Map<
    string,
    KinescopeLiveEvent & {
      protected: boolean;
      onAir: boolean;
      ingest: KinescopeLiveIngest;
    }
  >();
  readonly liveDrmAuth: { url: string; username: string; password: string }[] =
    [];
  /** Scripted outcomes of the next live creates, consumed in order; empty = accept. */
  readonly nextLiveCreates: (
    | "accept"
    | "refuse"
    | "unknown-created"
    | "unknown-lost"
    /** Accepted, and {@link releaseLateDuplicates} makes a second one appear. */
    | "late-duplicate"
  )[] = [];
  /** The live list never comes to rest, so a lookup fails instead of answering. */
  listKeepsChanging = false;
  /** Which project's DRM callback Kinescope does not confirm. */
  failingDrmAuth: "video" | "live" | null = null;
  private readonly lateDuplicates: KinescopeLiveCreateInput[] = [];
  private clock = Date.parse("2026-12-01T00:00:00Z");

  constructor(
    readonly projectId: string = randomUUID(),
    readonly liveProjectId: string | null = null,
  ) {}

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
    if (this.failingDrmAuth === "video") {
      return Promise.reject(new Error("kinescope down"));
    }
    this.drmAuth.push(input);
    return Promise.resolve();
  }

  async createLiveEvent(
    input: KinescopeLiveCreateInput,
  ): Promise<KinescopeLiveCreateOutcome> {
    this.live("live.event.create", input, false);
    const next = this.nextLiveCreates.shift() ?? "accept";
    if (next === "refuse") {
      return { kind: "refused", httpStatus: 400, detail: "HTTP 400 (400001)" };
    }
    if (next === "unknown-lost") return { kind: "unknown", reason: "timeout" };
    const eventId = this.addLiveEvent(input);
    if (next === "unknown-created") {
      return { kind: "unknown", reason: "timeout" };
    }
    if (next === "late-duplicate") this.lateDuplicates.push(input);
    return { kind: "accepted", eventId };
  }

  async getLiveEvent(eventId: string): Promise<KinescopeLiveEvent | null> {
    this.live("live.event.get", eventId);
    const e = this.liveEvents.get(eventId);
    return e ? { id: e.id, name: e.name, createdAt: e.createdAt } : null;
  }

  async listLiveEventsByCreationId(
    creationId: string,
  ): Promise<KinescopeLiveEvent[]> {
    this.live("live.event.list", creationId);
    if (this.listKeepsChanging) {
      throw new KinescopeApiError("live.event.list", "list_changed", null);
    }
    // Insertion order is creation order.
    return [...this.liveEvents.values()]
      .filter((e) => e.name.endsWith(`[${creationId}]`))
      .map((e) => ({ id: e.id, name: e.name, createdAt: e.createdAt }));
  }

  async getLiveIngest(eventId: string): Promise<KinescopeLiveIngest | null> {
    this.live("live.event.ingest", eventId);
    return this.liveEvents.get(eventId)?.ingest ?? null;
  }

  async endLiveStream(
    eventId: string,
  ): Promise<"ended" | "nothing-to-end" | "gone"> {
    this.live("live.stream.complete", eventId);
    const e = this.liveEvents.get(eventId);
    if (!e) return "gone";
    if (!e.onAir) return "nothing-to-end";
    e.onAir = false;
    return "ended";
  }

  async deleteLiveEvent(eventId: string): Promise<"deleted" | "gone"> {
    this.live("live.event.delete", eventId);
    return this.liveEvents.delete(eventId) ? "deleted" : "gone";
  }

  async putLiveProjectDrmAuth(input: {
    url: string;
    username: string;
    password: string;
  }): Promise<void> {
    this.live("drm.live-project-auth.put", this.liveProjectId, false);
    if (this.failingDrmAuth === "live") throw new Error("kinescope down");
    this.liveDrmAuth.push(input);
  }

  /** The encoder of the studio sends a signal. */
  setOnAir(eventId: string): void {
    const e = this.liveEvents.get(eventId);
    if (e) e.onAir = true;
  }

  /** The second events of every `late-duplicate` create appear now. */
  releaseLateDuplicates(): void {
    for (const input of this.lateDuplicates.splice(0)) this.addLiveEvent(input);
  }

  private addLiveEvent(input: KinescopeLiveCreateInput): string {
    this.clock += 1000;
    const id = randomUUID();
    this.liveEvents.set(id, {
      id,
      name: liveEventName(input.eventTitle, input.creationId),
      createdAt: new Date(this.clock).toISOString(),
      protected: input.protected,
      onAir: false,
      ingest: {
        server: "rtmp://fake-ingest.example/live",
        streamKey: `fake-key-${id}`,
      },
    });
    return id;
  }

  /** The common part of a live call: the log, no live project, an outage. */
  private live(operation: string, arg: unknown, mayFail = true): void {
    if (this.liveProjectId === null) {
      throw new KinescopeApiError(operation, "not_configured", null);
    }
    this.calls.push({ operation, arg });
    if (mayFail && this.failing) throw new Error("kinescope down");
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
