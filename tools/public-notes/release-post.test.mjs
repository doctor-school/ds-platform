// Synthetic PR bodies, shots and reviews only; Telegram is `FakeTelegram`,
// Mattermost and the step summary are recorded in memory (#4680).
import { test } from "node:test";
import assert from "node:assert/strict";

import { computePublicNoteDigest } from "../ci/public-note.mjs";
import { FakeTelegram } from "../team-chat/fakes.mjs";
import { TEXT_LIMIT, visibleLength } from "../team-chat/telegram-send.mjs";
import {
  HEADING,
  breakGlassVerdict,
  breakGlassViaGh,
  collectItems,
  composeMessages,
  heldNotice,
  parseArgs,
  planPost,
  runReleasePost,
} from "./release-post.mjs";

const SHA = "a".repeat(40);
const config = {
  botToken: "synthetic",
  chatId: "-1001",
  publicChannelId: "-1002",
};

const bodyWith = (note) =>
  `## Summary\n\nSynthetic change.\n\n## Public note (RU)\n\n${note}\n\n## Product note (RU)\n\nnone\n`;
const noteFor = (site, slug, text, before = false) =>
  `Сайт: ${site}\n${text}\npublic-shot: public-${slug}-after.png${before ? ` public-${slug}-before.png` : ""}`;

/** A synthetic released PR: body, heads, shots and a matching Mode (a) review. */
function makePr(n, note, { pass = true, reviewHead, shots } = {}) {
  const head = `${n}`.padStart(40, "b");
  const merge = `${n}`.padStart(40, "c");
  const body = bodyWith(note);
  const files = new Map();
  for (const m of note.matchAll(/public-[a-z0-9-]+\.png/g)) {
    files.set(
      `.github/ui-evidence/${n}/${m[0]}`,
      shots?.[m[0]] ?? Buffer.from(`png ${n} ${m[0]}`),
    );
  }
  const read = (path) => files.get(path) ?? null;
  const reviews = [];
  if (pass) {
    const d = computePublicNoteDigest({ body, prNumber: n, readShot: read });
    reviews.push({
      body: `## Mode (a) Review\n\nVERDICT: APPROVE\n\npublic-note: PASS sha256:${d.digest ?? "0".repeat(64)}\n`,
      commit_id: reviewHead ?? head,
      author_association: "MEMBER",
      submitted_at: "2026-12-10T10:00:00Z",
      state: "COMMENTED",
    });
  }
  return {
    pr: {
      number: n,
      body,
      headRefOid: head,
      state: "MERGED",
      mergeCommit: { oid: merge },
    },
    files,
    reviews,
    merge,
  };
}

/** Deps over a set of synthetic PRs; `overrides` replaces any seam. */
function deps(prs, overrides = {}) {
  const byNumber = new Map(prs.map((p) => [p.pr.number, p]));
  const saved = [];
  return {
    saved,
    deps: {
      resolvePrNumbers: () => prs.map((p) => p.pr.number),
      fetchPr: (n) => byNumber.get(n)?.pr ?? null,
      fetchReviews: (n) => byNumber.get(n)?.reviews ?? [],
      readShotAt: (path, ref) => {
        for (const p of byNumber.values())
          if (p.merge === ref) return p.files.get(path) ?? null;
        throw new Error(`unknown ref ${ref}`);
      },
      rebaseProbe: () => ({ accepted: false, reason: "not a rebase" }),
      saveShot: (pr, name) => {
        const path = `/tmp/shots/${pr}-${name}`;
        saved.push(path);
        return path;
      },
      ...overrides,
    },
  };
}

function runner(prs, { env = {}, overrides = {}, ...opts } = {}) {
  const telegram = new FakeTelegram();
  const notices = [];
  const summaries = [];
  const logs = [];
  const { deps: d } = deps(prs, overrides);
  const run = runReleasePost({
    sha: SHA,
    env: { PUBLIC_POSTS_ENABLED: "true", ...env },
    deps: {
      ...d,
      telegram,
      config,
      postNotice: async (text) => notices.push(text),
      writeSummary: (md) => summaries.push(md),
      log: (line) => logs.push(line),
      sleep: async () => {},
    },
    ...opts,
  });
  return { run, telegram, notices, summaries, logs };
}

