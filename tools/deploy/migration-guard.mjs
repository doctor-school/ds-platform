// tools/deploy/migration-guard.mjs — the release pre-flight's migration guard (#4649).
// Spec: apps/docs/content/specs/tech/2026-07-15-release-cycle-context-freshness-design-en.md
// §10.12 «Guardrails required before switch-on» item 1; runbook: skill
// `run-prod-deploy` checklist item 4.
//
// Every migration file in `<deployed>..<target>` is classified statement by
// statement. An expand-only migration keeps an app rollback DB-safe and ships; any
// other statement — or one the classifier cannot read — holds the release until a
// manual dispatch carries an `owner_quote` naming that migration file. The rule is
// an allowlist on purpose: a statement it does not recognise holds.

/** Where drizzle-kit writes the migrations the box-side `migrate` applies. */
export const MIGRATIONS_DIR = "apps/api/drizzle";

const MIGRATION_FILE = /^[^/]+\.sql$/;

/** Statement text named in a hold, collapsed to one line. */
const STATEMENT_MAX = 160;

/**
 * Words that make a DO block more than a create: a DO block passes only when it
 * creates and does nothing on this list (EXECUTE and loops run SQL the guard
 * cannot read).
 */
const DO_BLOCK_DENY = new Set([
  "alter",
  "call",
  "copy",
  "delete",
  "drop",
  "execute",
  "insert",
  "loop",
  "merge",
  "perform",
  "rename",
  "revoke",
  "truncate",
  "update",
]);

const CONSTRAINT_STARTERS = new Set([
  "constraint",
  "primary",
  "unique",
  "foreign",
  "check",
  "exclude",
]);

/**
 * SQL → tokens. Comments are dropped; string literals, quoted identifiers and
 * dollar-quoted bodies are single tokens, so a keyword inside them never counts.
 * Throws on an unterminated quote or comment.
 */
function tokenize(sql) {
  const tokens = [];
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    if (/\s/.test(c)) {
      i++;
    } else if (c === "-" && sql[i + 1] === "-") {
      const eol = sql.indexOf("\n", i);
      i = eol === -1 ? n : eol + 1;
    } else if (c === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      if (end === -1) throw new Error("unterminated /* comment");
      i = end + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      let value = "";
      for (;;) {
        if (j >= n) throw new Error(`unterminated ${c} quote`);
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            value += c;
            j += 2;
            continue;
          }
          break;
        }
        value += sql[j++];
      }
      tokens.push({
        k: c === "'" ? "str" : "id",
        v: value,
        start: i,
        end: j + 1,
      });
      i = j + 1;
    } else if (
      c === "$" &&
      /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.test(sql.slice(i))
    ) {
      const tag = sql.slice(i).match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/)[0];
      const end = sql.indexOf(tag, i + tag.length);
      if (end === -1) throw new Error(`unterminated ${tag} body`);
      tokens.push({
        k: "dol",
        v: sql.slice(i + tag.length, end),
        start: i,
        end: end + tag.length,
      });
      i = end + tag.length;
    } else if (/[A-Za-z_\u0080-￿]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$\u0080-￿]/.test(sql[j])) j++;
      tokens.push({
        k: "w",
        v: sql.slice(i, j).toLowerCase(),
        start: i,
        end: j,
      });
      i = j;
    } else if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[0-9.eE]/.test(sql[j])) j++;
      tokens.push({ k: "num", v: sql.slice(i, j), start: i, end: j });
      i = j;
    } else {
      tokens.push({ k: "p", v: c, start: i, end: i + 1 });
      i++;
    }
  }
  return tokens;
}

/** Split tokens on top-level `;` into statements (dollar bodies are one token). */
function statements(tokens) {
  const out = [];
  let cur = [];
  for (const t of tokens) {
    if (t.k === "p" && t.v === ";") {
      if (cur.length) out.push(cur);
      cur = [];
    } else cur.push(t);
  }
  if (cur.length) out.push(cur);
  return out;
}

const word = (t) => (t && t.k === "w" ? t.v : null);

function isWords(tokens, i, ...words) {
  return words.every((w, k) => word(tokens[i + k]) === w);
}

