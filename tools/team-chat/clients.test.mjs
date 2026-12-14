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
  createGitHubPlatform,
  createTelegramClient,
  isInsideGitWorkTree,
  loadConfig,
  teamChatDeskRepo,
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
  assert.deepEqual(issues.at(-1), {
    number: 101,
    title: "log: 2026-12-10",
    state: undefined,
    body: "",
    labels: [],
  });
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

test("telegram client uploads a local photo as multipart, other params as fields", async () => {
  const dir = mkdtempSync(join(tmpdir(), "team-chat-photo-"));
  try {
    const png = join(dir, "shot.png");
    writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const seen = [];
    const tg = createTelegramClient({
      token: TOKEN,
      fetchImpl: async (url, init) => {
        seen.push({ url, body: init.body, headers: init.headers });
        return jsonResponse(200, { ok: true, result: { message_id: 9 } });
      },
    });
    const sent = await tg.sendPhoto({
      chat_id: "-1001",
      photo: { path: png },
      caption: "c",
      parse_mode: "HTML",
      reply_parameters: { message_id: 3 },
    });
    assert.equal(sent.message_id, 9);
    const form = seen[0].body;
    assert.ok(form instanceof FormData);
    assert.equal(seen[0].headers["content-type"], undefined);
    assert.equal(form.get("chat_id"), "-1001");
    assert.equal(form.get("caption"), "c");
    assert.deepEqual(JSON.parse(form.get("reply_parameters")), {
      message_id: 3,
    });
    const file = form.get("photo");
    assert.equal(file.name, "shot.png");
    assert.equal(file.size, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("telegram client attaches media-group photos by attach:// names", async () => {
  const dir = mkdtempSync(join(tmpdir(), "team-chat-group-"));
  try {
    const a = join(dir, "a.png");
    const b = join(dir, "b.jpg");
    writeFileSync(a, "a");
    writeFileSync(b, "bb");
    const seen = [];
    const tg = createTelegramClient({
      token: TOKEN,
      fetchImpl: async (url, init) => {
        seen.push(init.body);
        return jsonResponse(200, {
          ok: true,
          result: [{ message_id: 1 }, { message_id: 2 }],
        });
      },
    });
    await tg.sendMediaGroup({
      chat_id: "-1001",
      media: [
        { type: "photo", media: { path: a }, caption: "c", parse_mode: "HTML" },
        { type: "photo", media: { path: b } },
      ],
    });
    const form = seen[0];
    assert.deepEqual(JSON.parse(form.get("media")), [
      {
        type: "photo",
        media: "attach://file0",
        caption: "c",
        parse_mode: "HTML",
      },
      { type: "photo", media: "attach://file1" },
    ]);
    assert.equal(form.get("file0").name, "a.png");
    assert.equal(form.get("file1").size, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("telegram client sends text and reactions as JSON", async () => {
  const seen = [];
  const tg = createTelegramClient({
    token: TOKEN,
    fetchImpl: async (url, init) => {
      seen.push({ url, body: JSON.parse(init.body) });
      return jsonResponse(200, { ok: true, result: true });
    },
  });
  await tg.sendMessage({ chat_id: "-1001", text: "t", parse_mode: "HTML" });
  await tg.setMessageReaction({
    chat_id: "-1001",
    message_id: 4,
    reaction: [{ type: "emoji", emoji: "👀" }],
  });
  assert.deepEqual(
    seen.map((s) => s.url.split("/").at(-1)),
    ["sendMessage", "setMessageReaction"],
  );
  assert.equal(seen[1].body.reaction[0].emoji, "👀");
});

test("github desk reads one Issue's title, state and labels", async () => {
  const desk = createGitHubDesk({
    repo: "example-org/example-desk",
    token: "t",
    sleep: noSleep,
    fetchImpl: async (url) => {
      assert.ok(url.endsWith("/repos/example-org/example-desk/issues/7"));
      return jsonResponse(200, {
        number: 7,
        title: "request: x",
        state: "open",
        labels: [{ name: "triage" }],
      });
    },
  });
  assert.deepEqual(await desk.getIssue(7), {
    number: 7,
    title: "request: x",
    state: "open",
    body: "",
    labels: ["triage"],
  });
});

test("config reads the public channel id beside the team chat id", () => {
  const cfg = loadConfig({
    env: {
      DS_PLATFORM_ENV_FILE: join(tmpdir(), "team-chat-absent-env"),
      TEAM_CHAT_ID: "-1001",
      PUBLIC_CHANNEL_ID: "-1002",
    },
  });
  assert.equal(cfg.publicChannelId, "-1002");
  assert.equal(
    loadConfig({ env: { DS_PLATFORM_ENV_FILE: join(tmpdir(), "absent") } })
      .publicChannelId,
    "",
  );
});

// --- #4682 review follow-ups ----------------------------------------------------

test("github: a 2xx answer that is not JSON fails without quoting the body", async () => {
  const desk = createGitHubDesk({
    repo: "o/r",
    token: "t",
    sleep: noSleep,
    fetchImpl: async () =>
      new Response("<html>synthetic secret-looking body</html>", {
        status: 200,
      }),
  });
  await assert.rejects(
    () => desk.getIssue(1),
    (err) =>
      err instanceof GitHubError &&
      /non-JSON answer/u.test(err.message) &&
      !/secret-looking/u.test(err.message),
  );
});

test("telegram: a non-2xx answer fails even when its body says ok", async () => {
  const tg = createTelegramClient({
    token: TOKEN,
    fetchImpl: async () => jsonResponse(502, { ok: true, result: [] }),
  });
  await assert.rejects(
    () => tg.getMe(),
    (err) => err instanceof TelegramError && err.status === 502,
  );
  const nullBody = createTelegramClient({
    token: TOKEN,
    fetchImpl: async () => jsonResponse(200, null),
  });
  await assert.rejects(() => nullBody.getMe(), TelegramError);
});

test("the git working-tree check fails closed when git cannot answer", () => {
  const dir = tmpdir();
  const fake = (r) => () => r;
  // git missing: no status at all.
  assert.equal(
    isInsideGitWorkTree(dir, { spawn: fake({ status: null, stderr: "" }) }),
    true,
  );
  // A refusal other than «not a git repository» (dubious ownership).
  assert.equal(
    isInsideGitWorkTree(dir, {
      spawn: fake({
        status: 128,
        stderr: "fatal: detected dubious ownership in repository",
      }),
    }),
    true,
  );
  assert.equal(
    isInsideGitWorkTree(dir, {
      spawn: fake({
        status: 128,
        stderr:
          "fatal: not a git repository (or any of the parent directories): .git",
      }),
    }),
    false,
  );
});

test("github desk lists open Issues with body and labels, and closes one as completed", async () => {
  const calls = [];
  const desk = createGitHubDesk({
    repo: "o/r",
    token: "t",
    sleep: noSleep,
    fetchImpl: async (url, init) => {
      calls.push({ method: init.method, url, body: init.body });
      if (init.method === "PATCH") return jsonResponse(200, { number: 4 });
      return jsonResponse(200, [
        {
          number: 4,
          title: "request: x",
          state: "open",
          body: "ds-platform: #12",
          labels: [{ name: "awaiting-release" }],
        },
      ]);
    },
  });
  const issues = await desk.listIssues("awaiting-release", { state: "open" });
  assert.match(calls[0].url, /issues\?state=open&labels=awaiting-release&/u);
  assert.deepEqual(issues, [
    {
      number: 4,
      title: "request: x",
      state: "open",
      body: "ds-platform: #12",
      labels: ["awaiting-release"],
    },
  ]);
  await desk.closeIssue(4);
  assert.equal(calls[1].method, "PATCH");
  assert.match(calls[1].url, /\/repos\/o\/r\/issues\/4$/u);
  assert.deepEqual(JSON.parse(calls[1].body), {
    state: "closed",
    state_reason: "completed",
  });
});

test("platform reader: deployments with kind and author, runs, jobs, closing PRs", async () => {
  const seen = [];
  const platform = createGitHubPlatform({
    repo: "example-org/example-platform",
    token: "t",
    sleep: noSleep,
    fetchImpl: async (url, init) => {
      const u = new URL(url);
      seen.push(`${init.method} ${u.pathname}${u.search}`);
      if (u.pathname.endsWith("/deployments")) {
        return jsonResponse(200, [
          {
            id: 3,
            sha: "c".repeat(40),
            created_at: "2026-12-10T03:00:00Z",
            payload: { kind: "rollback" },
            creator: { login: "github-actions[bot]" },
          },
          {
            id: 2,
            sha: "b".repeat(40),
            created_at: "2026-12-10T02:00:00Z",
            payload: { notes: "" },
            creator: { login: "synthetic-human" },
          },
        ]);
      }
      if (u.pathname.endsWith("/statuses"))
        return jsonResponse(200, [
          { id: 8, state: "inactive" },
          { id: 7, state: "success" },
        ]);
      if (u.pathname.endsWith("/runs"))
        return jsonResponse(200, {
          workflow_runs: [
            {
              id: 9,
              display_title: "Deploy prod release abc",
              created_at: "2026-12-10T01:50:00Z",
              status: "in_progress",
              conclusion: null,
            },
          ],
        });
      if (u.pathname.endsWith("/jobs"))
        return jsonResponse(200, {
          jobs: [{ name: "bake", status: "completed", conclusion: "success" }],
        });
      if (u.pathname === "/graphql") {
        const { variables } = JSON.parse(init.body);
        assert.deepEqual(variables, {
          owner: "example-org",
          name: "example-platform",
          number: 12,
        });
        return jsonResponse(200, {
          data: {
            repository: {
              issue: {
                closedByPullRequestsReferences: {
                  nodes: [
                    {
                      number: 40,
                      merged: true,
                      mergeCommit: { oid: "d".repeat(40) },
                    },
                    { number: 41, merged: false, mergeCommit: null },
                  ],
                },
              },
            },
          },
        });
      }
      throw new Error(`unexpected ${url}`);
    },
  });
  assert.deepEqual(await platform.listDeployments(), [
    {
      id: 3,
      sha: "c".repeat(40),
      createdAt: Date.parse("2026-12-10T03:00:00Z"),
      kind: "rollback",
      viaActions: true,
    },
    {
      id: 2,
      sha: "b".repeat(40),
      createdAt: Date.parse("2026-12-10T02:00:00Z"),
      kind: "release",
      viaActions: false,
    },
  ]);
  // A superseded success reads `inactive, success`: both come back.
  assert.deepEqual(await platform.deploymentStatuses(3), [
    { state: "inactive" },
    { state: "success" },
  ]);
  const runs = await platform.listRuns("deploy-prod.yml", {
    from: Date.parse("2026-12-09T20:00:00Z"),
    to: Date.parse("2026-12-10T02:00:00Z"),
  });
  assert.deepEqual(runs, [
    {
      id: 9,
      title: "Deploy prod release abc",
      createdAt: Date.parse("2026-12-10T01:50:00Z"),
      status: "in_progress",
      conclusion: null,
    },
  ]);
  assert.ok(
    seen.some((s) =>
      s.includes(
        `created=${encodeURIComponent("2026-12-09T20:00:00Z..2026-12-10T02:00:00Z")}`,
      ),
    ),
  );
  assert.deepEqual(await platform.runJobs(9), [
    { name: "bake", status: "completed", conclusion: "success" },
  ]);
  assert.deepEqual(await platform.closingPullRequests(12), [
    { number: 40, merged: true, mergeCommit: "d".repeat(40) },
    { number: 41, merged: false, mergeCommit: null },
  ]);
});

test("platform reader: GraphQL errors throw", async () => {
  const platform = createGitHubPlatform({
    repo: "o/r",
    token: "t",
    sleep: noSleep,
    fetchImpl: async () =>
      jsonResponse(200, {
        data: null,
        errors: [{ message: "Could not resolve" }],
      }),
  });
  await assert.rejects(() => platform.closingPullRequests(1), GitHubError);
});

test("the bootstrap's desk repo falls back to .env.local like the tools", () => {
  const dir = mkdtempSync(join(tmpdir(), "team-chat-desk-repo-"));
  try {
    const file = join(dir, ".env.local");
    writeFileSync(file, "DESK_REPO=example-org/file-desk\n");
    assert.equal(
      teamChatDeskRepo({ DS_PLATFORM_ENV_FILE: file }),
      "example-org/file-desk",
    );
    assert.equal(
      teamChatDeskRepo({ DS_PLATFORM_ENV_FILE: file, DESK_REPO: "o/env-desk" }),
      "o/env-desk",
    );
    assert.equal(
      teamChatDeskRepo({ DS_PLATFORM_ENV_FILE: join(dir, "absent") }),
      "doctor-school/ds-team-desk",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