// --- arguments ---------------------------------------------------------------

test("parseArgs reads sha, prs, dry-run and the break-glass deployment id", () => {
  assert.deepEqual(
    parseArgs([
      "--sha",
      SHA,
      "--prs",
      "12, 34 56",
      "--dry-run",
      "--deployment-id",
      "99",
    ]),
    { sha: SHA, prs: [12, 34, 56], dryRun: true, deploymentId: 99 },
  );
  assert.deepEqual(parseArgs(["--sha", SHA, "--prs", ""]), {
    sha: SHA,
    prs: null,
    dryRun: false,
    deploymentId: null,
  });
  assert.throws(() => parseArgs(["--sha", "nope"]), /--sha/);
  assert.throws(() => parseArgs(["--sha", SHA, "--prs", "x1"]), /--prs/);
  assert.throws(() => parseArgs(["--sha", SHA, "--bogus"]), /unknown/);
});

// --- composition -------------------------------------------------------------

const item = (pr, site, text, photos = []) => ({ pr, site, text, photos });

test("one post: the heading, items grouped by site, «оба» under both, photos once and before→after", () => {
  const { messages, tooLong } = composeMessages([
    item(1, "Витрина врача", "Курс стал короче.", [
      { name: "public-a-before.png", path: "/s/1-before" },
      { name: "public-a-after.png", path: "/s/1-after" },
    ]),
    item(2, "оба", "Вход стал быстрее.", [
      { name: "public-b-after.png", path: "/s/2-after" },
    ]),
    item(3, "Академия", "Каталог <новый> & удобный.", [
      { name: "public-c-after.png", path: "/s/3-after" },
    ]),
  ]);
  assert.deepEqual(tooLong, []);
  assert.equal(messages.length, 1);
  const [m] = messages;
  assert.equal(
    m.html,
    `<b>${HEADING}</b>\n\n<b>Академия</b>\n• Вход стал быстрее.\n• Каталог &lt;новый&gt; &amp; удобный.\n\n<b>Витрина врача</b>\n• Курс стал короче.\n• Вход стал быстрее.`,
  );
  assert.deepEqual(m.photos, [
    "/s/2-after",
    "/s/3-after",
    "/s/1-before",
    "/s/1-after",
  ]);
  // 4 photos, text under the caption limit → one media group with the caption.
  assert.deepEqual(
    planPost(messages).map((s) => [s.method, Boolean(s.caption)]),
    [["sendMediaGroup", true]],
  );
});

test("a post over the text limit splits at item boundaries, nothing truncated or dropped", () => {
  const long = "Очень длинное пояснение. ".repeat(40).trim(); // ~1000 chars
  const items = Array.from({ length: 9 }, (_, i) =>
    item(i + 1, i < 5 ? "Академия" : "Витрина врача", `${i + 1}: ${long}`, [
      { name: `public-x${i}-after.png`, path: `/s/${i}` },
    ]),
  );
  const { messages, tooLong } = composeMessages(items);
  assert.deepEqual(tooLong, []);
  assert.ok(messages.length > 1);
  for (const m of messages) assert.ok(visibleLength(m.html) <= TEXT_LIMIT);
  const all = messages.map((m) => m.html).join("\n");
  for (let i = 1; i <= 9; i += 1) assert.ok(all.includes(`• ${i}: ${long}`));
  assert.ok(messages[0].html.startsWith(`<b>${HEADING}</b>`));
  // A continuation re-opens its site, so every item still sits under its site.
  for (const m of messages.slice(1))
    assert.match(m.html, /^<b>(Академия|Витрина врача)<\/b>\n• /);
  // Each photo rides with the message carrying its item, once.
  assert.deepEqual(
    messages.flatMap((m) => m.photos),
    items.map((it) => it.photos[0].path),
  );
  // Long text → each message's text goes first, its photos follow.
  assert.equal(planPost(messages)[0].method, "sendMessage");
});

