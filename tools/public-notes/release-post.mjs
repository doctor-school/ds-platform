#!/usr/bin/env node
// tools/public-notes/release-post.mjs — the public release posts (#4680; design
// apps/docs/content/specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md
// §5.2 «Composer check», §5.4, §5.5). Run by `.github/workflows/release-public-post.yml`.
//
// For a released SHA: the released PR set exactly as the Mattermost digest
// resolves it (`post-release-digest.mjs` `resolveReleaseRange`: from the previous
// announced release; + `release-notes.mjs` `releasedPrNumbers`); per PR whose
// public note is not `none`, the digest recomputed from the body now and the shots
// at the merge SHA must match the latest `public-note: PASS` line on the merged
// head or carried to it by a pure rebase (`mode-a-verdict.mjs`, the merge gate's
// own rule); one post per note (#4938), in the order of the release range, each
// sent into PUBLIC_CHANNEL_ID through `telegram-send.mjs` and forwarded into
// TEAM_CHAT_ID. A post that fails does not stop the next one and is never repeated
// by itself. Held-back items and posts that did not go out are reported to
// Mattermost.
//
// Non-fatal by contract (§5.4): the release outcome never depends on the post,
// so every failure is reported and the process exits 0. This repository's
// Actions logs are public: the log carries PR numbers, reasons and ids only;
// the composed text (public note content) goes to the step summary.
//
// Usage: node tools/public-notes/release-post.mjs --sha <sha> [--prs <n,…>] [--dry-run] [--deployment-id <id>]
// Env:   PUBLIC_POSTS_ENABLED (kill switch: anything but `true` = dry run),
//        TEAM_BOT_TOKEN, PUBLIC_CHANNEL_ID, TEAM_CHAT_ID, MATTERMOST_WEBHOOK_URL,
//        GH_TOKEN / GH_REPO, GITHUB_STEP_SUMMARY. See README.md.

import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  computePublicNoteDigest,
  parsePublicNote,
  readFileAtRef,
} from "../ci/public-note.mjs";
import {
  DEPLOYMENT_READ_RETRY,
  resolveReleaseRange,
} from "../ci/post-release-digest.mjs";
import {
  postToMattermost,
  releasedPrNumbers,
} from "../deploy/release-notes.mjs";
import {
  deploymentEverSucceeded,
  deploymentPayload,
} from "../deploy/deployment-record.mjs";
import {
  GH_MAX_BUFFER,
  checkRebaseEquivalence,
  classifyPublicNoteGate,
  flattenApiPages,
} from "../gh/mode-a-verdict.mjs";
import {
  createTelegramClient,
  loadConfig,
  realSleep,
  runIfMain,
  withRetry,
} from "../team-chat/clients.mjs";
import {
  SendError,
  TEXT_LIMIT,
  describePlan,
  escapeHtml,
  forwardSent,
  planSend,
  sendPlan,
  visibleLength,
} from "../team-chat/telegram-send.mjs";

/** The closing line of a post, from the note's `Сайт:` value (§5.4). */
const WHERE_IT_WORKS = {
  Академия: "Работает в Академии.",
  "Витрина врача": "Работает на сайте для врачей.",
  оба: "Работает и в Академии, и на сайте для врачей.",
};
const HEX_RE = /^[0-9a-f]{7,40}$/i;
const WORKFLOW = "release-public-post.yml";

function usage(message) {
  const err = new Error(
    `public-notes: ${message}\nusage: --sha <sha> [--prs <n,…>] [--dry-run] [--deployment-id <id>]`,
  );
  err.exitCode = 2;
  return err;
}

