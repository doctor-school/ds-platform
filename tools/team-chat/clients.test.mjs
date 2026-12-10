// tools/team-chat/clients.test.mjs — the Telegram / GitHub clients, retry and
// config of the team-chat tools. Every network answer comes from an injected
// `fetch`; no test reaches Telegram or GitHub. Synthetic values only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  GitHubError,
  TelegramError,
  createGitHubDesk,
  createTelegramClient,
  isInsideGitWorkTree,
  loadConfig,
  withRetry,
} from "./clients.mjs";

const TOKEN = "123456:SYNTHETIC-token";
const noSleep = async () => {};

function jsonResponse(status, payload, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

test("telegram client posts to the method URL and returns `result`", async () => {
  const seen = [];
  const tg = createTelegramClient({
    token: TOKEN,
    fetchImpl: async (url, init) => {
      seen.push({ url, body: JSON.parse(init.body) });
      return jsonResponse(200, { ok: true, result: [{ update_id: 1 }] });
    },
  });
  const updates = await tg.getUpdates({ offset: 5, timeout: 0 });
  assert.deepEqual(updates, [{ update_id: 1 }]);
  assert.equal(seen[0].url, `https://api.telegram.org/bot${TOKEN}/getUpdates`);
  assert.deepEqual(seen[0].body, { offset: 5, timeout: 0 });
});

test("telegram error carries code and retry_after, never the token", async () => {
  const tg = createTelegramClient({
    token: TOKEN,
    fetchImpl: async () =>
      jsonResponse(429, {
        ok: false,
        error_code: 429,
        description: "Too Many Requests: retry after 3",
        parameters: { retry_after: 3 },
      }),
  });
  await assert.rejects(tg.getMe(), (err) => {
    assert.ok(err instanceof TelegramError);
    assert.equal(err.status, 429);
    assert.equal(err.retryAfter, 3);
    assert.ok(!String(err.message).includes(TOKEN));
    return true;
  });
});

test("a network failure becomes a retryable status-0 error without the URL", async () => {
  const tg = createTelegramClient({
    token: TOKEN,
    fetchImpl: async (url) => {
      throw new TypeError(`fetch failed for ${url}`);
    },
  });
  await assert.rejects(tg.getMe(), (err) => {
    assert.equal(err.status, 0);
    assert.ok(!String(err.message).includes(TOKEN));
    return true;
  });
});

test("withRetry retries conflict, 429 and 5xx with capped backoff, then succeeds", async () => {
  const delays = [];
  let n = 0;
  const errors = [
    new TelegramError(
      "getUpdates",
      409,
      "Conflict: terminated by other getUpdates request",
    ),
    new TelegramError("getUpdates", 429, "Too Many Requests", 100),
    new TelegramError("getUpdates", 502, "Bad Gateway"),
  ];
  const result = await withRetry(
    async () => {
      if (n < errors.length) throw errors[n++];
      return "done";
    },
    { sleep: async (ms) => delays.push(ms), baseMs: 1000, capMs: 30_000 },
  );
  assert.equal(result, "done");
  assert.deepEqual(delays, [1000, 30_000, 4000]);
});

test("withRetry gives up after the attempt cap and rethrows", async () => {
  let calls = 0;
  await assert.rejects(
    withRetry(
      async () => {
        calls += 1;
        throw new TelegramError("getUpdates", 500, "Internal");
      },
      { sleep: noSleep, attempts: 3 },
    ),
    /Internal/u,
  );
  assert.equal(calls, 3);
});

test("withRetry does not retry a client error", async () => {
  let calls = 0;
  await assert.rejects(
    withRetry(
      async () => {
        calls += 1;
        throw new TelegramError("getFile", 400, "Bad Request: wrong file_id");
      },
      { sleep: noSleep },
    ),
  );
  assert.equal(calls, 1);
});

test("github desk lists log issues across pages, skipping pull requests", async () => {
  const urls = [];
  const desk = createGitHubDesk({
    repo: "example-org/example-desk",
    token: "gh-synthetic",
    sleep: noSleep,
    fetchImpl: async (url, init) => {
      urls.push(url);
      assert.equal(init.headers.Authorization, "Bearer gh-synthetic");
      const page = Number(new URL(url).searchParams.get("page"));
      if (page === 1) {
        const items = Array.from({ length: 100 }, (_, i) => ({
          number: i + 1,
          title: `log: t${i}`,
        }));
        items[0].pull_request = {};
        return jsonResponse(200, items);
      }
      return jsonResponse(200, [{ number: 101, title: "log: 2026-12-10" }]);
    },
  });
  const issues = await desk.listIssues("log");
  assert.equal(issues.length, 100);
  assert.deepEqual(issues.at(-1), { number: 101, title: "log: 2026-12-10" });
  assert.match(
    urls[0],
    /\/repos\/example-org\/example-desk\/issues\?state=all&labels=log&per_page=100&page=1$/u,
  );
});

test("github desk creates a missing label, keeps an existing one", async () => {
  const calls = [];
  const desk = createGitHubDesk({
    repo: "o/r",
    token: "t",
    sleep: noSleep,
    fetchImpl: async (url, init) => {
      calls.push(`${init.method} ${new URL(url).pathname}`);
      if (init.method === "GET" && url.endsWith("/labels/log"))
        return jsonResponse(404, { message: "Not Found" });
      if (init.method === "GET") return jsonResponse(200, { name: "triage" });
      return jsonResponse(201, { name: "log" });
    },
  });
  await desk.ensureLabel("log");
  await desk.ensureLabel("triage");
  assert.deepEqual(calls, [
    "GET /repos/o/r/labels/log",
    "POST /repos/o/r/labels",
    "GET /repos/o/r/labels/triage",
  ]);
});

test("github desk retries a comment POST refused by the secondary rate limit", async () => {
  let posts = 0;
  const waits = [];
  const desk = createGitHubDesk({
    repo: "o/r",
    token: "t",
    sleep: async (ms) => {
      waits.push(ms);
    },
    fetchImpl: async () => {
      posts += 1;
      if (posts === 1)
        return jsonResponse(403, {
          message: "You have exceeded a secondary rate limit.",
        });
      if (posts === 2)
        return jsonResponse(
          403,
          { message: "You have exceeded a secondary rate limit." },
          { "retry-after": "5" },
        );
      return jsonResponse(201, { id: 77 });
    },
  });
  assert.equal(await desk.createComment(1, "x"), 77);
  assert.equal(posts, 3);
  assert.deepEqual(waits, [60_000, 5_000]);
});

test("github desk does not retry a plain 403", async () => {
  let posts = 0;
  const desk = createGitHubDesk({
    repo: "o/r",
    token: "t",
    sleep: noSleep,
    fetchImpl: async () => {
      posts += 1;
      return jsonResponse(403, { message: "Resource not accessible" });
    },
  });
  await assert.rejects(
    desk.createComment(1, "x"),
    (err) => err instanceof GitHubError && err.status === 403,
  );
  assert.equal(posts, 1);
});

test("github desk does not repeat a comment POST after a server error", async () => {
  let posts = 0;
  const desk = createGitHubDesk({
    repo: "o/r",
    token: "t",
    sleep: noSleep,
    fetchImpl: async () => {
      posts += 1;
      return jsonResponse(502, { message: "Bad Gateway" });
    },
  });
  await assert.rejects(
    desk.createComment(1, "x"),
    (err) => err instanceof GitHubError && err.status === 502,
  );
  assert.equal(posts, 1);
});

test("config reads env first, then the .env.local file, and names a missing key", () => {
  const dir = mkdtempSync(join(tmpdir(), "team-chat-cfg-"));
  try {
    const file = join(dir, ".env.local");
    writeFileSync(
      file,
      "# comment\nTEAM_BOT_TOKEN='file-token'\nTEAM_CHAT_ID=-1001234\n",
    );
    const cfg = loadConfig({
      env: {
        DS_PLATFORM_ENV_FILE: file,
        TEAM_CHAT_ID: "-1009999",
        GH_TOKEN: "gh",
      },
      need: ["telegram", "chat", "desk"],
    });
    assert.equal(cfg.botToken, "file-token");
    assert.equal(cfg.chatId, "-1009999");
    assert.equal(cfg.deskRepo, "doctor-school/ds-team-desk");
    assert.equal(cfg.ghToken, "gh");
    assert.throws(
      () =>
        loadConfig({
          env: { DS_PLATFORM_ENV_FILE: join(dir, "absent") },
          need: ["telegram"],
        }),
      /TEAM_BOT_TOKEN/u,
    );
    assert.throws(
      () =>
        loadConfig({
          env: {
            DS_PLATFORM_ENV_FILE: join(dir, "absent"),
            TEAM_CHAT_ID: "abc",
          },
          need: ["chat"],
        }),
      /TEAM_CHAT_ID/u,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a folder inside a git working tree is detected", () => {
  const dir = mkdtempSync(join(tmpdir(), "team-chat-git-"));
  try {
    const plain = join(dir, "plain");
    const repo = join(dir, "repo");
    spawnSync("git", ["init", "-q", repo]);
    writeFileSync(join(dir, "marker"), "");
    assert.equal(isInsideGitWorkTree(repo), true);
    // The temp root itself is outside any repository on CI and workstations.
    assert.equal(isInsideGitWorkTree(dir), false);
    assert.equal(isInsideGitWorkTree(plain), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