test("an item that cannot fit one message alone is held back, the rest still compose", () => {
  const { messages, tooLong } = composeMessages([
    item(1, "Академия", "x".repeat(TEXT_LIMIT)),
    item(2, "Академия", "Короткий пункт."),
  ]);
  assert.deepEqual(
    tooLong.map((t) => t.pr),
    [1],
  );
  assert.match(tooLong[0].reason, /4096/);
  assert.equal(messages.length, 1);
  assert.match(messages[0].html, /Короткий пункт/);
});

// --- the composer check (§5.2) ---------------------------------------------

test("collectItems publishes a note whose PASS line matches the body now and the shots at the merge SHA", () => {
  const a = makePr(10, noteFor("Академия", "cat", "Каталог открыт.", true));
  const none = makePr(11, "none");
  const absent = {
    ...makePr(12, "none"),
    pr: { ...makePr(12, "none").pr, body: "## Summary\n\nold PR" },
  };
  const { deps: d, saved } = deps([a, none, absent]);
  const { items, held } = collectItems({ prNumbers: [10, 11, 12], ...d });
  assert.deepEqual(held, []);
  assert.deepEqual(items, [
    {
      pr: 10,
      site: "Академия",
      text: "Каталог открыт.",
      photos: [
        {
          name: "public-cat-before.png",
          path: "/tmp/shots/10-public-cat-before.png",
        },
        {
          name: "public-cat-after.png",
          path: "/tmp/shots/10-public-cat-after.png",
        },
      ],
    },
  ]);
  assert.equal(saved.length, 2);
});

test("one bad note drops only its own item, with the reason", () => {
  const good = makePr(20, noteFor("оба", "ok", "Всё хорошо."));
  // Edited after the review: the body changed, the PASS line is stale.
  const edited = makePr(21, noteFor("Академия", "ed", "Было."));
  edited.pr = {
    ...edited.pr,
    body: bodyWith(noteFor("Академия", "ed", "Стало.")),
  };
  const unreviewed = makePr(22, noteFor("Академия", "nr", "Нет ревью."), {
    pass: false,
  });
  const malformed = makePr(
    23,
    "Сайт: Луна\nТекст.\npublic-shot: public-m-after.png",
  );
  const missing = makePr(24, noteFor("Академия", "ms", "Без снимка."));
  missing.files.clear();
  const unmerged = makePr(25, noteFor("Академия", "um", "Не влит."));
  unmerged.pr = { ...unmerged.pr, state: "OPEN", mergeCommit: null };
  const exploding = makePr(26, noteFor("Академия", "ex", "Сбой."));
  const { deps: d } = deps(
    [good, edited, unreviewed, malformed, missing, unmerged, exploding],
    {
      fetchReviews: (n) => {
        if (n === 26) throw new Error("gh api reviews failed: HTTP 502");
        return [good, edited, unreviewed, malformed, missing, unmerged].find(
          (p) => p.pr.number === n,
        ).reviews;
      },
    },
  );
  const { items, held } = collectItems({
    prNumbers: [20, 21, 22, 23, 24, 25, 26],
    ...d,
  });
  assert.deepEqual(
    items.map((i) => i.pr),
    [20],
  );
  const why = Object.fromEntries(held.map((h) => [h.pr, h.reason]));
  assert.deepEqual(Object.keys(why).map(Number), [21, 22, 23, 24, 25, 26]);
  assert.match(why[21], /digest mismatch/);
  assert.match(why[22], /no Mode \(a\) review/);
  assert.match(why[23], /Сайт/);
  // The composer reads shots at the merge commit, and the reason says so.
  assert.match(why[24], /does not exist at the merge commit [0-9a-f]{12}/);
  assert.doesNotMatch(why[24], /PR head/);
  assert.match(why[25], /not merged/);
  assert.match(why[26], /HTTP 502/);
});