export function parseArgs(argv) {
  const out = { sha: null, prs: null, dryRun: false, deploymentId: null };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--sha") out.sha = argv[++i] ?? "";
    else if (flag === "--prs") {
      const raw = (argv[++i] ?? "").trim();
      if (raw === "") continue;
      const parts = raw.split(/[\s,]+/).filter(Boolean);
      if (parts.some((p) => !/^#?\d+$/.test(p)))
        throw usage("--prs takes PR numbers separated by commas or spaces");
      out.prs = parts.map((p) => Number(p.replace("#", "")));
    } else if (flag === "--dry-run") out.dryRun = true;
    else if (flag === "--deployment-id") {
      const raw = argv[++i] ?? "";
      if (!/^\d+$/.test(raw)) throw usage("--deployment-id takes a number");
      out.deploymentId = Number(raw);
    } else throw usage(`unknown argument ${flag}`);
  }
  if (!HEX_RE.test(out.sha ?? "")) throw usage("--sha needs a git SHA");
  return out;
}

// --- composition (pure) --------------------------------------------------------

/** The note's shots: a before shot ahead of its after shot, several after shots in the note's order (§5.4). */
export function orderShots(names) {
  return [...names].sort(
    (a, b) =>
      Number(a.endsWith("-after.png")) - Number(b.endsWith("-after.png")),
  );
}

/**
 * Compose the posts (§5.4), one per publishable item `{ pr, site, headline, text,
 * photos: [{ name, path }] }` in the order given: the bold headline, the text
 * once, the closing line of its site. `planSend` refuses text over Telegram's
 * limit and never splits, so an item that cannot fit one message is returned in
 * `tooLong` (held back), never truncated.
 *
 * @returns {{ posts: {pr: number, html: string, photos: string[]}[], tooLong: {pr: number, reason: string}[] }}
 */
export function composePosts(items, { limit = TEXT_LIMIT } = {}) {
  const posts = [];
  const tooLong = [];
  for (const it of items) {
    const html = `<b>${escapeHtml(it.headline)}</b>\n\n${escapeHtml(it.text)}\n\n${WHERE_IT_WORKS[it.site]}`;
    const length = visibleLength(html);
    if (length > limit)
      tooLong.push({
        pr: it.pr,
        reason: `the note does not fit one Telegram message (${length} characters with its headline and closing line, the limit is ${limit})`,
      });
    else posts.push({ pr: it.pr, html, photos: it.photos.map((p) => p.path) });
  }
  return { posts, tooLong };
}

const postCommand = (sha, prs) =>
  `\`gh workflow run ${WORKFLOW} -f sha=${sha}${prs ? ` -f prs=${prs}` : ""}\``;

/** The team's Mattermost notice: PR numbers and reasons, no note text (§5.4). */
export function heldNotice({ sha, held }) {
  const prs = held.map((h) => h.pr).join(",");
  return [
    `#### Публичные посты релиза \`${sha.slice(0, 12)}\`: пункты отложены`,
    ...held.map((h) => `- #${h.pr} — ${h.reason}`),
    "",
    `После исправления и нового \`public-note: PASS\`: ${postCommand(sha, prs)}`,
  ].join("\n");
}

/**
 * The notice of a release whose posts could not be started: the Deployments were
 * not read or a commit of the range is missing (§5.4 «Range»). The command posts by
 * hand, past the break-glass check, so after an unread check it asks to look first.
 */
export function notStartedNotice({ sha, prs, reason, breakGlass }) {
  return [
    `#### Публичные посты релиза \`${sha.slice(0, 12)}\`: ничего не отправлено`,
    `- ${reason}`,
    "",
    `${breakGlass ? "Если этот релиз работает на проде и ещё не объявлен, отправить" : "Отправить"} позже: ${postCommand(sha, prs?.join(","))}`,
  ].join("\n");
}

/**
 * How a post failed: `partial` — some of its messages are in the channel;
 * `unanswered` — Telegram gave no definite answer (no reply, a server error, an
 * unreadable reply, an unexplained error), so it may be there; `refused` — it is
 * not there. `mayHaveMore`: the step after the known messages was unanswered.
 */
function unsentKind(err) {
  const known = err instanceof SendError;
  const status = err?.cause?.status;
  const unanswered =
    !known || (typeof status === "number" && !(status >= 400 && status < 500));
  if (known && err.sent.length)
    return { kind: "partial", mayHaveMore: unanswered };
  return { kind: unanswered ? "unanswered" : "refused" };
}

/** One line per post that is not (wholly) out: PR, what is known, its command. */
function unsentLines({ sha, unsent, notForwarded }) {
  const what = {
    refused: () => "не опубликован",
    unanswered: () =>
      "Telegram не ответил, пост мог дойти: проверьте канал. Если он там, перешлите его в чат команды вручную; отправляйте, только если его нет",
    partial: (u) =>
      `опубликован частично: сначала удалите сообщения ${u.messageIds.join(", ")} из канала и их копии из чата команды${u.mayHaveMore ? "; фото тоже могли дойти: проверьте канал" : ""}`,
  };
  return [
    ...unsent.map(
      (u) =>
        `- #${u.pr} — ${what[u.kind](u)} (${u.reason}). Отправить: ${postCommand(sha, u.pr)}`,
    ),
    ...notForwarded.map(
      (f) =>
        `- #${f.pr} — опубликован в канале, пересылка в чат команды не подтверждена (${f.reason}). Второй раз не публикуйте: перешлите пост из канала вручную`,
    ),
  ];
}

/**
 * The Mattermost notice of the posts that did not go out or were not forwarded
 * (§5.4, #4938), null when there are none. Each unsent post has a command of its
 * own: one that may have arrived must not be repeated together with the rest.
 */
export function unsentNotice({ sha, unsent, notForwarded }) {
  const lines = unsentLines({ sha, unsent, notForwarded });
  if (!lines.length) return null;
  return [
    `#### Публичные посты релиза \`${sha.slice(0, 12)}\`: отправлены не все`,
    ...lines,
  ].join("\n");
}

/**
 * The break-glass rule (§5.4, the §4.7 30-minute rule): after the wait, post only
 * when this production Deployment is still the newest, is a release record (a
 * rollback or redeploy record carries `payload.kind`), still reads `success`,
 * and no earlier Deployment of the same SHA ever succeeded (that release was
 * announced then; GitHub has since turned it `inactive`, which still counts —
 * `deploymentEverSucceeded`). `deployments` newest first; `statuses` = each
 * Deployment's full status list by id, newest first, as GitHub returns it.
 */
export function breakGlassVerdict({ deploymentId, deployments, statuses }) {
  const no = (reason) => ({ post: false, reason });
  const self = deployments.find((d) => d.id === deploymentId);
  if (!self)
    return no(
      `Deployment ${deploymentId} is not among the production Deployments`,
    );
  if (deployments[0]?.id !== deploymentId)
    return no(
      `a newer production Deployment (${deployments[0]?.id}) exists — this one is no longer live`,
    );
  const { kind } = deploymentPayload(self);
  if (kind) return no(`a ${kind} record ships no new release`);
  const latest = statuses[deploymentId]?.[0]?.state;
  if (latest !== "success")
    return no(`its latest status is ${latest ?? "unknown"}, not success`);
  const earlier = deployments.find(
    (d) =>
      d.id !== deploymentId &&
      d.sha === self.sha &&
      deploymentEverSucceeded(statuses[d.id]),
  );
  if (earlier)
    return no(
      `this SHA was already deployed successfully (Deployment ${earlier.id}); its release was announced then`,
    );
  return { post: true, reason: "the newest production Deployment, a release" };
}

/**
 * The break-glass verdict read from GitHub: the production Deployments (newest
 * first) and, for this Deployment and every other one of its SHA, the full status
 * list — the latest status alone would read an earlier, since superseded success
 * as `inactive` and announce the release a second time.
 *
 * @param {{deploymentId: number, ghJson: (args: string[], what: string) => any}} args
 */
export function breakGlassViaGh({ deploymentId, ghJson }) {
  const deployments = ghJson(
    [
      "api",
      "repos/{owner}/{repo}/deployments?environment=production&per_page=100",
    ],
    "api deployments",
  );
  const self = deployments.find((d) => d.id === deploymentId);
  const ids = [
    deploymentId,
    ...deployments
      .filter((d) => d.id !== deploymentId && d.sha === self?.sha)
      .map((d) => d.id),
  ];
  const statuses = {};
  for (const id of ids)
    statuses[id] = ghJson(
      ["api", `repos/{owner}/{repo}/deployments/${id}/statuses?per_page=100`],
      `api statuses of Deployment ${id}`,
    );
  return breakGlassVerdict({ deploymentId, deployments, statuses });
}

// --- the composer check (§5.2) ---------------------------------------------------

/**
 * Every released PR whose public note is not `none`, checked one by one: a PR
 * failing any step is held back with its reason and the rest go on. The PRs with
 * no note are listed with what their body says about it (#4802).
 *
 * @returns {{ items: {pr, site, headline, text, photos}[], held: {pr, reason}[], without: {pr, reason}[] }}
 */
export function collectItems({
  prNumbers,
  fetchPr,
  fetchReviews,
  readShotAt,
  rebaseProbe,
  saveShot,
}) {
  const items = [];
  const held = [];
  const without = [];
  for (const n of prNumbers) {
    try {
      const pr = fetchPr(n);
      // Not a PR (an Issue reference in a subject): the digest skips it too.
      if (!pr) continue;
      const body = pr.body ?? "";
      const parsed = parsePublicNote(body);
      if (parsed.kind === "absent" || parsed.kind === "none") {
        without.push({
          pr: n,
          reason:
            parsed.kind === "absent"
              ? "no `## Public note (RU)` section"
              : (parsed.reason ?? "`none` without a reason"),
        });
        continue;
      }
      const mergeSha = pr.mergeCommit?.oid;
      if (pr.state !== "MERGED" || !mergeSha) {
        held.push({ pr: n, reason: "the PR is not merged" });
        continue;
      }
      const bytes = new Map();
      const note = computePublicNoteDigest({
        body,
        prNumber: n,
        at: `the merge commit ${mergeSha.slice(0, 12)}`,
        readShot: (path) => {
          const b = readShotAt(path, mergeSha);
          if (b) bytes.set(path, b);
          return b;
        },
      });
      if (note.kind !== "note") {
        held.push({ pr: n, reason: note.reason });
        continue;
      }
      const gate = classifyPublicNoteGate(
        note,
        fetchReviews(n),
        pr.headRefOid,
        [],
        (approved) => rebaseProbe(approved, pr.headRefOid),
      );
      if (!gate.ok) {
        held.push({ pr: n, reason: gate.reason });
        continue;
      }
      items.push({
        pr: n,
        site: parsed.site,
        headline: parsed.headline,
        text: parsed.copy,
        photos: orderShots(parsed.shots).map((name) => ({
          name,
          path: saveShot(
            n,
            name,
            bytes.get(`.github/ui-evidence/${n}/${name}`),
          ),
        })),
      });
    } catch (err) {
      held.push({ pr: n, reason: err?.message ?? String(err) });
    }
  }
  return { items, held, without };
}

// --- the run -------------------------------------------------------------------

function summaryMarkdown({
  sha,
  mode,
  posts,
  items,
  held,
  without,
  unsent = [],
  notForwarded = [],
}) {
  const out = [`### Public release posts — \`${sha.slice(0, 12)}\``, "", mode];
  if (!posts.length) out.push("", "No publishable item — no post.");
  posts.forEach((p, i) => {
    out.push(
      "",
      `#### Post ${i + 1} — #${p.pr}`,
      "",
      `Calls: ${describePlan(planSend(p)).join(", ")}`,
      "",
      "````html",
      p.html,
      "````",
    );
    const shots = items.find((it) => it.pr === p.pr).photos;
    if (shots.length)
      out.push("", `Shots: ${shots.map((s) => `\`${s.name}\``).join(", ")}`);
  });
  const failed = unsentLines({ sha, unsent, notForwarded });
  if (failed.length)
    out.push("", "#### Not posted or not forwarded", ...failed);
  if (held.length)
    out.push(
      "",
      "#### Held back",
      ...held.map((h) => `- #${h.pr} — ${h.reason}`),
    );
  if (without.length)
    out.push(
      "",
      "#### Without a public note",
      ...without.map((w) => `- #${w.pr} — ${w.reason}`),
    );
  return `${out.join("\n")}\n`;
}

/**
 * Sends each post into the channel and forwards what arrived into the team chat,
 * one after another: a failure is recorded with its PR and the next post still
 * goes out. A post is tried once (`sendPlan` repeats only a 429 refusal): one
 * without an answer may have arrived, and a repeat would publish it twice. Fills
 * `result.sent` / `result.forwarded` with the message ids.
 */
async function sendPosts({ posts, deps, result, log }) {
  const unsent = [];
  const notForwarded = [];
  let config;
  let telegram;
  try {
    config = deps.config ?? deps.loadConfig();
    if (!/^-\d+$/.test(String(config.publicChannelId ?? "")))
      throw new Error("PUBLIC_CHANNEL_ID is not a channel id like -100…");
    telegram = deps.telegram ?? deps.createTelegram(config);
  } catch (err) {
    const reason = err?.message ?? String(err);
    for (const p of posts) {
      log(`#${p.pr} not posted: ${reason}`);
      unsent.push({ pr: p.pr, kind: "refused", reason });
    }
    return { unsent, notForwarded };
  }
  const sleep = deps.sleep ?? realSleep;
  for (const post of posts) {
    let ids;
    try {
      ids = await sendPlan(telegram, planSend(post), {
        chatId: config.publicChannelId,
        config,
        sleep,
      });
      log(`#${post.pr} posted: message(s) [${ids.join(",")}].`);
    } catch (err) {
      ids = err instanceof SendError ? err.sent : [];
      const how = unsentKind(err);
      const reason = err?.message ?? String(err);
      log(`#${post.pr} not posted (${how.kind}): ${reason}`);
      unsent.push({ pr: post.pr, ...how, reason, messageIds: ids });
    }
    result.sent.push(...ids);
    if (!ids.length) continue;
    try {
      const copies = await forwardSent(telegram, {
        fromChatId: config.publicChannelId,
        toChatId: config.chatId,
        messageIds: ids,
        config,
        sleep,
      });
      result.forwarded.push(...copies);
      log(`#${post.pr} forwarded: message(s) [${copies.join(",")}].`);
    } catch (err) {
      const reason = err?.message ?? String(err);
      const copies = err instanceof SendError ? err.sent : [];
      result.forwarded.push(...copies);
      log(
        `#${post.pr} not forwarded: ${reason}${copies.length ? `; copies already there: [${copies.join(",")}]` : ""}`,
      );
      // A post out only in part is already reported, and is to be replaced.
      if (!unsent.some((u) => u.pr === post.pr))
        notForwarded.push({ pr: post.pr, reason });
    }
  }
  return { unsent, notForwarded };
}

/**
 * The posts of one release. Every outcome resolves (never throws):
 * `skipped` (break-glass verdict no), `nothing` (an empty range / no publishable
 * item), `dry-run`, `posted`, `failed` (a post is not out or not forwarded, or the
 * run broke; reported, green).
 */
export async function runReleasePost({
  sha,
  prs = null,
  dryRun = false,
  deploymentId = null,
  env = process.env,
  deps,
}) {
  const log = deps.log ?? ((l) => process.stdout.write(`[public-post] ${l}\n`));
  const result = {
    status: "nothing",
    sent: [],
    forwarded: [],
    held: [],
    items: [],
  };
  const enabled = env.PUBLIC_POSTS_ENABLED === "true";
  const notify = async (text) => {
    try {
      await deps.postNotice(text);
    } catch (err) {
      log(`⚠ the notice did not reach Mattermost: ${err?.message ?? err}`);
    }
  };
  try {
    let all;
    let breakGlass = deploymentId !== null;
    try {
      if (breakGlass) {
        const v = await deps.breakGlass(deploymentId, sha);
        log(`break-glass Deployment ${deploymentId}: ${v.reason}`);
        if (!v.post) return { ...result, status: "skipped" };
        breakGlass = false;
      }
      all = await deps.resolvePrNumbers(sha);
    } catch (err) {
      const reason = err?.message ?? String(err);
      const notice = notStartedNotice({ sha, prs, reason, breakGlass });
      if (enabled && !dryRun) await notify(notice);
      deps.writeSummary(`${notice}\n`);
      throw err;
    }
    if (all === null) {
      log(
        `the range of ${sha.slice(0, 12)} is empty — nothing to post (green).`,
      );
      return result;
    }
    let prNumbers = all;
    if (prs) {
      for (const n of prs.filter((p) => !all.includes(p)))
        log(`#${n} is not in the release ${sha.slice(0, 12)} — ignored.`);
      prNumbers = all.filter((n) => prs.includes(n));
    }
    const { items, held, without } = collectItems({ prNumbers, ...deps });
    const { posts, tooLong } = composePosts(items);
    result.held = [...held, ...tooLong].sort((a, b) => a.pr - b.pr);
    result.items = posts.map((p) => p.pr);
    for (const h of result.held) log(`held back #${h.pr}: ${h.reason}`);
    log(
      `release ${sha.slice(0, 12)}: ${prNumbers.length} PR(s), ${posts.length} publishable, ${result.held.length} held back.`,
    );

    const summary = { sha, posts, items, held: result.held, without };
    if (!enabled || dryRun) {
      const mode = enabled
        ? "Dry run (`--dry-run`) — nothing was sent."
        : "Dry run: the repository variable `PUBLIC_POSTS_ENABLED` is not `true` — nothing was sent.";
      deps.writeSummary(summaryMarkdown({ ...summary, mode }));
      const calls = posts.map(
        (p) => `#${p.pr} ${describePlan(planSend(p)).join(", ")}`,
      );
      log(`dry run — ${calls.join("; ") || "no post"}; nothing sent.`);
      return { ...result, status: posts.length ? "dry-run" : "nothing" };
    }

    if (result.held.length)
      await notify(heldNotice({ sha, held: result.held }));
    if (!posts.length) {
      deps.writeSummary(summaryMarkdown({ ...summary, mode: "No post." }));
      return result;
    }

    const { unsent, notForwarded } = await sendPosts({
      posts,
      deps,
      result,
      log,
    });
    const failed = [...unsent, ...notForwarded];
    const notice = unsentNotice({ sha, unsent, notForwarded });
    if (notice) await notify(notice);
    deps.writeSummary(
      summaryMarkdown({
        ...summary,
        mode: failed.length
          ? "Not every post went out — see «Not posted or not forwarded»."
          : "Sent to the public channel and forwarded into the team chat.",
        unsent,
        notForwarded,
      }),
    );
    if (failed.length)
      throw new Error(failed.map((f) => `#${f.pr}: ${f.reason}`).join("; "));
    return { ...result, status: "posted" };
  } catch (err) {
    const error = err?.message ?? String(err);
    log(`⚠ the public post failed (the release is unaffected): ${error}`);
    return { ...result, status: "failed", error };
  }
}

// --- I/O seams -----------------------------------------------------------------

function gh(args) {
  return spawnSync("gh", args, {
    encoding: "utf8",
    maxBuffer: GH_MAX_BUFFER,
    timeout: 60_000,
  });
}

/** Why a `gh` call failed, in one line: the notices and the log carry it. */
const failure = (res) =>
  res.error?.message ?? (res.stderr ?? "").trim().split(/\r?\n/)[0];

function ghJson(args, what) {
  const res = gh(args);
  if (res.error || res.status !== 0)
    throw new Error(`gh ${what} failed: ${failure(res)}`);
  return JSON.parse(res.stdout);
}

/**
 * The released PRs of `sha`, as the Mattermost digest resolves them. Null when the
 * range is empty (the first commit itself). Throws without a range.
 */
async function resolvePrNumbers(sha) {
  const { prevSha, newSha } = await resolveReleaseRange({ sha });
  process.stdout.write(
    `[public-post] release range ${prevSha.slice(0, 12)}..${newSha.slice(0, 12)}\n`,
  );
  if (prevSha === newSha) return null;
  const prNumbers = releasedPrNumbers({ prevSha, newSha });
  if (prNumbers === null)
    throw new Error(
      `git cherry could not compare ${prevSha.slice(0, 12)} with ${newSha.slice(0, 12)}`,
    );
  return prNumbers;
}

function realDeps(env) {
  const shotDir = mkdtempSync(
    join(env.RUNNER_TEMP || tmpdir(), "public-post-"),
  );
  return {
    resolvePrNumbers,
    fetchPr: (n) => {
      const res = gh([
        "pr",
        "view",
        String(n),
        "--json",
        "number,body,headRefOid,state,mergeCommit",
      ]);
      if (!res.error && res.status === 0) return JSON.parse(res.stdout);
      // A `(#N)` naming an Issue is not a PR: skipped, as the digest skips it.
      // Any other failure holds the item back with its reason, never silently.
      if (/Could not resolve to a PullRequest/i.test(res.stderr ?? ""))
        return null;
      throw new Error(`gh pr view ${n} failed: ${failure(res)}`);
    },
    fetchReviews: (n) =>
      flattenApiPages(
        ghJson(
          [
            "api",
            `repos/{owner}/{repo}/pulls/${n}/reviews?per_page=100`,
            "--paginate",
            "--slurp",
          ],
          `api reviews of #${n}`,
        ),
      ),
    readShotAt: (path, ref) => readFileAtRef(path, ref),
    rebaseProbe: (approved, head) => checkRebaseEquivalence(approved, head),
    saveShot: (pr, name, bytes) => {
      const dir = join(shotDir, String(pr));
      mkdirSync(dir, { recursive: true });
      const path = join(dir, name);
      writeFileSync(path, bytes);
      return path;
    },
    loadConfig: () => loadConfig({ env, need: ["telegram", "chat"] }),
    createTelegram: (config) =>
      createTelegramClient({ token: config.botToken }),
    postNotice: async (text) => {
      if (!env.MATTERMOST_WEBHOOK_URL) {
        process.stdout.write(
          "[public-post] MATTERMOST_WEBHOOK_URL is not set — the notice is in the job summary only.\n",
        );
        return;
      }
      await postToMattermost({ webhook: env.MATTERMOST_WEBHOOK_URL, text });
    },
    writeSummary: (md) => {
      if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, md);
      else process.stdout.write(md);
    },
    breakGlass: (deploymentId) =>
      withRetry(
        async () => breakGlassViaGh({ deploymentId, ghJson }),
        DEPLOYMENT_READ_RETRY,
      ),
  };
}

runIfMain(import.meta.url, async (argv) => {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    process.stdout.write(`::warning::${err.message.split("\n")[0]}\n`);
    return 0;
  }
  let res;
  try {
    res = await runReleasePost({
      ...args,
      env: process.env,
      deps: realDeps(process.env),
    });
  } catch (err) {
    res = { status: "failed", error: err?.message ?? String(err) };
  }
  if (res.status === "failed")
    process.stdout.write(
      `::warning::public release posts failed: ${res.error}\n`,
    );
  // Green whatever happened: the release never depends on the post (§5.4).
  return 0;
});
