#!/usr/bin/env node
// tools/team-chat/file.mjs — downloads one chat attachment by the `file_id`
// its desk log header names (design
// `specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md`
// §4.3: attachments are not copied into the desk; the lead fetches one on
// demand into the session scratchpad). Refuses a folder inside a git working
// tree, so an attachment never lands one `git add` away from this public
// repository. Prints the written path and its size only.
//
// Usage: pnpm team-chat:file <file_id> <out-dir>
// Env:   TEAM_BOT_TOKEN (see README.md).

import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import {
  createTelegramClient,
  isInsideGitWorkTree,
  loadConfig,
  runIfMain,
  withRetry,
} from "./clients.mjs";

export async function fetchFile({
  telegram,
  fileId,
  outDir,
  sleep,
  isInsideGitTree = isInsideGitWorkTree,
}) {
  const dir = resolve(outDir);
  if (isInsideGitTree(dir)) {
    throw new Error(
      "team-chat file: refused: the folder is inside a git working tree; use the session scratchpad",
    );
  }
  const file = await withRetry(() => telegram.getFile(fileId), { sleep });
  const bytes = await withRetry(() => telegram.download(file.file_path), {
    sleep,
  });
  mkdirSync(dir, { recursive: true });
  const path = join(dir, basename(file.file_path));
  writeFileSync(path, bytes);
  return { path, bytes: bytes.length };
}

async function main(argv) {
  const [fileId, outDir] = argv;
  if (!fileId || !outDir)
    throw new Error("team-chat file: usage: <file_id> <out-dir>");
  const cfg = loadConfig({ need: ["telegram"] });
  const result = await fetchFile({
    telegram: createTelegramClient({ token: cfg.botToken }),
    fileId,
    outDir,
  });
  process.stdout.write(
    `team-chat file: wrote ${result.bytes} bytes to ${result.path}\n`,
  );
  return 0;
}

runIfMain(import.meta.url, main);
