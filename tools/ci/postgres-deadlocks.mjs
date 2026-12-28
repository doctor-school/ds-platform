// tools/ci/postgres-deadlocks.mjs — the deadlock entries of a Postgres container log
// (#5048). `node tools/ci/postgres-deadlocks.mjs <container>`
//
// The log of a public run gets these entries only, never the rest of the server log,
// and every string literal in them is masked: a statement's shape and tables name the
// other session, its values do not.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** `<timestamp> UTC [<pid>] <SEVERITY>:  <text>` — the image's default prefix. */
const ENTRY = /^\S+ \S+ \S+ \[(\d+)\] ([A-Z]+): /;
const DETAILS = new Set(["DETAIL", "HINT", "CONTEXT", "STATEMENT"]);

/** A comment stays as it is; a literal is masked, a cut one to the end of its text. */
const mask = (text) =>
  text.replace(/--[^\n]*|\/\*[^]*?\*\/|'(?:[^']|'')*(?:'|$)/g, (token) =>
    token.startsWith("'") ? "'…'" : token,
  );

/** Each statement alone, so that a quote left open in one cannot reach the next. */
const maskEntry = (entry) =>
  entry
    .split(/\n(?=\tProcess \d+: |\S+ \S+ \S+ \[\d+\] )/)
    .map(mask)
    .join("\n");

/** One string per deadlock: the error with its DETAIL / HINT / CONTEXT / STATEMENT. */
export function deadlockEntries(log) {
  const entries = [];
  const open = new Map(); // pid → the lines of the entry it is still writing
  let current; // where a continuation line (no prefix) belongs
  for (const line of log.split(/\r?\n/)) {
    const head = ENTRY.exec(line);
    if (!head) {
      current?.push(line);
      continue;
    }
    const [, pid, severity] = head;
    if (line.includes("ERROR:  deadlock detected")) {
      current = [line];
      open.set(pid, current);
      entries.push(current);
    } else if (DETAILS.has(severity) && open.has(pid)) {
      current = open.get(pid);
      current.push(line);
    } else {
      open.delete(pid);
      current = undefined;
    }
  }
  return entries.map((lines) => maskEntry(lines.join("\n")).trimEnd());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const container = process.argv[2];
  const logs = spawnSync("docker", ["logs", container], {
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 512 * 1024 * 1024,
  });
  if (logs.status !== 0) {
    console.error(`the log of ${container} could not be read`);
    process.exit(1);
  }
  const entries = deadlockEntries(`${logs.stdout}\n${logs.stderr}`);
  console.log(`${container}: ${entries.length} deadlock(s) in the log`);
  for (const entry of entries) console.log(`\n${entry}`);
}