/** Read a possibly schema-qualified name at `i`. */
function readName(tokens, i) {
  const parts = [];
  let j = i;
  while (tokens[j] && (tokens[j].k === "w" || tokens[j].k === "id")) {
    parts.push(tokens[j].v);
    if (tokens[j + 1]?.k === "p" && tokens[j + 1].v === ".") j += 2;
    else {
      j++;
      break;
    }
  }
  return { parts, next: j };
}

/** A relation key: an unqualified name lives in `public`. */
function relationKey(parts) {
  return parts.length === 1 ? `public.${parts[0]}` : parts.slice(-2).join(".");
}

/** Split tokens on top-level commas (parentheses tracked). */
function splitTopLevel(tokens) {
  const parts = [];
  let cur = [];
  let depth = 0;
  for (const t of tokens) {
    if (t.k === "p" && t.v === "(") depth++;
    if (t.k === "p" && t.v === ")") depth--;
    if (depth === 0 && t.k === "p" && t.v === ",") {
      parts.push(cur);
      cur = [];
    } else cur.push(t);
  }
  parts.push(cur);
  return parts;
}

/** The keywords of a clause, for a hold reason: `DROP CONSTRAINT`, `ALTER COLUMN … SET NOT NULL`. */
function keywords(tokens, max = 6) {
  const out = [];
  for (const t of tokens.slice(0, max + 2)) {
    if (t.k === "w") out.push(t.v.toUpperCase());
    else if (out.length && out.at(-1) !== "…") out.push("…");
    if (out.filter((w) => w !== "…").length >= max) break;
  }
  while (out.at(-1) === "…") out.pop();
  return out.join(" ");
}

/** Depth-0 tokens of a clause (inside parentheses dropped). */
function topLevel(tokens) {
  const out = [];
  let depth = 0;
  for (const t of tokens) {
    if (t.k === "p" && t.v === "(") depth++;
    else if (t.k === "p" && t.v === ")") depth--;
    else if (depth === 0) out.push(t);
  }
  return out;
}

/**
 * Whether the DEFAULT expression starting at `i` (depth-0 tokens) is a constant:
 * a literal, an optional sign and an optional `::type` cast.
 */
function constantDefaultAt(def, i) {
  let j = i;
  if (def[j]?.k === "p" && (def[j].v === "-" || def[j].v === "+")) j++;
  const lit = def[j];
  const literal =
    lit &&
    (lit.k === "str" ||
      lit.k === "num" ||
      (lit.k === "w" && ["true", "false", "null"].includes(lit.v)));
  if (!literal) return false;
  j++;
  if (def[j]?.k === "p" && def[j].v === ":" && def[j + 1]?.v === ":") {
    j = readName(def, j + 2).next;
    while (def[j]?.k === "p" && (def[j].v === "[" || def[j].v === "]")) j++;
  }
  const next = word(def[j]);
  return (
    def[j] === undefined ||
    ["not", "null", "constraint", "collate"].includes(next)
  );
}

/** ADD COLUMN: expand iff nullable or NOT NULL with a constant default. */
function classifyColumnDef(defTokens) {
  const def = topLevel(defTokens);
  const words = def.filter((t) => t.k === "w").map((t) => t.v);
  for (const w of ["generated", "primary", "check", "references", "unique"]) {
    if (words.includes(w)) {
      return `ADD COLUMN with ${w.toUpperCase()} — validated or computed over every existing row`;
    }
  }
  const d = def.findIndex((t) => word(t) === "default");
  if (d !== -1 && !constantDefaultAt(def, d + 1)) {
    return "ADD COLUMN with a non-constant DEFAULT — rewrites every existing row";
  }
  const notNull = def.some(
    (t, k) => word(t) === "not" && word(def[k + 1]) === "null",
  );
  if (notNull && d === -1) {
    return "ADD COLUMN … NOT NULL without a constant DEFAULT — fails or rewrites on existing rows";
  }
  return null;
}

