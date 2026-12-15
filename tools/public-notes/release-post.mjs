#!/usr/bin/env node
// tools/public-notes/release-post.mjs — the public release post (#4680; design
// apps/docs/content/specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md
// §5.2 «Composer check», §5.4, §5.5). Run by `.github/workflows/release-public-post.yml`.
//
// For a released SHA: the released PR set exactly as the Mattermost digest
// resolves it (`post-release-digest.mjs` anchors + `release-notes.mjs`
// `releasedPrNumbers`); per PR whose public note is not `none`, the digest
// recomputed from the body now and the shots at the merge SHA must match the
// latest `public-note: PASS` line on the merged head or carried to it by a pure
// rebase (`mode-a-verdict.mjs`, the merge gate's own rule); one post composed,
// sent into PUBLIC_CHANNEL_ID through `telegram-send.mjs` and forwarded into
// TEAM_CHAT_ID. Held-back items go to Mattermost as one notice.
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
  fetchPrevShaInputs,
  resolvePrevSha,
} from "../ci/post-release-digest.mjs";
import {
  postToMattermost,
  releasedPrNumbers,
} from "../deploy/release-notes.mjs";
import { deploymentEverSucceeded } from "../deploy/deployment-record.mjs";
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

export const HEADING = "Обновление платформы";
/** Site groups in post order; a note for «оба» is listed under both (§5.4). */
const SITES = ["Академия", "Витрина врача"];
const BOTH = "оба";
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

/** The user-facing sentences of a parsed note: between `Сайт:` and `public-shot:`. */
function noteText(section) {
  return section
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(1, -1)
    .join(" ");
}

/** The note's shots with a before shot ahead of its after shot (an adjacent pair, §5.4). */
function orderShots(names) {
  return [...names].sort(
    (a, b) =>
      Number(a.endsWith("-after.png")) - Number(b.endsWith("-after.png")),
  );
}

/**
 * Compose the post (§5.4) from publishable items `{ pr, site, text, photos:
 * [{ name, path }] }`: the heading, items grouped by site, «оба» under both, and
 * each item's photos once, with the message that first lists it. `planSend`
 * refuses text over Telegram's limit and never splits, so when the items do not
 * fit one message the post continues in the next message at an item boundary —
 * a continuation re-opens its site heading. An item that cannot fit a message
 * even alone is returned in `tooLong` (held back), never truncated.
 *
 * @returns {{ messages: {html: string, photos: string[], prs: number[]}[], tooLong: {pr: number, reason: string}[] }}
 */
export function composeMessages(items, { limit = TEXT_LIMIT } = {}) {
  const head = `<b>${HEADING}</b>\n\n`;
  const tooLong = [];
  const fits = items.filter((it) => {
    const worst = Math.max(
      ...SITES.map((s) =>
        visibleLength(`${head}<b>${s}</b>\n• ${escapeHtml(it.text)}`),
      ),
    );
    if (worst <= limit) return true;
    tooLong.push({
      pr: it.pr,
      reason: `the note does not fit one Telegram message (${worst} characters with its headings, the limit is ${limit})`,
    });
    return false;
  });

  const messages = [];
  const photographed = new Set();
  let cur = null;
  let curSite = null;
  for (const site of SITES) {
    for (const it of fits.filter((i) => i.site === site || i.site === BOTH)) {
      const line = `• ${escapeHtml(it.text)}`;
      if (cur) {
        const add =
          site === curSite ? `\n${line}` : `\n\n<b>${site}</b>\n${line}`;
        if (visibleLength(cur.html + add) <= limit) cur.html += add;
        else cur = null;
      }
      if (!cur) {
        cur = {
          html: `${messages.length === 0 ? head : ""}<b>${site}</b>\n${line}`,
          photos: [],
          prs: [],
        };
        messages.push(cur);
      }
      curSite = site;
      cur.prs.push(it.pr);
      if (!photographed.has(it.pr)) {
        photographed.add(it.pr);
        cur.photos.push(...it.photos.map((p) => p.path));
      }
    }
  }
  return { messages, tooLong };
}

/** The Bot API calls of the whole post, message after message (`planSend` rules). */
export function planPost(messages) {
  return messages.flatMap((m) => planSend({ html: m.html, photos: m.photos }));
}

