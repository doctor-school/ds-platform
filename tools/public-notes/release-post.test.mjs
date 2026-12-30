// Synthetic PR bodies, shots and reviews only; Telegram is `FakeTelegram`,
// Mattermost and the step summary are recorded in memory (#4680).
import { test } from "node:test";
import assert from "node:assert/strict";

import { computePublicNoteDigest } from "../ci/public-note.mjs";
import { TelegramError } from "../team-chat/clients.mjs";
import { FakeTelegram } from "../team-chat/fakes.mjs";
import { TEXT_LIMIT, planSend } from "../team-chat/telegram-send.mjs";
import {
  breakGlassVerdict,
  breakGlassViaGh,
  collectItems,
  composePosts,
  heldNotice,
  parseArgs,
  runReleasePost,
  unsentNotice,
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
  `Сайт: ${site}\nЗаголовок: Новое: ${slug}\n${text}\npublic-shot: public-${slug}-after.png${before ? ` public-${slug}-before.png` : ""}`;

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

function runner(
  prs,
  {
    env = {},
    overrides = {},
    channel = config,
    failAt = {},
    methods = {},
    ...opts
  } = {},
) {
  const telegram = Object.assign(new FakeTelegram(), methods);
  // Set before the run starts: its first call may come synchronously.
  for (const [method, err] of Object.entries(failAt))
    telegram.failAt.set(method, err);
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
      config: channel,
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

const item = (pr, site, headline, text, photos = []) => ({
  pr,
  site,
  headline,
  text,
  photos,
});
const FORBIDDEN = /обновлени[а-яё]* платформы|витрин[а-яё]* врача/i;

test("4938: one post per note, in the given order, each with its own headline and shots", () => {
  const { posts, tooLong } = composePosts([
    item(2, "Витрина врача", "Отзывы о курсах", "Курс можно оценить.", [
      { name: "public-a-before.png", path: "/s/2-before" },
      { name: "public-a-after.png", path: "/s/2-after" },
    ]),
    item(1, "Академия", "Каталог <новый>", "Поиск & фильтры рядом.", [
      { name: "public-c-after.png", path: "/s/1-after" },
    ]),
  ]);
  assert.deepEqual(tooLong, []);
  assert.deepEqual(posts, [
    {
      pr: 2,
      html: "<b>Отзывы о курсах</b>\n\nКурс можно оценить.\n\nРаботает на сайте для врачей.",
      photos: ["/s/2-before", "/s/2-after"],
    },
    {
      pr: 1,
      html: "<b>Каталог &lt;новый&gt;</b>\n\nПоиск &amp; фильтры рядом.\n\nРаботает в Академии.",
      photos: ["/s/1-after"],
    },
  ]);
  assert.deepEqual(
    posts.map((p) => planSend(p).map((s) => [s.method, Boolean(s.caption)])),
    [[["sendMediaGroup", true]], [["sendPhoto", true]]],
  );
});

test("4938: a note for both sites has its text exactly once and the closing line for both", () => {
  const text = "На карточках событий появилась метка.";
  const { posts } = composePosts([item(1, "оба", "Очно или онлайн", text)]);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].html.split(text).length - 1, 1);
  assert.equal(
    posts[0].html,
    `<b>Очно или онлайн</b>\n\n${text}\n\nРаботает и в Академии, и на сайте для врачей.`,
  );
});

test("4938: neither internal name stands in a composed post, whatever the site", () => {
  for (const site of ["Академия", "Витрина врача", "оба"]) {
    const { posts } = composePosts([item(1, site, "Новое", "Текст.")]);
    assert.doesNotMatch(posts[0].html, FORBIDDEN);
  }
});

