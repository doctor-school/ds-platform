import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ApiEnvSchema,
  assertKinescopeAccountSettingsAllowed,
  loadEnv,
} from "../../config/env.schema.js";
import {
  basicCredentialsMatch,
  signDrmToken,
  verifyDrmToken,
} from "./drm-token.js";
import {
  KinescopeApiClient,
  type KinescopeCallLogger,
  type KinescopeFetchLike,
} from "./kinescope-api.client.js";
import { FakeKinescopeApi } from "./kinescope-api.fake.js";
import { kinescopeConfigFromEnv } from "./kinescope.config.js";
import { KinescopeSettings } from "./kinescope-settings.js";
import type { KinescopeConfig } from "./kinescope.types.js";

const TOKEN = "kt_secret-token-value-1234567890";
const PROJECT = "11111111-2222-4333-8444-555555555555";
const PRESIGNED =
  "https://s3.example/uploads/video-masters/abc?X-Amz-Signature=deadbeef";
const KEY = Buffer.from("ab".repeat(32), "hex");

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function recordingFetch(answer: (req: Seen) => Response | Promise<Response>): {
  fetchImpl: KinescopeFetchLike;
  seen: Seen[];
} {
  const seen: Seen[] = [];
  return {
    seen,
    fetchImpl: async (url, init) => {
      const req: Seen = {
        url,
        method: init.method,
        headers: init.headers,
        ...(init.body === undefined ? {} : { body: init.body }),
      };
      seen.push(req);
      return answer(req);
    },
  };
}

function captureLogger(): KinescopeCallLogger & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    log: (l) => lines.push(JSON.stringify(l)),
    warn: (l) => lines.push(JSON.stringify(l)),
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const video = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  title: "h",
  status: "processing",
  duration: 61.2,
  created_at: "2026-12-01T10:00:00Z",
  project_id: PROJECT,
  ...over,
});

describe("024 Kinescope typed client (ADR-0011 channel #13)", () => {
  it("EARS-47: the upload POST carries X-Video-URL, X-Parent-ID from config and X-Video-Title = the handoff id, and redacts the token and the URL", async () => {
    const id = randomUUID();
    const { fetchImpl, seen } = recordingFetch(() =>
      json(200, { data: { id, project_id: PROJECT, title: "H" } }),
    );
    const logger = captureLogger();
    const client = new KinescopeApiClient(TOKEN, PROJECT, {
      fetchImpl,
      logger,
    });
    const outcome = await client.uploadByUrl({
      sourceUrl: PRESIGNED,
      title: "H",
    });
    expect(outcome).toEqual({ kind: "accepted", videoId: id });
    expect(seen[0]!.url).toBe("https://uploader.kinescope.io/v2/video");
    expect(seen[0]!.method).toBe("POST");
    expect(seen[0]!.headers).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      "X-Parent-ID": PROJECT,
      "X-Video-Title": "H",
      "X-Video-URL": PRESIGNED,
    });
    const logged = logger.lines.join("\n");
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain("X-Amz-Signature");
  });

  it("EARS-47: a 4xx is a refusal with the provider's reason (URLs cut), a 5xx, a timeout or a reset are an unknown outcome", async () => {
    const answers: (() => Response)[] = [
      () =>
        json(400, {
          error: { message: `cannot fetch ${PRESIGNED}` },
        }),
      () => json(502, {}),
      () => {
        throw Object.assign(new Error("t"), { name: "TimeoutError" });
      },
      () => {
        throw new Error("ECONNRESET");
      },
    ];
    let i = 0;
    const { fetchImpl } = recordingFetch(() => answers[i++]!());
    const client = new KinescopeApiClient(TOKEN, PROJECT, {
      fetchImpl,
      logger: captureLogger(),
    });
    const refused = await client.uploadByUrl({
      sourceUrl: PRESIGNED,
      title: "H",
    });
    expect(refused.kind).toBe("refused");
    expect(JSON.stringify(refused)).not.toContain("X-Amz-Signature");
    expect(refused).toMatchObject({ httpStatus: 400 });
    for (let n = 0; n < 3; n += 1) {
      expect(
        (await client.uploadByUrl({ sourceUrl: PRESIGNED, title: "H" })).kind,
      ).toBe("unknown");
    }
  });

  it("EARS-53: listing is scoped to the configured project and keeps exact titles only; a video of another project is not this environment's", async () => {
    const mine = video({ title: "H" });
    const { fetchImpl, seen } = recordingFetch((req) =>
      req.url.includes("/v1/videos?")
        ? json(200, {
            data: [
              mine,
              video({ title: "H-other" }),
              video({ title: "H", project_id: randomUUID() }),
            ],
            meta: { pagination: { page: 1, per_page: 100, total: 3 } },
          })
        : json(200, { data: video({ id: "x", project_id: randomUUID() }) }),
    );
    const client = new KinescopeApiClient(TOKEN, PROJECT, {
      fetchImpl,
      logger: captureLogger(),
    });
    const found = await client.listVideosByTitle("H");
    expect(found.map((v) => v.id)).toEqual([mine.id]);
    const query = new URL(seen[0]!.url).searchParams;
    expect(query.get("project_id")).toBe(PROJECT);
    expect(query.get("q")).toBe("H");
    expect(await client.getVideo("x")).toBeNull();
  });

  it("EARS-53: deletion reads the video first and deletes only a video of the configured project", async () => {
    const foreign = video({ project_id: randomUUID() });
    const { fetchImpl, seen } = recordingFetch(() =>
      json(200, { data: foreign }),
    );
    const client = new KinescopeApiClient(TOKEN, PROJECT, {
      fetchImpl,
      logger: captureLogger(),
    });
    await client.deleteVideo(foreign.id);
    expect(seen.map((s) => s.method)).toEqual(["GET"]);
  });

  it("EARS-53: a video with no project_id is not this environment's — not read, not listed, never deleted", async () => {
    const unscoped = video({ title: "H", project_id: null });
    const { fetchImpl, seen } = recordingFetch((req) =>
      req.url.includes("/v1/videos?")
        ? json(200, {
            data: [unscoped],
            meta: { pagination: { page: 1, per_page: 100, total: 1 } },
          })
        : json(200, { data: unscoped }),
    );
    const client = new KinescopeApiClient(TOKEN, PROJECT, {
      fetchImpl,
      logger: captureLogger(),
    });
    expect(await client.listVideosByTitle("H")).toEqual([]);
    expect(await client.getVideo(unscoped.id)).toBeNull();
    await client.deleteVideo(unscoped.id);
    expect(seen.map((s) => s.method)).toEqual(["GET", "GET", "GET"]);
  });

  it("EARS-53: the DRM callback goes to PUT /v1/drm/auth/{project} with strict: true, and the client offers no workspace-wide call", async () => {
    const { fetchImpl, seen } = recordingFetch(() => json(200, { data: {} }));
    const client = new KinescopeApiClient(TOKEN, PROJECT, {
      fetchImpl,
      logger: captureLogger(),
    });
    await client.putProjectDrmAuth({
      url: "https://api-main.stage.doctor.school/v1/integrations/kinescope/drm-auth",
      username: "u",
      password: "p",
    });
    expect(seen[0]!.method).toBe("PUT");
    expect(seen[0]!.url).toBe(
      `https://api.kinescope.io/v1/drm/auth/${PROJECT}`,
    );
    expect(JSON.parse(seen[0]!.body!)).toMatchObject({ strict: true });
    const methods = Object.getOwnPropertyNames(
      KinescopeApiClient.prototype,
    ).join(" ");
    expect(methods).not.toMatch(/workspace/i);
  });
});

