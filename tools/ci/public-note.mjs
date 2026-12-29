#!/usr/bin/env node
// tools/ci/public-note.mjs — the ONE public-note seam (#4679; design
// apps/docs/content/specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md
// §5.1–§5.2). The `product-note` lint's structural check, `pnpm merge:gate` and
// the release composer all extract, parse and digest the `## Public note (RU)`
// section through these functions, so a reviewer's `public-note: PASS
// sha256:<hex>` line binds exactly what the gate and the composer recompute.
//
// CLI: `pnpm public-note:digest <PR>` prints the line a Mode (a) reviewer posts
// (skill `request-mode-a-review` → public-note check list) for the PR body and
// shots as they stand at the PR head now.

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  HTML_COMMENT_RE,
  MACHINE_MARKER_LINE_RE,
  SECTION_STOP_RE,
  stripServiceMarkers,
} from "./post-product-note.mjs";

const HEADING_RE = /^#{1,6}\s*public\s+note\b[^\n]*$/im;
const NONE_RE = /^none[.!]?$/i;
/** `none — <reason>` (#4802): still no note; the reason may run over lines. */
const NONE_REASON_RE = /^none[ \t]*[-–—]\s*([\s\S]*)$/i;
const SITE_RE = /^Сайт:\s*(Академия|Витрина врача|оба)$/;
const HEADLINE_RE = /^Заголовок:\s*(.*)$/;
/** The headline is one bold line of the post; a longer one is a sentence of the text. */
const HEADLINE_MAX = 80;
/** Internal names a reader of the channel does not know (#4938), in any case form. */
const INTERNAL_NAMES = [
  ["Обновление платформы", /обновлени[а-яё]*\s+платформы/i],
  ["Витрина врача", /витрин[а-яё]*\s+врача/i],
];
const SHOT_LINE_RE = /^public-shot:\s*(.*)$/i;
/** One picture for each thing the text promises (#4938). */
const AFTER_SHOTS_MAX = 3;
const SHOT_NAME_RE = /^public-[a-z0-9]+(?:-[a-z0-9]+)*-(after|before)\.png$/;
const PASS_LINE_RE =
  /^[ \t>*-]*public-note:\s*PASS\s+sha256:([a-fA-F0-9]{64})[ \t]*$/gm;

/** Line endings to LF, trailing whitespace trimmed per line, outer blank lines dropped (§5.2). */
export function normalizePublicNote(text) {
  return (text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/^\n+/, "")
    .replace(/\n+$/, "");
}

/**
 * The visible `## Public note (RU)` text, or null when the PR body has no such
 * heading. Stops at the next heading / thematic break (the product-note
 * boundary) and at any machine-marker line other than `public-shot:`, so a PR's
 * evidence tail never joins the note; HTML comments and service lines dropped.
 */
export function publicNoteSection(body) {
  if (!body) return null;
  const h = body.match(HEADING_RE);
  if (h?.index === undefined || h.index === null) return null;
  const rest = body.slice(h.index + h[0].length);
  const next = rest.search(SECTION_STOP_RE);
  const raw = (next === -1 ? rest : rest.slice(0, next)).replace(
    HTML_COMMENT_RE,
    "",
  );
  const lines = stripServiceMarkers(raw).split(/\r?\n/);
  const stop = lines.findIndex(
    (line) =>
      MACHINE_MARKER_LINE_RE.test(line) && !SHOT_LINE_RE.test(line.trim()),
  );
  return normalizePublicNote(
    (stop === -1 ? lines : lines.slice(0, stop)).join("\n"),
  );
}

function sentenceCount(text) {
  return text
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean).length;
}

/**
 * Parse the section (§5.1). `absent` — no heading, treated as `none` (PRs opened
 * before the template carried the section); `none` (with the `reason` text of
 * `none — <reason>`, when there is one); `note` — the four-part
 * shape, with its `headline` and `copy` (the sentences on one line); `invalid` with the reason otherwise.
 */
