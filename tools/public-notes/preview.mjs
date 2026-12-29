#!/usr/bin/env node
// tools/public-notes/preview.mjs — the post of one PR exactly as the public
// channel will show it (#4938; design
// apps/docs/content/specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md
// §5.4), printed while the PR is still open, so the lead reads it before the
// merge. It parses, composes and plans through the composer's own functions; the
// shots are looked up at the PR head. It sends nothing and does not check the
// review: `pnpm merge:gate` and the composer do.
//
// Usage: pnpm public-note:preview <PR> [--body-file <file>]
//   --body-file  a draft PR body instead of the one on GitHub.
// Exit:  0 printed, or no note; 1 the note cannot be posted; 3 usage.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import {
  computePublicNoteDigest,
  parsePublicNote,
  readFileAtRef,
} from "../ci/public-note.mjs";
import { runIfMain } from "../team-chat/clients.mjs";
import { planSend } from "../team-chat/telegram-send.mjs";
import { composePosts, orderShots } from "./release-post.mjs";

export function parseArgs(argv) {
  const out = { pr: null, bodyFile: null };
  const usage = () =>
    new Error("Usage: pnpm public-note:preview <PR> [--body-file <file>]");
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--body-file") {
      out.bodyFile = argv[++i];
      if (!out.bodyFile) throw usage();
    } else if (out.pr === null && /^#?[1-9]\d*$/.test(argv[i]))
      out.pr = Number(argv[i].replace("#", ""));
    else throw usage();
  }
  if (out.pr === null) throw usage();
  return out;
}

/** The text a reader sees: tags off, `escapeHtml` undone; the headline through `bold`. */
function shownText(html, bold) {
  return html
    .replace(/<b>(.*?)<\/b>/gu, (_, t) => bold(t))
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&amp;/gu, "&");
}

/** Every message of a post in sending order: its shots, then its text or caption. */
export function renderPost(post, { bold = (t) => t } = {}) {
  return planSend(post)
    .map((step) => {
      const photos = step.photos ?? (step.photo ? [step.photo] : []);
      const text = step.text ?? step.caption;
      return [
        ...photos.map((name) => `[фото: ${name}]`),
        ...(text ? [shownText(text, bold)] : []),
      ].join("\n");
    })
    .join("\n--- следующее сообщение ---\n");
}

export async function runPreview(
  { pr, bodyFile },
  { fetchPr, readShot, readBody, out, err, bold },
) {
  const { body: storedBody, headSha } = fetchPr(pr);
  const body = bodyFile ? readBody(bodyFile) : (storedBody ?? "");
  const note = computePublicNoteDigest({
    body,
    prNumber: pr,
    readShot: (path) => readShot(path, headSha),
  });
  if (note.kind === "absent" || note.kind === "none") {
    err(`[public-note] PR #${pr} has no public note — no post.\n`);
    return 0;
  }
  if (note.kind !== "note") {
    err(`[public-note] PR #${pr} would not be posted: ${note.reason}\n`);
    return 1;
  }
  const { site, headline, copy, shots } = parsePublicNote(body);
  const photos = orderShots(shots).map((name) => ({ name, path: name }));
  const { posts, tooLong } = composePosts([
    { pr, site, headline, text: copy, photos },
  ]);
  if (tooLong.length) {
    err(`[public-note] PR #${pr} would not be posted: ${tooLong[0].reason}\n`);
    return 1;
  }
  out(`${renderPost(posts[0], { bold })}\n`);
  return 0;
}

runIfMain(import.meta.url, async (argv) => {
  const err = (text) => process.stderr.write(text);
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    err(`${e.message}\n`);
    return 3;
  }
  try {
    return await runPreview(args, {
      fetchPr: (n) => {
        const res = spawnSync(
          "gh",
          ["api", `repos/{owner}/{repo}/pulls/${n}`],
          {
            encoding: "utf8",
            maxBuffer: 64 * 1024 * 1024,
          },
        );
        if (res.error || res.status !== 0)
          throw new Error(
            `gh api pulls/${n} failed: ${res.error?.message ?? (res.stderr ?? "").trim()}`,
          );
        const pr = JSON.parse(res.stdout);
        return { body: pr.body, headSha: pr.head.sha };
      },
      readShot: (path, ref) => readFileAtRef(path, ref),
      readBody: (file) => readFileSync(file, "utf8"),
      out: (text) => process.stdout.write(text),
      err,
      bold: process.stdout.isTTY ? (t) => `\x1b[1m${t}\x1b[22m` : undefined,
    });
  } catch (e) {
    err(`[public-note] ${e.message}\n`);
    return 1;
  }
});