test("a note that cannot fit one message is held back, the rest still compose", () => {
  const { posts, tooLong } = composePosts([
    item(1, "Академия", "Длинное", "x".repeat(TEXT_LIMIT)),
    item(2, "Академия", "Короткое", "Короткий пункт."),
  ]);
  assert.deepEqual(
    tooLong.map((t) => t.pr),
    [1],
  );
  assert.match(tooLong[0].reason, /4096/);
  assert.deepEqual(
    posts.map((p) => p.pr),
    [2],
  );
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
      headline: "Новое: cat",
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
    "Сайт: Луна\nЗаголовок: Новое\nТекст.\npublic-shot: public-m-after.png",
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

test("4938: a note without a headline (a PR merged before the rule) is held back and named, never posted", async () => {
  const old = makePr(
    27,
    "Сайт: оба\nТекст без заголовка.\npublic-shot: public-o-after.png",
  );
  // Reviewed under the old shape: its PASS line does not make it publishable.
  const good = makePr(28, noteFor("Академия", "ok", "Всё хорошо."));
  const r = runner([old, good]);
  const res = await r.run;
  assert.equal(res.status, "posted");
  assert.deepEqual(res.items, [28]);
  assert.equal(r.notices.length, 1);
  assert.match(r.notices[0], /#27 — .*Заголовок: /);
  assert.doesNotMatch(r.notices[0], /Текст без заголовка/);
  assert.match(r.notices[0], /-f prs=27`/);
  assert.equal(
    r.telegram.calls.filter((c) => c.method === "sendPhoto").length,
    1,
  );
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

test("4938: two notes give two posts, two shots and two forwards; held items go to Mattermost", async () => {
  const a = makePr(51, noteFor("Витрина врача", "a", "Первый пункт."));
  const b = makePr(50, noteFor("оба", "b", "Второй пункт."));
  const bad = makePr(52, noteFor("Академия", "c", "Отложен."), { pass: false });
  // The release range lists #51 first: it merged first.
  const r = runner([a, b, bad]);
  const res = await r.run;
  assert.equal(res.status, "posted");
  assert.deepEqual(res.items, [51, 50]);
  const { calls } = r.telegram;
  assert.deepEqual(
    calls.map((c) => [c.method, c.params.chat_id]),
    [
      ["sendPhoto", "-1002"],
      ["forwardMessages", "-1001"],
      ["sendPhoto", "-1002"],
      ["forwardMessages", "-1001"],
    ],
  );
  assert.match(calls[0].params.photo.path, /51-public-a-after/);
  assert.match(calls[2].params.photo.path, /50-public-b-after/);
  assert.match(calls[0].params.caption, /^<b>Новое: a<\/b>/);
  assert.match(calls[2].params.caption, /^<b>Новое: b<\/b>/);
  for (const c of [calls[0], calls[2]])
    assert.doesNotMatch(c.params.caption, FORBIDDEN);
  assert.equal(calls[1].params.from_chat_id, "-1002");
  assert.deepEqual(
    [...calls[1].params.message_ids, ...calls[3].params.message_ids],
    res.sent,
  );
  assert.equal(r.notices.length, 1);
  assert.match(r.notices[0], /#52/);
  assert.match(r.notices[0], /no Mode \(a\) review/);
  assert.doesNotMatch(r.notices[0], /Отложен\./);
  assert.match(r.notices[0], /-f prs=52/);
});

test("4938: a note with two after shots goes out as one post with both, in the note's order", async () => {
  const a = makePr(
    53,
    "Сайт: оба\nЗаголовок: Опросы\nОтветьте и посмотрите результаты.\npublic-shot: public-vote-after.png public-results-after.png",
  );
  const r = runner([a]);
  const res = await r.run;
  assert.equal(res.status, "posted");
  const [send, forward] = r.telegram.calls;
  assert.equal(send.method, "sendMediaGroup");
  assert.deepEqual(
    send.params.media.map((m) => m.media.path),
    [
      "/tmp/shots/53-public-vote-after.png",
      "/tmp/shots/53-public-results-after.png",
    ],
  );
  assert.equal(forward.params.message_ids.length, 2);
  assert.equal(r.telegram.calls.length, 2);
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

test("5266: a range that cannot be resolved posts nothing and names the command for later", async () => {
  const overrides = {
    resolvePrNumbers: async () => {
      throw new Error("the production Deployments could not be read: HTTP 502");
    },
  };
  const r = runner([], { overrides });
  const res = await r.run;
  assert.equal(res.status, "failed");
  assert.match(res.error, /HTTP 502/);
  assert.deepEqual(r.telegram.calls, []);
  assert.equal(r.notices.length, 1);
  assert.match(r.notices[0], /HTTP 502/);
  assert.ok(
    r.notices[0].includes(
      `\`gh workflow run release-public-post.yml -f sha=${SHA}\``,
    ),
  );
  assert.match(r.summaries.join(""), /HTTP 502/);

  // A dry run and the kill switch send no notice either.
  for (const quiet of [
    runner([], { overrides, dryRun: true }),
    runner([], { overrides, env: { PUBLIC_POSTS_ENABLED: "" } }),
  ]) {
    assert.equal((await quiet.run).status, "failed");
    assert.deepEqual(quiet.notices, []);
    assert.match(quiet.summaries.join(""), /HTTP 502/);
  }
});

test("5266: --prs of a run whose range cannot be resolved stay in the command", async () => {
  const r = runner([], {
    prs: [71, 72],
    overrides: {
      resolvePrNumbers: () => {
        throw new Error("HTTP 502");
      },
    },
  });
  await r.run;
  assert.match(r.notices[0], /-f prs=71,72`/);
});

test("5266: a break-glass check that cannot read the Deployments posts nothing and says so", async () => {
  const r = runner([], {
    deploymentId: 5,
    overrides: {
      breakGlass: async () => {
        throw new Error("HTTP 502");
      },
    },
  });
  assert.equal((await r.run).status, "failed");
  assert.deepEqual(r.telegram.calls, []);
  assert.equal(r.notices.length, 1);
  assert.match(r.notices[0], /HTTP 502/);
  assert.match(r.notices[0], /ещё не объявлен/);
});

test("5266: the log names the message ids of the forwarded copies", async () => {
  const a = makePr(56, noteFor("оба", "a", "Пункт."));
  const r = runner([a]);
  const res = await r.run;
  assert.ok(res.forwarded.length);
  const line = r.logs.find((l) => l.startsWith("#56 forwarded"));
  assert.ok(line?.includes(`[${res.forwarded.join(",")}]`), r.logs.join("\n"));
  assert.ok(!r.logs.join("\n").includes(config.chatId));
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

test("4938: a first send without an answer is not repeated, does not stop the second, and is reported", async () => {
  const a = makePr(80, noteFor("Академия", "a", "Первый."));
  const b = makePr(81, noteFor("оба", "b", "Второй."));
  const r = runner([a, b], {
    failAt: {
      sendPhoto: new TelegramError("sendPhoto", 0, "no answer (TimeoutError)"),
    },
  });
  const res = await r.run;
  assert.equal(res.status, "failed");
  assert.match(res.error, /#80/);
  assert.doesNotMatch(res.error, /#81/);
  assert.deepEqual(
    r.telegram.calls.map((c) => c.method),
    ["sendPhoto", "sendPhoto", "forwardMessages"],
  );
  assert.match(r.telegram.calls[1].params.caption, /Второй\./);
  assert.equal(r.notices.length, 1);
  assert.match(r.notices[0], /#80 — .*мог дойти.*перешлите/);
  assert.match(
    r.notices[0],
    new RegExp(
      `gh workflow run release-public-post\\.yml -f sha=${SHA} -f prs=80\``,
    ),
  );
  assert.doesNotMatch(r.notices[0], /81|Первый\./);
  assert.match(
    r.summaries.join("\n"),
    /#### Not posted or not forwarded[\s\S]*#80/,
  );
});

test("4938: a refused post is named as not in the channel, with its command", async () => {
  const a = makePr(82, noteFor("Академия", "a", "Первый."));
  const r = runner([a], {
    failAt: { sendPhoto: new TelegramError("sendPhoto", 400, "Bad Request") },
  });
  assert.equal((await r.run).status, "failed");
  assert.match(r.notices[0], /#82 — .*400/);
  assert.doesNotMatch(r.notices[0], /мог дойти/);
  assert.match(r.notices[0], /-f prs=82`/);
});

test("a post that reached the channel in part is forwarded as far as it went and its message ids are named", async () => {
  const a = makePr(83, noteFor("Академия", "a", "x ".repeat(600).trim() + "."));
  const r = runner([a], {
    failAt: { sendPhoto: new TelegramError("sendPhoto", 400, "Bad Request") },
  });
  const res = await r.run;
  assert.equal(res.status, "failed");
  assert.match(res.error, /sendPhoto/);
  assert.deepEqual(
    r.telegram.calls.map((c) => c.method),
    ["sendMessage", "sendPhoto", "forwardMessages"],
  );
  assert.deepEqual(r.telegram.calls[2].params.message_ids, res.sent);
  assert.match(
    r.notices[0],
    new RegExp(`#83 — .*частично.*${res.sent[0]}.*чата команды`),
  );
  assert.doesNotMatch(r.notices[0], /могли дойти/);
});

test("4938: a post whose photos got no answer says that they may be in the channel too", async () => {
  const a = makePr(89, noteFor("Академия", "a", "x ".repeat(600).trim() + "."));
  const r = runner([a], {
    failAt: { sendPhoto: new TelegramError("sendPhoto", 0, "no answer") },
  });
  await r.run;
  assert.match(r.notices[0], /#89 — .*частично.*фото тоже могли дойти/);
});

test("4938: an unexplained failure of the send is reported as one that may have arrived", async () => {
  const a = makePr(91, noteFor("Академия", "a", "Первый."));
  const r = runner([a], { methods: { sendPhoto: async () => null } });
  await r.run;
  assert.match(r.notices[0], /#91 — .*мог дойти/);
});

test("4938: a failed forward is reported without a command that would post twice", async () => {
  const a = makePr(84, noteFor("Академия", "a", "Первый."));
  const b = makePr(85, noteFor("Академия", "b", "Второй."));
  const r = runner([a, b], {
    failAt: {
      forwardMessages: new TelegramError(
        "forwardMessages",
        0,
        "no answer (TimeoutError)",
      ),
    },
  });
  const res = await r.run;
  assert.equal(res.status, "failed");
  assert.equal(res.sent.length, 2);
  assert.equal(res.forwarded.length, 1);
  assert.match(r.notices[0], /#84 — .*чат команды/);
  assert.doesNotMatch(r.notices[0], /gh workflow run|#85/);
});

test("4938: Mattermost down as well: still green, and the log names the PR", async () => {
  const a = makePr(86, noteFor("Академия", "a", "Первый."));
  const telegram = new FakeTelegram();
  telegram.failAt.set("sendPhoto", new TelegramError("sendPhoto", 0, "x"));
  const logs = [];
  const res = await runReleasePost({
    sha: SHA,
    env: { PUBLIC_POSTS_ENABLED: "true" },
    deps: {
      ...deps([a]).deps,
      telegram,
      config,
      postNotice: async () => {
        throw new Error("Mattermost 500");
      },
      writeSummary: () => {},
      log: (l) => logs.push(l),
    },
  });
  assert.equal(res.status, "failed");
  assert.ok(logs.some((l) => /#86/.test(l) && /not posted/.test(l)));
  assert.ok(logs.some((l) => /did not reach Mattermost/.test(l)));
});

test("a missing PUBLIC_CHANNEL_ID with the switch on fails green, nothing sent, every post reported", async () => {
  const a = makePr(87, noteFor("Академия", "a", "Пункт."));
  const b = makePr(88, noteFor("Академия", "b", "Пункт."));
  const r = runner([a, b], {
    channel: { ...config, publicChannelId: "" },
  });
  const res = await r.run;
  assert.equal(res.status, "failed");
  assert.match(res.error, /PUBLIC_CHANNEL_ID/);
  assert.deepEqual(r.telegram.calls, []);
  assert.match(r.notices[0], /#87[\s\S]*prs=87[\s\S]*#88[\s\S]*prs=88/);
});

test("unsentNotice is empty when every post went out and was forwarded", () => {
  assert.equal(unsentNotice({ sha: SHA, unsent: [], notForwarded: [] }), null);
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