export function parsePublicNote(body) {
  const section = publicNoteSection(body);
  if (section === null) return { kind: "absent" };
  if (NONE_RE.test(section.trim())) return { kind: "none" };
  const invalid = (reason) => ({ kind: "invalid", reason });
  const lines = section
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const none = NONE_REASON_RE.exec(section.trim());
  if (none) {
    if (lines.some((l) => SITE_RE.test(l) || SHOT_LINE_RE.test(l)))
      return invalid("write either `none — <reason>` or the note, not both");
    const reason = none[1].replace(/\s+/g, " ").trim();
    return reason ? { kind: "none", reason } : { kind: "none" };
  }
  if (lines.length === 0)
    return invalid("the section is empty — write `none` or the note");
  const site = SITE_RE.exec(lines[0]);
  if (!site)
    return invalid(
      "the first line must be `Сайт: Академия | Витрина врача | оба`",
    );
  const headline = HEADLINE_RE.exec(lines[1] ?? "")?.[1].trim() ?? "";
  if (!headline || /^<.*>$/.test(headline))
    return invalid(
      `the second line must be \`Заголовок: <what changed, up to ${HEADLINE_MAX} characters>\`, the bold first line of the post, for example \`Заголовок: Очно или онлайн — видно сразу\``,
    );
  if (headline.length > HEADLINE_MAX)
    return invalid(
      `the headline has ${headline.length} characters, the limit is ${HEADLINE_MAX}`,
    );
  const shotLine = SHOT_LINE_RE.exec(lines[lines.length - 1]);
  if (!shotLine)
    return invalid(
      "the last line must be `public-shot: public-<slug>-after.png […]`, after 1–3 sentences of text",
    );
  const shots = shotLine[1].split(/[\s,]+/).filter(Boolean);
  const bad = shots.filter((s) => !SHOT_NAME_RE.test(s));
  if (bad.length)
    return invalid(
      `shot name(s) ${bad.join(", ")} are not public-<slug>-after|before.png`,
    );
  const after = shots.filter((s) => s.endsWith("-after.png")).length;
  const before = shots.length - after;
  const pair = after === 1 && before === 1;
  const afters = before === 0 && after >= 1 && after <= AFTER_SHOTS_MAX;
  if (!(pair || afters) || new Set(shots).size !== shots.length)
    return invalid(
      "`public-shot:` names one to three -after.png, in the order of the reader's steps, or one -after.png with one -before.png",
    );
  const textLines = lines.slice(2, -1);
  if (
    textLines.some((l) =>
      [SITE_RE, HEADLINE_RE, SHOT_LINE_RE].some((re) => re.test(l)),
    )
  )
    return invalid("`Сайт:`, `Заголовок:` and `public-shot:` each appear once");
  const copy = textLines.join(" ");
  for (const [name, re] of INTERNAL_NAMES)
    if (re.test(headline) || re.test(copy))
      return invalid(
        `«${name}» is an internal name and never stands in a post — name the change itself; the site line is added to the post from \`Сайт:\``,
      );
  const sentences = sentenceCount(copy);
  if (sentences < 1 || sentences > 3)
    return invalid(
      `the text must be 1–3 short sentences to the user (found ${sentences})`,
    );
  return {
    kind: "note",
    site: site[1],
    headline,
    copy,
    text: section,
    shots,
  };
}

/** Repository path of a named shot for PR `prNumber`. */
export function shotPath(prNumber, name) {
  return `.github/ui-evidence/${prNumber}/${name}`;
}

export function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * The digest a `public-note: PASS` line carries (§5.2): SHA-256 over the
 * normalised section text, a newline, then one `<name> <sha256>` line per named
 * shot in the order the note names them.
 */
export function publicNoteDigest(text, shots) {
  const payload =
    `${normalizePublicNote(text)}\n` +
    shots.map((s) => `${s.name} ${s.sha256}\n`).join("");
  return sha256Hex(payload);
}

/**
 * Parse `body` and, for a real note, read each named shot through `readShot`
 * (path → Buffer, null when it does not exist at the read commit, throws when it
 * cannot be read) and compute the digest. `at` names that commit in a reason:
 * the PR head by default; the release composer reads at the merge commit.
 * Kinds: absent | none | invalid | missing-shot | unreadable-shot | note.
 */