test("an outside account's review with a matching PASS line holds the item back", () => {
  const p = makePr(35, noteFor("Академия", "st", "Чужое ревью."));
  p.reviews = p.reviews.map((rv) => ({ ...rv, author_association: "NONE" }));
  const { items, held } = collectItems({ prNumbers: [35], ...deps([p]).deps });
  assert.deepEqual(items, []);
  assert.match(held[0].reason, /no Mode \(a\) review/);
});

test("a PASS line on a pre-rebase head counts only when the rebase probe carries it", () => {
  const old = "d".repeat(40);
  const make = () =>
    makePr(30, noteFor("Академия", "rb", "Перебазировано."), {
      reviewHead: old,
    });
  const carried = make();
  const probes = [];
  const yes = deps([carried], {
    rebaseProbe: (approved, head) => {
      probes.push([approved, head]);
      return { accepted: true, reason: "pure rebase" };
    },
  });
  assert.deepEqual(
    collectItems({ prNumbers: [30], ...yes.deps }).items.map((i) => i.pr),
    [30],
  );
  assert.deepEqual(probes, [[old, carried.pr.headRefOid]]);
  const no = deps([make()]);
  const { held } = collectItems({ prNumbers: [30], ...no.deps });
  assert.match(held[0].reason, /not carried by a pure rebase/);
});

// --- the run -----------------------------------------------------------------