function classifyAlterTable(t, ctx) {
  let i = 2;
  if (isWords(t, i, "if", "exists")) i += 2;
  if (word(t[i]) === "only") i++;
  const { parts, next } = readName(t, i);
  if (parts.length === 0) return "ALTER TABLE without a readable table name";
  if (ctx.created.has(relationKey(parts))) return null;
  for (const action of splitTopLevel(t.slice(next))) {
    if (word(action[0]) !== "add") {
      return `ALTER TABLE … ${keywords(action)}`;
    }
    let j = 1;
    if (word(action[j]) === "column") j++;
    if (CONSTRAINT_STARTERS.has(word(action[j]))) {
      const last = action.length - 1;
      const notValid =
        word(action[last]) === "valid" && word(action[last - 1]) === "not";
      if (!notValid) {
        return "ADD CONSTRAINT without NOT VALID — validated against every existing row under an exclusive lock";
      }
      continue;
    }
    if (isWords(action, j, "if", "not", "exists")) j += 3;
    if (!action[j] || (action[j].k !== "w" && action[j].k !== "id")) {
      return "ALTER TABLE … ADD without a readable column";
    }
    const problem = classifyColumnDef(action.slice(j + 1));
    if (problem) return problem;
  }
  return null;
}

function classifyCreate(t, ctx) {
  let i = 1;
  if (isWords(t, i, "or", "replace")) i += 2;
  if (word(t[i]) === "unique") i++;
  const kind = word(t[i]);
  switch (kind) {
    case "table": {
      let j = i + 1;
      if (isWords(t, j, "if", "not", "exists")) j += 3;
      const { parts } = readName(t, j);
      if (parts.length === 0) return "CREATE TABLE without a readable name";
      ctx.created.add(relationKey(parts));
      return null;
    }
    case "index":
    case "schema":
    case "view":
    case "type":
    case "function":
    case "role":
      return null;
    case "trigger": {
      const on = t.findIndex((x, k) => k > i && word(x) === "on");
      const { parts } = on === -1 ? { parts: [] } : readName(t, on + 1);
      if (parts.length && ctx.created.has(relationKey(parts))) return null;
      return "CREATE TRIGGER on an existing table — changes how its rows are written";
    }
    default:
      return `CREATE ${(kind ?? "?").toUpperCase()} — not an expand-only object`;
  }
}

function classifyDropView(t) {
  if (word(t[1]) !== "view") return `DROP ${(word(t[1]) ?? "?").toUpperCase()}`;
  let i = 2;
  if (isWords(t, i, "if", "exists")) i += 2;
  const names = splitTopLevel(t.slice(i)).map((p) => readName(p, 0));
  // The `agent_ro` read views are re-derived around migrate (#4654): dropping one is
  // not a contract on application data.
  const agentRoOnly =
    names.length > 0 &&
    names.every(({ parts }) => parts.length === 2 && parts[0] === "agent_ro");
  return agentRoOnly ? null : "DROP VIEW outside the `agent_ro` read schema";
}

function classifyDo(t, ctx) {
  const body = t.find((x) => x.k === "dol" || x.k === "str");
  if (!body) return "DO block without a readable body";
  let inner;
  try {
    inner = tokenize(body.v);
  } catch (e) {
    return `DO block is unparseable (${e.message})`;
  }
  const denied = inner.find((x) => DO_BLOCK_DENY.has(word(x)));
  if (denied) return `DO block runs ${denied.v.toUpperCase()}`;
  let created = 0;
  for (let k = 0; k < inner.length; k++) {
    if (word(inner[k]) !== "create") continue;
    let end = inner.findIndex((x, m) => m > k && x.k === "p" && x.v === ";");
    if (end === -1) end = inner.length;
    const problem = classifyCreate(inner.slice(k, end), ctx);
    if (problem) return `DO block: ${problem}`;
    created++;
    k = end;
  }
  return created
    ? null
    : "DO block that creates nothing — a data check or change";
}

/** One statement's hold reason, or null when it is expand-only. */
function classifyStatement(t, ctx) {
  const head = word(t[0]);
  switch (head) {
    case "create":
      return classifyCreate(t, ctx);
    case "alter":
      if (word(t[1]) === "table") return classifyAlterTable(t, ctx);
      if (word(t[1]) === "type") {
        const { next } = readName(t, 2);
        return isWords(t, next, "add", "value")
          ? null
          : `ALTER TYPE … ${keywords(t.slice(next))}`;
      }
      return `ALTER ${(word(t[1]) ?? "?").toUpperCase()}`;
    case "grant":
      return null;
    case "comment":
      return word(t[1]) === "on" ? null : "COMMENT";
    case "do":
      return classifyDo(t, ctx);
    case "drop":
      return classifyDropView(t);
    case null:
      return "unrecognised statement";
    default:
      return `${head.toUpperCase()} statement — not an expand-only change`;
  }
}