export function computePublicNoteDigest({
  body,
  prNumber,
  readShot,
  at = "the PR head",
}) {
  const parsed = parsePublicNote(body);
  if (parsed.kind !== "note") return parsed;
  const shots = [];
  for (const name of parsed.shots) {
    const path = shotPath(prNumber, name);
    let bytes;
    try {
      bytes = readShot(path);
    } catch (err) {
      return {
        kind: "unreadable-shot",
        reason: `cannot read named shot ${path} at ${at}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (!bytes)
      return {
        kind: "missing-shot",
        reason: `named shot ${path} does not exist at ${at}`,
      };
    shots.push({ name, sha256: sha256Hex(bytes) });
  }
  return {
    kind: "note",
    site: parsed.site,
    shots,
    digest: publicNoteDigest(parsed.text, shots),
  };
}

/** Every `public-note: PASS sha256:<hex>` digest in a review body, lower-cased, in order. */
export function publicNotePassDigests(text) {
  return [...(text ?? "").matchAll(PASS_LINE_RE)].map((m) =>
    m[1].toLowerCase(),
  );
}

/**
 * Read one repository file at `ref` through the contents API, so the merge gate
 * and the CLI need no local checkout of the PR head. The media type is
 * `application/vnd.github.raw` — the exact bytes `git show <ref>:<path>` prints;
 * `vnd.github.raw+json` makes gh try to decode a binary body and exit 1
 * (`transform: short source buffer`) on every PNG. Null only on HTTP 404 (the
 * file is absent at `ref`); any other failure throws an Error naming it, so an
 * outage or an auth error is never reported as a missing shot. Both fail the
 * gate closed. `run` is the spawn seam for tests.
 */
export function readFileAtRef(path, ref, run = spawnSync) {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const res = run(
    "gh",
    [
      "api",
      "-H",
      "Accept: application/vnd.github.raw",
      `repos/{owner}/{repo}/contents/${encoded}?ref=${ref}`,
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  if (!res.error && res.status === 0) return Buffer.from(res.stdout);
  const stderr = (res.stderr ?? "").toString().trim();
  if (!res.error && /\bHTTP 404\b/.test(stderr)) return null;
  throw new Error(
    `gh api contents ${path}@${String(ref).slice(0, 12)} failed: ${res.error?.message ?? (stderr || `exit ${res.status}`)}`,
  );
}

function main() {
  const pr = Number(process.argv[2]);
  if (!Number.isInteger(pr) || pr <= 0) {
    process.stderr.write("Usage: pnpm public-note:digest <PR>\n");
    process.exit(3);
  }
  const view = spawnSync(
    "gh",
    ["pr", "view", String(pr), "--json", "body,headRefOid"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (view.status !== 0) {
    process.stderr.write(
      `[public-note] gh pr view ${pr} failed: ${(view.stderr ?? "").trim()}\n`,
    );
    process.exit(1);
  }
  const { body, headRefOid } = JSON.parse(view.stdout);
  const result = computePublicNoteDigest({
    body: body ?? "",
    prNumber: pr,
    readShot: (path) => readFileAtRef(path, headRefOid),
  });
  if (result.kind === "absent" || result.kind === "none") {
    process.stdout.write(
      `[public-note] PR #${pr}: public note is ${result.kind === "none" ? "`none`" : "absent (= none)"} — no public-note line is needed.\n`,
    );
    return;
  }
  if (result.kind !== "note") {
    process.stderr.write(`[public-note] PR #${pr}: ${result.reason}\n`);
    process.exit(1);
  }
  process.stdout.write(
    `[public-note] PR #${pr} head ${headRefOid.slice(0, 12)}: post this line in the Mode (a) review only if every check-list item holds:\n` +
      `public-note: PASS sha256:${result.digest}\n`,
  );
}

const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invokedPath && invokedPath === realpathSync(fileURLToPath(import.meta.url)))
  main();