test("kill switch off: composes in dry run, sends nothing, writes the would-be post and held items to the summary", async () => {
  const good = makePr(40, noteFor("Академия", "k", "Видно в сводке.", true));
  const bad = makePr(41, noteFor("Академия", "b", "Без ревью."), {
    pass: false,
  });
  for (const enabled of [undefined, "false", "TRUE"]) {
    const r = runner([good, bad], { env: { PUBLIC_POSTS_ENABLED: enabled } });
    const res = await r.run;
    assert.equal(res.status, "dry-run");
    assert.deepEqual(r.telegram.calls, []);
    assert.deepEqual(r.notices, []);
    const md = r.summaries.join("\n");
    assert.match(md, /Видно в сводке\./);
    assert.match(md, /public-k-before\.png/);
    assert.match(md, /public-k-after\.png/);
    assert.match(md, /#41/);
    assert.match(md, /PUBLIC_POSTS_ENABLED/);
  }
});

test("the summary lists every released PR without a public note and its reason (#4802)", async () => {
  const reasoned = makePr(43, "none — внутренняя перестройка");
  const bare = makePr(44, "none");
  const absent = makePr(45, "none");
  absent.pr = { ...absent.pr, body: "## Summary\n\nPrivate detail." };
  const good = makePr(46, noteFor("Академия", "g", "Видно."));
  for (const prs of [
    [reasoned, bare, absent],
    [reasoned, bare, absent, good],
  ])
    for (const enabled of ["true", "false"]) {
      const r = runner(prs, { env: { PUBLIC_POSTS_ENABLED: enabled } });
      const res = await r.run;
      assert.deepEqual(res.held, []);
      assert.deepEqual(r.notices, []);
      const md = r.summaries.join("\n");
      assert.match(md, /#### Without a public note/);
      assert.match(md, /- #43 — внутренняя перестройка/);
      assert.match(md, /- #44 — `none` without a reason/);
      assert.match(md, /- #45 — no `## Public note \(RU\)` section/);
      assert.doesNotMatch(md, /- #46 —/);
      assert.doesNotMatch(md, /Private detail/);
    }
});

test("--dry-run with the switch on also sends nothing", async () => {
  const r = runner([makePr(42, noteFor("Академия", "d", "Пробный прогон."))], {
    dryRun: true,
  });
  assert.equal((await r.run).status, "dry-run");
  assert.deepEqual(r.telegram.calls, []);
});

test("switch on: posts once into the public channel, forwards it into the team chat, reports held items to Mattermost", async () => {
  const a = makePr(50, noteFor("Академия", "a", "Первый пункт.", true));
  const b = makePr(51, noteFor("Витрина врача", "b", "Второй пункт."));
  const bad = makePr(52, noteFor("Академия", "c", "Отложен."), { pass: false });
  const r = runner([a, b, bad]);
  const res = await r.run;
  assert.equal(res.status, "posted");
  const methods = r.telegram.calls.map((c) => [c.method, c.params.chat_id]);
  assert.deepEqual(methods, [
    ["sendMediaGroup", "-1002"],
    ["forwardMessages", "-1001"],
  ]);
  const fwd = r.telegram.calls[1].params;
  assert.equal(fwd.from_chat_id, "-1002");
  assert.deepEqual(fwd.message_ids, res.sent);
  assert.equal(res.sent.length, 3);
  assert.equal(r.notices.length, 1);
  assert.match(r.notices[0], /#52/);
  assert.match(r.notices[0], /no Mode \(a\) review/);
  assert.doesNotMatch(r.notices[0], /Отложен\./);
  assert.match(r.notices[0], /-f prs=52/);
});

test("no publishable item: no post, green; held items are still reported", async () => {
  const none = makePr(60, "none");
  const bad = makePr(61, noteFor("Академия", "z", "Отложен."), { pass: false });
  const r = runner([none, bad]);
  assert.equal((await r.run).status, "nothing");
  assert.deepEqual(r.telegram.calls, []);
  assert.equal(r.notices.length, 1);
  const quiet = runner([none]);
  assert.equal((await quiet.run).status, "nothing");
  assert.deepEqual(quiet.notices, []);
});

test("no range resolved: nothing posted, green", async () => {
  const r = runner([], { overrides: { resolvePrNumbers: () => null } });
  assert.equal((await r.run).status, "nothing");
  assert.deepEqual(r.telegram.calls, []);
});

test("--prs re-posts only the named items of the release", async () => {
  const a = makePr(70, noteFor("Академия", "a", "Уже опубликован."));
  const b = makePr(71, noteFor("Академия", "b", "Исправлен и опубликован."));
  const r = runner([a, b], { prs: [71, 999] });
  const res = await r.run;
  assert.equal(res.status, "posted");
  assert.deepEqual(res.items, [71]);
  assert.ok(r.logs.some((l) => /#999/.test(l) && /not in the release/.test(l)));
});

test("a Telegram failure is reported, never thrown; what reached the channel is still forwarded", async () => {
  const a = makePr(80, noteFor("Академия", "a", "x ".repeat(600).trim() + "."));
  const r = runner([a]);
  const err = new Error("telegram sendPhoto: 400 Bad Request");
  err.status = 400;
  r.telegram.failAt.set("sendPhoto", err);
  const res = await r.run;
  assert.equal(res.status, "failed");
  assert.match(res.error, /sendPhoto/);
  assert.deepEqual(
    r.telegram.calls.map((c) => c.method),
    ["sendMessage", "sendPhoto", "forwardMessages"],
  );
  assert.equal(r.telegram.calls[2].params.message_ids.length, 1);
});

test("a missing PUBLIC_CHANNEL_ID with the switch on fails green, nothing sent", async () => {
  const a = makePr(81, noteFor("Академия", "a", "Пункт."));
  const telegram = new FakeTelegram();
  const res = await runReleasePost({
    sha: SHA,
    env: { PUBLIC_POSTS_ENABLED: "true" },
    deps: {
      ...deps([a]).deps,
      telegram,
      config: { ...config, publicChannelId: "" },
      postNotice: async () => {},
      writeSummary: () => {},
      log: () => {},
    },
  });
  assert.equal(res.status, "failed");
  assert.match(res.error, /PUBLIC_CHANNEL_ID/);
  assert.deepEqual(telegram.calls, []);
});

test("heldNotice names PR numbers and reasons only", () => {
  const text = heldNotice({
    sha: SHA,
    held: [
      { pr: 1, reason: "digest mismatch" },
      { pr: 2, reason: "no Mode (a) review" },
    ],
  });
  assert.match(text, /aaaaaaaaaaaa/);
  assert.match(text, /#1 — digest mismatch/);
  assert.match(text, /#2 — no Mode \(a\) review/);
  assert.match(text, /-f prs=1,2/);
});

// --- break-glass (§5.4: 30 minutes, still the newest, a release record) -------

test("break-glass posts only when its Deployment is still the newest successful release record of a new SHA", () => {
  const dep = (id, sha, payload = { releaseTag: "release-x" }) => ({
    id,
    sha,
    payload,
  });
  // A Deployment's statuses as GitHub lists them: newest first.
  const st = (...states) => states.map((state) => ({ state }));
  const base = { deploymentId: 5, sha: SHA };
  assert.deepEqual(
    breakGlassVerdict({
      ...base,
      deployments: [dep(5, SHA), dep(4, "e".repeat(40))],
      statuses: { 5: st("success") },
    }),
    { post: true, reason: "the newest production Deployment, a release" },
  );
  const newer = breakGlassVerdict({
    ...base,
    deployments: [dep(6, "f".repeat(40)), dep(5, SHA)],
    statuses: { 5: st("success") },
  });
  assert.equal(newer.post, false);
  assert.match(newer.reason, /newer/);
  for (const kind of ["rollback", "redeploy"]) {
    const v = breakGlassVerdict({
      ...base,
      deployments: [dep(5, SHA, JSON.stringify({ kind }))],
      statuses: { 5: st("success") },
    });
    assert.equal(v.post, false);
    assert.match(v.reason, new RegExp(kind));
  }
  const notOk = breakGlassVerdict({
    ...base,
    deployments: [dep(5, SHA)],
    statuses: { 5: st("failure") },
  });
  assert.equal(notOk.post, false);
  // GitHub turns an earlier successful production Deployment `inactive` once a
  // newer one succeeds: its statuses read `inactive, success` (newest first).
  const again = breakGlassVerdict({
    ...base,
    deployments: [dep(5, SHA), dep(4, "e".repeat(40)), dep(3, SHA)],
    statuses: { 5: st("success"), 3: st("inactive", "success") },
  });
  assert.equal(again.post, false);
  assert.match(again.reason, /already/);
  // An earlier FAILED attempt at the same SHA announced nothing.
  assert.equal(
    breakGlassVerdict({
      ...base,
      deployments: [dep(5, SHA), dep(3, SHA)],
      statuses: { 5: st("success"), 3: st("failure", "in_progress") },
    }).post,
    true,
  );
});

test("break-glass reads every status of an earlier same-SHA Deployment, as GitHub returns them", () => {
  const other = "e".repeat(40);
  const deployments = [
    { id: 5, sha: SHA, payload: { releaseTag: "release-x" } },
    { id: 4, sha: other, payload: { releaseTag: "release-w" } },
    { id: 3, sha: SHA, payload: { releaseTag: "release-x" } },
  ];
  const statuses = {
    5: [{ id: 51, state: "success" }],
    4: [
      { id: 42, state: "inactive" },
      { id: 41, state: "success" },
    ],
    3: [
      { id: 32, state: "inactive" },
      { id: 31, state: "success" },
    ],
  };
  const calls = [];
  const ghJson = (args) => {
    const path = args[1];
    calls.push(path);
    if (path.startsWith("repos/{owner}/{repo}/deployments?"))
      return deployments;
    const id = Number(path.match(/deployments\/(\d+)\/statuses/)[1]);
    return statuses[id];
  };
  const v = breakGlassViaGh({ deploymentId: 5, ghJson });
  assert.equal(v.post, false);
  assert.match(v.reason, /already deployed successfully \(Deployment 3\)/);
  // Every status of each same-SHA record, not only the latest one.
  for (const id of [5, 3])
    assert.ok(
      calls.includes(
        `repos/{owner}/{repo}/deployments/${id}/statuses?per_page=100`,
      ),
    );
  assert.ok(!calls.some((c) => c.includes("deployments/4/")));
});

test("a break-glass run whose verdict is no posts nothing", async () => {
  const a = makePr(90, noteFor("Академия", "a", "Пункт."));
  const r = runner([a], {
    deploymentId: 5,
    overrides: {
      breakGlass: () => ({
        post: false,
        reason: "a newer production Deployment exists",
      }),
    },
  });
  const res = await r.run;
  assert.equal(res.status, "skipped");
  assert.deepEqual(r.telegram.calls, []);
});