describe("024 the drmAuthToken (EARS-50, EARS-51)", () => {
  it("EARS-50: a token carries the video id, a playback id, iat and exp — and no person claim", () => {
    const token = signDrmToken(
      KEY,
      "vid-1",
      900,
      Date.parse("2026-12-01T00:00:00Z"),
    );
    const [header, payload] = token.split(".");
    expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({
      alg: "HS256",
      typ: "JWT",
    });
    const claims = JSON.parse(Buffer.from(payload!, "base64url").toString());
    expect(Object.keys(claims).sort()).toEqual(["exp", "iat", "pid", "vid"]);
    expect(claims.vid).toBe("vid-1");
    expect(claims.exp - claims.iat).toBe(900);
  });

  it("EARS-51: verifies only an unexpired HS256 token of the platform key bound to that video", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    const token = signDrmToken(KEY, "vid-1", 900, now);
    expect(verifyDrmToken(KEY, token, "vid-1", now).ok).toBe(true);
    expect(verifyDrmToken(KEY, token, "vid-2", now)).toEqual({
      ok: false,
      reason: "video",
    });
    expect(verifyDrmToken(KEY, token, "vid-1", now + 901_000)).toEqual({
      ok: false,
      reason: "expired",
    });
    const foreign = signDrmToken(Buffer.alloc(32, 7), "vid-1", 900, now);
    expect(verifyDrmToken(KEY, foreign, "vid-1", now).ok).toBe(false);
    const [, payload] = token.split(".");
    const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${payload}.`;
    expect(verifyDrmToken(KEY, none, "vid-1", now)).toEqual({
      ok: false,
      reason: "algorithm",
    });
    expect(verifyDrmToken(KEY, undefined, "vid-1", now).ok).toBe(false);
    expect(verifyDrmToken(KEY, "a.b", "vid-1", now).ok).toBe(false);
  });

  it("EARS-48: the Basic check compares login and password and refuses a missing header or unset credentials", () => {
    const creds = { login: "kinescope", password: "p".repeat(20) };
    const header = `Basic ${Buffer.from(`kinescope:${"p".repeat(20)}`).toString("base64")}`;
    expect(basicCredentialsMatch(header, creds)).toBe(true);
    expect(
      basicCredentialsMatch(
        `Basic ${Buffer.from("kinescope:wrong").toString("base64")}`,
        creds,
      ),
    ).toBe(false);
    expect(basicCredentialsMatch(undefined, creds)).toBe(false);
    expect(basicCredentialsMatch(header, null)).toBe(false);
  });
});

const BASE_ENV = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  KINESCOPE_API_TOKEN: TOKEN,
  KINESCOPE_PROJECT_ID: PROJECT,
};

describe("024 environment separation (EARS-53)", () => {
  it("EARS-53: refuses to boot with KINESCOPE_ACCOUNT_SETTINGS=apply outside an explicit production, the environment unset included", () => {
    for (const marker of [undefined, "", "stage", "development"]) {
      expect(() =>
        assertKinescopeAccountSettingsAllowed({
          ...BASE_ENV,
          KINESCOPE_ACCOUNT_SETTINGS: "apply",
          ...(marker === undefined ? {} : { SENTRY_ENVIRONMENT: marker }),
        }),
      ).toThrow(/production-only/);
    }
    expect(() =>
      loadEnv({
        ...BASE_ENV,
        KINESCOPE_ACCOUNT_SETTINGS: "apply",
      }),
    ).toThrow(/production-only/);
    expect(() =>
      assertKinescopeAccountSettingsAllowed({
        ...BASE_ENV,
        KINESCOPE_ACCOUNT_SETTINGS: "apply",
        SENTRY_ENVIRONMENT: "production",
      }),
    ).not.toThrow();
  });

  function configOf(extra: Record<string, string>): KinescopeConfig {
    return kinescopeConfigFromEnv(
      ApiEnvSchema.parse({ ...BASE_ENV, ...extra }),
    )!;
  }

  it("EARS-53: with a callback URL it configures only its own project's DRM callback; without one it calls nothing", async () => {
    const fake = new FakeKinescopeApi(PROJECT);
    await new KinescopeSettings(configOf({}), fake).apply();
    expect(fake.operations()).toEqual([]);

    const withCallback = configOf({
      KINESCOPE_DRM_CALLBACK_URL:
        "https://api-main.stage.doctor.school/v1/integrations/kinescope/drm-auth",
      KINESCOPE_DRM_AUTH_LOGIN: "kinescope",
      KINESCOPE_DRM_AUTH_PASSWORD: "x".repeat(24),
    });
    await new KinescopeSettings(withCallback, fake).apply();
    expect(fake.operations()).toEqual(["drm.project-auth.put"]);
    expect(fake.calls[0]!.arg).toBe(PROJECT);
    expect(fake.drmAuth[0]).toMatchObject({
      url: "https://api-main.stage.doctor.school/v1/integrations/kinescope/drm-auth",
    });
  });

  it("EARS-53: only production with apply registers the account webhook, once, at its own webhook route", async () => {
    const extra = {
      KINESCOPE_DRM_CALLBACK_URL:
        "https://api.doctor.school/v1/integrations/kinescope/drm-auth",
      KINESCOPE_DRM_AUTH_LOGIN: "kinescope",
      KINESCOPE_DRM_AUTH_PASSWORD: "x".repeat(24),
      KINESCOPE_WEBHOOK_LOGIN: "kinescope-hook",
      KINESCOPE_WEBHOOK_PASSWORD: "y".repeat(24),
    };
    const stage = new FakeKinescopeApi(PROJECT);
    await new KinescopeSettings(configOf(extra), stage).apply();
    expect(stage.operations()).not.toContain("webhook.create");
    expect(stage.operations()).not.toContain("webhook.list");

    const prod = new FakeKinescopeApi(PROJECT);
    const prodConfig = configOf({
      ...extra,
      KINESCOPE_ACCOUNT_SETTINGS: "apply",
    });
    await new KinescopeSettings(prodConfig, prod).apply();
    await new KinescopeSettings(prodConfig, prod).apply();
    expect(prod.webhooks).toHaveLength(1);
    expect(prod.webhooks[0]).toMatchObject({
      endpoint: "https://api.doctor.school/v1/integrations/kinescope/webhook",
      login: "kinescope-hook",
      events: ["media.update.status"],
    });
  });

  it("EARS-53: with no token or no project the integration is off", () => {
    expect(
      kinescopeConfigFromEnv(
        ApiEnvSchema.parse({ DATABASE_URL: BASE_ENV.DATABASE_URL }),
      ),
    ).toBeNull();
  });
});
