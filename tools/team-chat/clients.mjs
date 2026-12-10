// tools/team-chat/clients.mjs — the I/O edge of the team-chat tools (design
// `specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md`
// §4): a Telegram Bot API client, a GitHub client for the private desk repo,
// retry with capped backoff, configuration and the git-working-tree check.
// Every client takes an injectable `fetch`, so the tests never reach the
// network. Dependency-free: the desk workflow runs these files straight from a
// checkout, without `pnpm install`.
//
// This repository is public: no error message built here carries the bot
// token, a URL holding it, or any chat content — only method names, HTTP
// statuses and Telegram's / GitHub's own error descriptions.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_DESK_REPO = "doctor-school/ds-team-desk";

export const realSleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GitHub's guidance for a secondary rate limit answered without `retry-after`:
 * wait at least a minute before the next request.
 */
export const SECONDARY_LIMIT_WAIT_SECONDS = 60;

// --- retry ------------------------------------------------------------------

export class TelegramError extends Error {
  constructor(method, status, description, retryAfter = null) {
    super(`telegram ${method}: ${status} ${description}`.trim());
    this.name = "TelegramError";
    this.method = method;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export class GitHubError extends Error {
  constructor(method, path, status, description, retryAfter = null) {
    super(`github ${method} ${path}: ${status} ${description}`.trim());
    this.name = "GitHubError";
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/**
 * A transient failure: no answer (status 0), a `getUpdates` conflict with a
 * parallel consumer (409 — design §2 treats every conflict as retryable), a
 * rate limit (429, or GitHub's secondary limit: a 403 with `retry-after` or
 * whose message names the secondary rate limit — the GitHub client gives that
 * one a `retryAfter` of {@link SECONDARY_LIMIT_WAIT_SECONDS}) or a server error.
 */
export function isRetryable(err) {
  const s = err?.status;
  if (s === 0 || s === 409 || s === 429 || (typeof s === "number" && s >= 500))
    return true;
  return s === 403 && err.retryAfter != null;
}

/**
 * Runs `fn`, retrying a retryable failure up to `attempts` times in all. The
 * wait doubles from `baseMs`, or follows the server's `retry_after`, and never
 * exceeds `capMs`.
 */
export async function withRetry(
  fn,
  {
    sleep = realSleep,
    attempts = 6,
    baseMs = 1000,
    capMs = 30_000,
    retryable = isRetryable,
  } = {},
) {
  for (let i = 0; ; i += 1) {
    try {
      return await fn();
    } catch (err) {
      if (i + 1 >= attempts || !retryable(err)) throw err;
      const wait =
        err.retryAfter != null ? err.retryAfter * 1000 : baseMs * 2 ** i;
      await sleep(Math.min(wait, capMs));
    }
  }
}

// --- Telegram ---------------------------------------------------------------

/** Seconds a request that uploads local files may take beyond its wait. */
const UPLOAD_SECONDS = 120;

/** A local file to upload: `{ path }` (as `telegram-send.mjs` plans photos). */
function isLocalFile(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.path === "string"
  );
}

/**
 * The multipart body of a call that uploads local files, or `null` for a
 * plain JSON call. A `{ path }` value is attached as the file itself; inside
 * `media` (a media group) each `{ path }` becomes `attach://fileN` with the
 * file as part `fileN`. Other objects are sent as JSON fields.
 */
function uploadForm(params) {
  const files = [];
  const attach = (file) => {
    files.push(file);
    return `attach://file${files.length - 1}`;
  };
  const direct = Object.entries(params).filter(([, v]) => isLocalFile(v));
  let media = params.media;
  if (Array.isArray(media) && media.some((m) => isLocalFile(m?.media))) {
    media = media.map((m) =>
      isLocalFile(m.media) ? { ...m, media: attach(m.media) } : m,
    );
  }
  if (direct.length === 0 && files.length === 0) return null;
  const form = new FormData();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (key === "media" && media !== value) {
      form.append(key, JSON.stringify(media));
    } else if (isLocalFile(value)) {
      form.append(key, fileBlob(value), basename(value.path));
    } else if (typeof value === "object") {
      form.append(key, JSON.stringify(value));
    } else {
      form.append(key, String(value));
    }
  }
  files.forEach((file, i) =>
    form.append(`file${i}`, fileBlob(file), basename(file.path)),
  );
  return form;
}

function fileBlob({ path }) {
  return new Blob([readFileSync(path)]);
}

/**
 * The Bot API methods the team-chat tools call. `getUpdates` waits up to its
 * own `timeout` (the long poll), so its request deadline is that plus a margin.
 * The send methods take the Bot API's own parameters; a photo given as
 * `{ path }` is uploaded from disk. Sending is planned and guarded in
 * `telegram-send.mjs`; call these only through it.
 */
export function createTelegramClient({
  token,
  fetchImpl = fetch,
  apiBase = "https://api.telegram.org",
}) {
  async function call(method, params = {}, waitSeconds = 0) {
    const form = uploadForm(params);
    let res;
    try {
      res = await fetchImpl(`${apiBase}/bot${token}/${method}`, {
        method: "POST",
        // A FormData body sets its own multipart content type.
        headers: form ? {} : { "content-type": "application/json" },
        body: form ?? JSON.stringify(params),
        signal: AbortSignal.timeout(
          (waitSeconds + (form ? UPLOAD_SECONDS : 20)) * 1000,
        ),
      });
    } catch (err) {
      // The thrown message may quote the URL, which holds the token: keep only its kind.
      throw new TelegramError(method, 0, `no answer (${err?.name ?? "error"})`);
    }
    let json;
    try {
      json = await res.json();
    } catch {
      throw new TelegramError(method, res.status, "non-JSON answer");
    }
    if (!json.ok) {
      throw new TelegramError(
        method,
        json.error_code ?? res.status,
        json.description ?? "",
        json.parameters?.retry_after ?? null,
      );
    }
    return json.result;
  }

  return {
    getUpdates: (params) => call("getUpdates", params, params.timeout ?? 0),
    getMe: () => call("getMe"),
    getFile: (fileId) => call("getFile", { file_id: fileId }),
    sendMessage: (params) => call("sendMessage", params),
    sendPhoto: (params) => call("sendPhoto", params),
    sendMediaGroup: (params) => call("sendMediaGroup", params),
    setMessageReaction: (params) => call("setMessageReaction", params),
    async download(filePath) {
      let res;
      try {
        res = await fetchImpl(`${apiBase}/file/bot${token}/${filePath}`, {
          signal: AbortSignal.timeout(120_000),
        });
      } catch (err) {
        throw new TelegramError(
          "download",
          0,
          `no answer (${err?.name ?? "error"})`,
        );
      }
      if (!res.ok)
        throw new TelegramError("download", res.status, "download failed");
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

// --- GitHub (the private desk repo) ------------------------------------------

/**
 * The Issues calls the desk needs. A GET is retried on any transient failure;
 * a POST only when GitHub refused it outright (a rate limit), because a POST
 * that met a server error may have been applied, and repeating it would log a
 * message twice.
 */
export function createGitHubDesk({
  repo,
  token,
  fetchImpl = fetch,
  sleep = realSleep,
  apiBase = "https://api.github.com",
}) {
  async function request(method, path, body) {
    let res;
    try {
      res = await fetchImpl(`${apiBase}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "ds-team-chat-tools",
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      throw new GitHubError(
        method,
        path,
        0,
        `no answer (${err?.name ?? "error"})`,
      );
    }
    if (!res.ok) {
      const message = await res.json().then(
        (json) => json?.message ?? "",
        () => "",
      );
      const ra = res.headers.get("retry-after");
      // A secondary rate limit (403, or 429) is a refusal to retry later even
      // when GitHub sends no `retry-after`.
      const secondary =
        (res.status === 403 || res.status === 429) &&
        /secondary rate limit/iu.test(message);
      let retryAfter = ra == null ? null : Number(ra);
      if (retryAfter == null && secondary)
        retryAfter = SECONDARY_LIMIT_WAIT_SECONDS;
      throw new GitHubError(
        method,
        path.split("?")[0],
        res.status,
        message,
        retryAfter,
      );
    }
    return res.status === 204 ? null : res.json();
  }

  // A rate-limit wait may run to GitHub's minute; other waits stay short.
  const capMs = SECONDARY_LIMIT_WAIT_SECONDS * 1000;
  const get = (path) => withRetry(() => request("GET", path), { sleep, capMs });
  const post = (path, body) =>
    withRetry(() => request("POST", path, body), {
      sleep,
      capMs,
      retryable: (err) =>
        err.status === 429 || (err.status === 403 && err.retryAfter != null),
    });

  async function paginate(path) {
    const all = [];
    for (let page = 1; page <= 100; page += 1) {
      const items = await get(
        `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`,
      );
      all.push(...items);
      if (items.length < 100) break;
    }
    return all;
  }

  const base = `/repos/${repo}`;
  return {
    repo,
    async ensureLabel(name) {
      try {
        await get(`${base}/labels/${encodeURIComponent(name)}`);
      } catch (err) {
        if (err.status !== 404) throw err;
        try {
          await post(`${base}/labels`, { name, color: "ededed" });
        } catch (createErr) {
          // 422: a parallel run created it in between — the label exists.
          if (createErr.status !== 422) throw createErr;
        }
      }
    },
    async listIssues(label) {
      const items = await paginate(
        `${base}/issues?state=all&labels=${encodeURIComponent(label)}`,
      );
      return items
        .filter((i) => !i.pull_request)
        .map((i) => ({ number: i.number, title: i.title }));
    },
    async getIssue(number) {
      const i = await get(`${base}/issues/${number}`);
      return {
        number: i.number,
        title: i.title,
        state: i.state,
        labels: (i.labels ?? []).map((l) =>
          typeof l === "string" ? l : l.name,
        ),
      };
    },
    async createIssue({ title, body, labels }) {
      return (await post(`${base}/issues`, { title, body, labels })).number;
    },
    async listComments(number) {
      const items = await paginate(`${base}/issues/${number}/comments`);
      return items.map((c) => ({ id: c.id, body: c.body ?? "" }));
    },
    async createComment(number, body) {
      return (await post(`${base}/issues/${number}/comments`, { body })).id;
    },
  };
}

// --- configuration ------------------------------------------------------------

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
  }
}

/** `KEY=value` lines of an env file (the same reading as `tools/dev/smoke.mjs`). */
export function readEnvFile(file) {
  const env = {};
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    env[line.slice(0, eq).trim()] = val;
  }
  return env;
}

function ghAuthToken() {
  const r = spawnSync("gh", ["auth", "token"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

/**
 * The tools' settings. The process env wins (the desk workflow's secrets); a
 * workstation falls back to `~/.ds-platform/.env.local` (or
 * `DS_PLATFORM_ENV_FILE`). `PUBLIC_CHANNEL_ID` is read when set (only the
 * send allowlist uses it). `need` names the groups the caller requires —
 * `telegram` (TEAM_BOT_TOKEN), `chat` (TEAM_CHAT_ID), `desk` (GH_TOKEN, else
 * `gh auth token`) — and a missing one fails naming only the key.
 */
export function loadConfig({
  env = process.env,
  need = [],
  ghToken = ghAuthToken,
} = {}) {
  const envFile =
    env.DS_PLATFORM_ENV_FILE || join(homedir(), ".ds-platform", ".env.local");
  const file = existsSync(envFile) ? readEnvFile(envFile) : {};
  const pick = (key) => (env[key] ?? "").trim() || (file[key] ?? "").trim();
  const cfg = {
    botToken: pick("TEAM_BOT_TOKEN"),
    chatId: pick("TEAM_CHAT_ID"),
    publicChannelId: pick("PUBLIC_CHANNEL_ID"),
    deskRepo: pick("DESK_REPO") || DEFAULT_DESK_REPO,
    ghToken: "",
  };
  if (need.includes("telegram") && !cfg.botToken) {
    throw new ConfigError(`TEAM_BOT_TOKEN is not set (env or ${envFile})`);
  }
  if (need.includes("chat") && !/^-\d+$/u.test(cfg.chatId)) {
    throw new ConfigError(
      `TEAM_CHAT_ID is not a group id like -100… (env or ${envFile})`,
    );
  }
  if (need.includes("desk")) {
    cfg.ghToken =
      (env.GH_TOKEN ?? "").trim() ||
      (env.GITHUB_TOKEN ?? "").trim() ||
      ghToken();
    if (!cfg.ghToken)
      throw new ConfigError(
        "GH_TOKEN is not set and `gh auth token` gave none",
      );
  }
  return cfg;
}

// --- local safety -------------------------------------------------------------

/**
 * True when `dir` lies inside a git working tree (`git -C <dir> rev-parse`
 * succeeds). Chat content written or read there is one `git add` away from
 * this public repository (design §2), so the tools refuse such a folder. A
 * folder not created yet is judged by its nearest existing ancestor.
 */
export function isInsideGitWorkTree(dir) {
  let probe = resolve(dir);
  while (!existsSync(probe) && dirname(probe) !== probe) probe = dirname(probe);
  const r = spawnSync(
    "git",
    ["-C", probe, "rev-parse", "--is-inside-work-tree"],
    { encoding: "utf8" },
  );
  return r.status === 0;
}

// --- entry point --------------------------------------------------------------

/**
 * Runs `main` when the module is the invoked script (so tests import it with
 * no I/O). A failure prints its message only and exits with `err.exitCode`
 * (default 1).
 */
export function runIfMain(moduleUrl, main) {
  const invoked = process.argv[1];
  if (!invoked || moduleUrl !== pathToFileURL(invoked).href) return;
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code ?? 0;
    },
    (err) => {
      process.stderr.write(`${err?.message ?? err}\n`);
      process.exitCode = err?.exitCode ?? 1;
    },
  );
}