/** The team's Mattermost notice: PR numbers and reasons, no note text (§5.4). */
export function heldNotice({ sha, held }) {
  const prs = held.map((h) => h.pr).join(",");
  return [
    `#### Публичный пост релиза \`${sha.slice(0, 12)}\`: пункты отложены`,
    ...held.map((h) => `- #${h.pr} — ${h.reason}`),
    "",
    `После исправления и нового \`public-note: PASS\`: \`gh workflow run ${WORKFLOW} -f sha=${sha} -f prs=${prs}\``,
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
  let payload = self.payload;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch {
      payload = {};
    }
  }
  if (payload?.kind) return no(`a ${payload.kind} record ships no new release`);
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
 * @returns {{ items: {pr, site, text, photos}[], held: {pr, reason}[], without: {pr, reason}[] }}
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
        text: noteText(parsed.text),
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

function summaryMarkdown({ sha, mode, messages, items, held, without, plan }) {
  const out = [`### Public release post — \`${sha.slice(0, 12)}\``, "", mode];
  if (messages.length) {
    out.push("", `Calls: ${describePlan(plan).join(", ")}`);
    messages.forEach((m, i) => {
      out.push("", `#### Message ${i + 1}`, "", "````html", m.html, "````");
      const shots = items
        .filter((it) => m.photos.includes(it.photos[0]?.path))
        .flatMap((it) => it.photos.map((p) => `#${it.pr} \`${p.name}\``));
      if (shots.length) out.push("", `Shots: ${shots.join(", ")}`);
    });
  } else out.push("", "No publishable item — no post.");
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
 * One release post. Every outcome resolves (never throws):
 * `skipped` (break-glass verdict no), `nothing` (no range / no publishable
 * item), `dry-run`, `posted`, `failed` (reported, green).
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
  try {
    if (deploymentId !== null) {
      const v = deps.breakGlass(deploymentId, sha);
      log(`break-glass Deployment ${deploymentId}: ${v.reason}`);
      if (!v.post) return { ...result, status: "skipped" };
    }
    const all = deps.resolvePrNumbers(sha);
    if (all === null) {
      log(
        `no release range for ${sha.slice(0, 12)} — nothing to post (green).`,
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
    const { messages, tooLong } = composeMessages(items);
    result.held = [...held, ...tooLong].sort((a, b) => a.pr - b.pr);
    const posted = items.filter((it) => !tooLong.some((t) => t.pr === it.pr));
    result.items = posted.map((it) => it.pr);
    for (const h of result.held) log(`held back #${h.pr}: ${h.reason}`);
    log(
      `release ${sha.slice(0, 12)}: ${prNumbers.length} PR(s), ${posted.length} publishable, ${result.held.length} held back.`,
    );

    const enabled = env.PUBLIC_POSTS_ENABLED === "true";
    const plan = messages.length ? planPost(messages) : [];
    const mode = !enabled
      ? "Dry run: the repository variable `PUBLIC_POSTS_ENABLED` is not `true` — nothing was sent."
      : dryRun
        ? "Dry run (`--dry-run`) — nothing was sent."
        : "Sent to the public channel and forwarded into the team chat.";
    if (!enabled || dryRun) {
      deps.writeSummary(
        summaryMarkdown({
          sha,
          mode,
          messages,
          items: posted,
          held: result.held,
          without,
          plan,
        }),
      );
      log(
        `dry run — ${describePlan(plan).join(", ") || "no post"}; nothing sent.`,
      );
      return { ...result, status: messages.length ? "dry-run" : "nothing" };
    }

    if (result.held.length) {
      try {
        await deps.postNotice(heldNotice({ sha, held: result.held }));
      } catch (err) {
        log(
          `⚠ the held-back notice did not reach Mattermost: ${err?.message ?? err}`,
        );
      }
    }
    if (!messages.length) {
      deps.writeSummary(
        summaryMarkdown({
          sha,
          mode: "No post.",
          messages,
          items: posted,
          held: result.held,
          without,
          plan,
        }),
      );
      return result;
    }

    const config = deps.config ?? deps.loadConfig();
    if (!/^-\d+$/.test(String(config.publicChannelId ?? "")))
      throw new Error("PUBLIC_CHANNEL_ID is not a channel id like -100…");
    const telegram = deps.telegram ?? deps.createTelegram(config);
    const sleep = deps.sleep ?? realSleep;
    let failure = null;
    try {
      result.sent = await sendPlan(telegram, plan, {
        chatId: config.publicChannelId,
        config,
        sleep,
      });
    } catch (err) {
      failure = err;
      result.sent = err instanceof SendError ? err.sent : [];
    }
    if (result.sent.length) {
      try {
        result.forwarded = await forwardSent(telegram, {
          fromChatId: config.publicChannelId,
          toChatId: config.chatId,
          messageIds: result.sent,
          config,
          sleep,
        });
      } catch (err) {
        failure ??= err;
      }
    }
    log(
      `sent ${result.sent.length} message(s) [${result.sent.join(",")}] to the public channel, forwarded ${result.forwarded.length} into the team chat.`,
    );
    deps.writeSummary(
      summaryMarkdown({
        sha,
        mode,
        messages,
        items: posted,
        held: result.held,
        without,
        plan,
      }),
    );
    if (failure) throw failure;
    return { ...result, status: "posted" };
  } catch (err) {
    const error = err?.message ?? String(err);
    log(`⚠ the public post failed (the release is unaffected): ${error}`);
    return { ...result, status: "failed", error };
  }
}

// --- I/O seams -----------------------------------------------------------------

function gh(args) {
  return spawnSync("gh", args, { encoding: "utf8", maxBuffer: GH_MAX_BUFFER });
}

function ghJson(args, what) {
  const res = gh(args);
  if (res.error || res.status !== 0)
    throw new Error(
      `gh ${what} failed: ${res.error?.message ?? (res.stderr ?? "").trim()}`,
    );
  return JSON.parse(res.stdout);
}

/** The production SHA's released PRs, as the Mattermost digest resolves them. */
function resolvePrNumbers(sha) {
  const cwd = process.cwd();
  const { candidateTags, repoRootSha } = fetchPrevShaInputs(cwd, sha);
  const prevSha = resolvePrevSha(candidateTags, sha, repoRootSha);
  if (!prevSha || prevSha === sha) return null;
  return releasedPrNumbers({ prevSha, newSha: sha, cwd });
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
      throw new Error(
        `gh pr view ${n} failed: ${res.error?.message ?? (res.stderr ?? "").trim()}`,
      );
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
          "[public-post] MATTERMOST_WEBHOOK_URL is not set — the held-back notice is in the job summary only.\n",
        );
        return;
      }
      await postToMattermost({ webhook: env.MATTERMOST_WEBHOOK_URL, text });
    },
    writeSummary: (md) => {
      if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, md);
      else process.stdout.write(md);
    },
    breakGlass: (deploymentId) => breakGlassViaGh({ deploymentId, ghJson }),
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
      `::warning::public release post failed: ${res.error}\n`,
    );
  // Green whatever happened: the release never depends on the post (§5.4).
  return 0;
});