function statementText(sql, t) {
  const text = sql.slice(t[0].start, t.at(-1).end).replace(/\s+/g, " ").trim();
  return text.length > STATEMENT_MAX
    ? `${text.slice(0, STATEMENT_MAX - 1)}…`
    : text;
}

/**
 * Classify one migration's SQL.
 *
 * @param {string} sql
 * @returns {{expand: boolean, holds: Array<{statement: string, reason: string}>}}
 */
export function classifyMigration(sql) {
  let tokens;
  try {
    tokens = tokenize(String(sql ?? ""));
  } catch (e) {
    return {
      expand: false,
      holds: [
        {
          statement: String(sql)
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, STATEMENT_MAX),
          reason: `unparseable migration (${e.message})`,
        },
      ],
    };
  }
  const ctx = { created: new Set() };
  const holds = [];
  for (const t of statements(tokens)) {
    const reason = classifyStatement(t, ctx);
    if (reason) holds.push({ statement: statementText(sql, t), reason });
  }
  return { expand: holds.length === 0, holds };
}

/**
 * The migration files `basis..target` changes, each added one with its SQL at the
 * target. `git(args)` returns stdout (throws on a non-zero exit).
 *
 * @returns {Array<{file: string, status: string, sql: string|null}>}
 */
export function migrationChanges({ basis, target, git }) {
  const out = git([
    "diff",
    "--name-status",
    "--no-renames",
    basis,
    target,
    "--",
    MIGRATIONS_DIR,
  ]);
  const changes = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [status, path] = line.split("\t");
    const file = path.slice(MIGRATIONS_DIR.length + 1);
    if (!path.startsWith(`${MIGRATIONS_DIR}/`) || !MIGRATION_FILE.test(file))
      continue;
    const sql =
      status === "A"
        ? git(["show", `${target}:${MIGRATIONS_DIR}/${file}`])
        : null;
    changes.push({ file, status: status[0], sql });
  }
  return changes;
}

/**
 * Whether the owner's word releases `file`: the quote names the migration file —
 * its full name, with or without `.sql` (skill `run-prod-deploy` checklist item 4).
 */
export function releasedByQuote(ownerQuote, file) {
  const stem = file.replace(/\.sql$/, "");
  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(^|[^A-Za-z0-9_])${escaped}(\\.sql)?(?![A-Za-z0-9_])`,
  ).test(String(ownerQuote ?? ""));
}

/**
 * The guard's verdict over the range's migrations.
 *
 * @param {{list: () => Array<{file: string, status: string, sql: string|null}>, ownerQuote?: string}} args
 * @returns {{ok: true, line: string} | {ok: false, reason: string}}
 */
export function migrationGuard({ list, ownerQuote }) {
  let changes;
  try {
    changes = list();
  } catch (e) {
    return {
      ok: false,
      reason: `cannot enumerate the migrations of the range: ${e instanceof Error ? e.message : e}`,
    };
  }
  if (changes.length === 0) {
    return { ok: true, line: "no migration in the range" };
  }
  const held = [];
  const released = [];
  for (const c of changes) {
    const holds =
      c.status === "A"
        ? classifyMigration(c.sql).holds
        : [
            {
              statement: `${c.status} ${MIGRATIONS_DIR}/${c.file}`,
              reason:
                c.status === "D"
                  ? "an already-shipped migration file was deleted"
                  : "an already-shipped migration file was modified",
            },
          ];
    if (holds.length === 0) continue;
    if (releasedByQuote(ownerQuote, c.file)) released.push(c.file);
    else held.push({ file: c.file, holds });
  }
  if (held.length > 0) {
    const lines = held.flatMap(({ file, holds }) =>
      holds.map((h) => `${file}: ${h.reason} — \`${h.statement}\``),
    );
    return {
      ok: false,
      reason:
        `${held.length} non-expand migration(s) hold the release for the owner's word: ` +
        `${lines.join("; ")} — a manual release dispatch whose owner_quote names the migration file ` +
        `(${held.map((h) => `\`${h.file.replace(/\.sql$/, "")}\``).join(", ")}) releases it`,
    };
  }
  const expandCount = changes.length - released.length;
  return {
    ok: true,
    line:
      `${expandCount} migration(s) expand-only` +
      (released.length
        ? `; ${released.join(", ")} released by the owner's word`
        : ""),
  };
}
