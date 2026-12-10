// tools/deploy/migration-guard.mjs — the release pre-flight's migration guard (#4649).
// Spec: apps/docs/content/specs/tech/2026-07-15-release-cycle-context-freshness-design-en.md
// §10.12 «Guardrails required before switch-on» item 1; runbook: skill
// `run-prod-deploy` checklist item 4.
//
// Every migration file in `<deployed>..<target>` is classified statement by
// statement. The owner's word is for one class only: a contracting statement — it
// destroys data, or an app rollback to the previous release cannot run against it
// (spec §10.12 item 1 lists the set). Such a statement, an edit to a shipped
// migration file, or SQL the classifier cannot read holds the release until a
// manual dispatch carries an `owner_quote` naming that migration file. Whether a
// migration APPLIES on real data is not the guard's question: the release rehearsal
// (`infra/deploy/bin/rehearse-migration.py`) replays it on a restored copy first.

/** Where drizzle-kit writes the migrations the box-side `migrate` applies. */
export const MIGRATIONS_DIR = "apps/api/drizzle";

const MIGRATION_FILE = /^[^/]+\.sql$/;

/** Statement text named in a hold, collapsed to one line. */
const STATEMENT_MAX = 160;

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
      // drizzle-kit's migrator runs each `--> statement-breakpoint` chunk on its
      // own, so the marker ends a statement even without a `;`.
      if (sql.startsWith("--> statement-breakpoint", i)) {
        tokens.push({ k: "bp", v: "", start: i, end: i + 2 });
      }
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

/** A statement boundary: `;` or a drizzle-kit `--> statement-breakpoint`. */
const isBoundary = (t) => (t.k === "p" && t.v === ";") || t.k === "bp";

/** Split tokens on top-level boundaries into statements (dollar bodies are one token). */
function statements(tokens) {
  const out = [];
  let cur = [];
  for (const t of tokens) {
    if (isBoundary(t)) {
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

/** A name in the `agent_ro` read schema — re-derived around migrate (#4654). */
function inAgentRo(parts) {
  return parts[0] === "agent_ro";
}

/** Whether the depth-0 words of a clause contain `w`. */
function hasWord(tokens, w) {
  return topLevel(tokens).some((t) => word(t) === w);
}

/** The columns `ctx` proves new in this migration, per relation. */
function addedSet(ctx, rel) {
  if (!ctx.added.has(rel)) ctx.added.set(rel, new Set());
  return ctx.added.get(rel);
}

/** The column name an assignment `col = …` / `(a, b) = …` targets. */
function assignmentTargets(assignment) {
  if (assignment[0]?.k === "p" && assignment[0].v === "(") {
    const close = assignment.findIndex((x) => x.k === "p" && x.v === ")");
    return splitTopLevel(assignment.slice(1, close)).map(
      (p) => readName(p, 0).parts[0],
    );
  }
  return [readName(assignment, 0).parts[0]];
}

/**
 * `SET a = …, b = …` up to FROM / WHERE / RETURNING: a rewrite of an existing
 * column, or null when every target is a column this migration added (an expand
 * backfill) on a relation it did not create.
 */
/** The columns `SET a = …, b = …` (up to FROM / WHERE / RETURNING) assigns; null when unreadable. */
function setTargets(setTokens) {
  const stop = setTokens.findIndex(
    (x, k) =>
      ["from", "where", "returning"].includes(word(x)) &&
      topLevel(setTokens.slice(0, k + 1)).at(-1) === x,
  );
  const targets = splitTopLevel(
    stop === -1 ? setTokens : setTokens.slice(0, stop),
  ).flatMap(assignmentTargets);
  return targets.length === 0 || targets.some((c) => !c) ? null : targets;
}

function classifySet(rel, setTokens, ctx) {
  const targets = setTargets(setTokens);
  if (!targets) return "UPDATE whose SET targets the guard cannot read";
  const added = ctx.added.get(rel) ?? new Set();
  const existing = targets.filter((c) => !added.has(c));
  return existing.length
    ? `UPDATE rewrites existing column(s) ${existing.join(", ")} — the data an app rollback reads`
    : null;
}

/**
 * pg_partman's own settings hold no application row an app reads — except its
 * retention columns: with one set, the next maintenance run DROPs old partitions.
 */
function classifyPartmanColumns(columns) {
  if (!columns || columns.length === 0 || columns.some((c) => !c)) {
    return "pg_partman settings the guard cannot read";
  }
  const retention = columns.filter((c) => c.startsWith("retention"));
  return retention.length
    ? `pg_partman ${retention.join(", ")} — the next maintenance run drops old partitions`
    : null;
}

function classifyUpdate(t, ctx) {
  let i = 1;
  if (word(t[i]) === "only") i++;
  const { parts, next } = readName(t, i);
  if (parts.length === 0) return "UPDATE without a readable table name";
  const rel = relationKey(parts);
  if (ctx.created.has(rel)) return null;
  const set = t.findIndex((x, k) => k >= next && word(x) === "set");
  if (set === -1) return "UPDATE without a readable SET";
  if (parts[0] === "partman") {
    return classifyPartmanColumns(setTargets(t.slice(set + 1)));
  }
  return classifySet(rel, t.slice(set + 1), ctx);
}

/** INSERT adds rows; only `ON CONFLICT … DO UPDATE` rewrites existing ones. */
function classifyInsert(t, ctx) {
  const doUpdate = t.findIndex(
    (x, k) => word(x) === "do" && word(t[k + 1]) === "update",
  );
  let i = 1;
  if (word(t[i]) === "into") i++;
  const { parts, next } = readName(t, i);
  if (parts[0] === "partman") {
    if (t[next]?.k !== "p" || t[next].v !== "(") {
      return "INSERT into pg_partman settings without a column list the guard can read";
    }
    const close = t.findIndex((x, k) => k > next && x.k === "p" && x.v === ")");
    const problem = classifyPartmanColumns(
      splitTopLevel(t.slice(next + 1, close)).map(
        (p) => readName(p, 0).parts[0],
      ),
    );
    if (problem || doUpdate === -1) return problem;
    return classifyPartmanColumns(setTargets(t.slice(doUpdate + 3)));
  }
  if (doUpdate === -1) return null;
  if (parts.length === 0) return "INSERT without a readable table name";
  const rel = relationKey(parts);
  if (ctx.created.has(rel)) return null;
  if (word(t[doUpdate + 2]) !== "set")
    return "INSERT … DO UPDATE without a readable SET";
  return classifySet(rel, t.slice(doUpdate + 3), ctx);
}

/** DELETE / TRUNCATE: destroy rows, unless of a table this migration created. */
function classifyRowDestroy(t, ctx) {
  const head = word(t[0]);
  let i = 1;
  if (head === "delete" && word(t[i]) === "from") i++;
  if (head === "truncate" && word(t[i]) === "table") i++;
  if (word(t[i]) === "only") i++;
  const names =
    head === "truncate"
      ? splitTopLevel(
          t.slice(i).filter((x, k, all) => {
            const before = all.slice(0, k + 1);
            return !before.some((y) =>
              ["restart", "continue", "cascade", "restrict"].includes(word(y)),
            );
          }),
        ).map((p) => readName(p, 0).parts)
      : [readName(t, i).parts];
  if (
    names.length &&
    names.every((p) => p.length && ctx.created.has(relationKey(p)))
  ) {
    return null;
  }
  return `${head.toUpperCase()} — destroys existing rows`;
}

/** ALTER TABLE … ALTER [COLUMN] c <rest>. */
function classifyAlterColumn(rel, col, rest, ctx) {
  if (word(rest[0]) === "type" || isWords(rest, 0, "set", "data", "type")) {
    // Widening needs the column's current type, which a migration does not state.
    return "ALTER COLUMN … TYPE — rewrites the column; its current type is not in the migration";
  }
  if (isWords(rest, 0, "drop", "not", "null")) {
    ctx.nullable.add(`${rel}.${col}`);
    return null;
  }
  if (
    isWords(rest, 0, "drop", "default") ||
    isWords(rest, 0, "drop", "identity")
  ) {
    if (ctx.nullable.has(`${rel}.${col}`)) return null;
    return `ALTER COLUMN … ${keywords(rest, 2)} on a column not proven nullable — an app rollback's inserts that omit it fail`;
  }
  return null;
}

/**
 * ADD [COLUMN] …: records the column as new; ADD CONSTRAINT passes. `IF NOT
 * EXISTS` is a no-op on a column that exists, so it records nothing.
 */
function recordAddColumn(rel, action, ctx) {
  let j = 1;
  if (word(action[j]) === "column") j++;
  if (CONSTRAINT_STARTERS.has(word(action[j]))) return null;
  if (isWords(action, j, "if", "not", "exists")) return null;
  if (!action[j] || (action[j].k !== "w" && action[j].k !== "id")) {
    return "ALTER TABLE … ADD without a readable column";
  }
  const col = action[j].v;
  addedSet(ctx, rel).add(col);
  const def = topLevel(action.slice(j + 1));
  const notNull =
    def.some((x, k) => word(x) === "not" && word(def[k + 1]) === "null") ||
    def.some((x) => word(x) === "primary");
  if (!notNull) ctx.nullable.add(`${rel}.${col}`);
  return null;
}

function classifyAlterTable(t, ctx) {
  let i = 2;
  if (isWords(t, i, "if", "exists")) i += 2;
  if (word(t[i]) === "only") i++;
  const { parts, next } = readName(t, i);
  if (parts.length === 0) return "ALTER TABLE without a readable table name";
  const rel = relationKey(parts);
  if (ctx.created.has(rel) || inAgentRo(parts)) return null;
  for (const action of splitTopLevel(t.slice(next))) {
    const head = word(action[0]);
    let problem = null;
    if (head === "add") problem = recordAddColumn(rel, action, ctx);
    else if (head === "drop") {
      if (word(action[1]) !== "constraint")
        problem = "DROP COLUMN — destroys the column's data";
    } else if (head === "rename") {
      // RENAME CONSTRAINT too: the api maps a unique violation by its name.
      problem = `RENAME — ${keywords(action, 3)} breaks an app rollback's queries`;
    } else if (isWords(action, 0, "set", "schema")) {
      problem =
        "SET SCHEMA — moves the table, a rename an app rollback's queries miss";
    } else if (head === "alter") {
      let j = 1;
      if (word(action[j]) === "column") j++;
      const col = action[j]?.v;
      if (!col) problem = "ALTER TABLE … ALTER without a readable column";
      else problem = classifyAlterColumn(rel, col, action.slice(j + 1), ctx);
    }
    if (problem) return problem;
  }
  return null;
}

/**
 * Object kinds whose RENAME breaks a query an app rollback runs — an index's name
 * included: the api maps a unique violation by its constraint / index name.
 */
const RENAME_READ_KINDS = new Set([
  "index",
  "type",
  "schema",
  "view",
  "materialized",
  "function",
  "sequence",
]);

/** ALTER on anything but a table. */
function classifyAlterOther(t) {
  const kind = word(t[1]);
  if (kind === "type") {
    const { parts, next } = readName(t, 2);
    if (inAgentRo(parts)) return null;
    if (isWords(t, next, "rename", "value")) {
      return "ALTER TYPE … RENAME VALUE — an app rollback writes and reads the old value";
    }
    if (word(t[next]) === "rename" || isWords(t, next, "set", "schema")) {
      return `ALTER TYPE … ${keywords(t.slice(next), 2)} — breaks an app rollback's queries`;
    }
    return null;
  }
  if (!RENAME_READ_KINDS.has(kind)) return null;
  let i = kind === "materialized" ? 3 : 2;
  if (isWords(t, i, "if", "exists")) i += 2;
  const { parts } = readName(t, i);
  if (inAgentRo(parts)) return null;
  const top = topLevel(t);
  const setSchema = top.some(
    (x, k) => word(x) === "set" && word(top[k + 1]) === "schema",
  );
  if (hasWord(t, "rename") || setSchema) {
    return `ALTER ${kind.toUpperCase()} … RENAME — breaks an app rollback's queries`;
  }
  return null;
}

/**
 * CREATE never contracts; a plain CREATE TABLE records the table later statements
 * may touch freely. `IF NOT EXISTS` is a no-op on a table that exists, so it
 * proves nothing new.
 */
function recordCreate(t, ctx) {
  let i = 1;
  if (isWords(t, i, "or", "replace")) i += 2;
  if (["temp", "temporary", "unlogged"].includes(word(t[i]))) i++;
  if (word(t[i]) !== "table") return null;
  const j = i + 1;
  if (isWords(t, j, "if", "not", "exists")) return null;
  const { parts } = readName(t, j);
  if (parts.length === 0) return "CREATE TABLE without a readable name";
  ctx.created.add(relationKey(parts));
  return null;
}

/**
 * DROP kinds that hold no data and no name an app rollback's query reads — the
 * same class as ALTER TABLE … DROP CONSTRAINT. Every other kind holds outside
 * `agent_ro` (a table only when this migration did not create it).
 */
const DROP_PASS_KINDS = new Set(["index", "trigger", "policy"]);

/** Two-word DROP kinds: `MATERIALIZED VIEW`, `FOREIGN TABLE`, … */
const DROP_TWO_WORD_KINDS = new Set([
  "materialized",
  "foreign",
  "event",
  "text",
]);

function classifyDrop(t, ctx) {
  const kind = word(t[1]);
  if (kind === "owned") {
    return "DROP OWNED — drops every object the role owns";
  }
  let i = DROP_TWO_WORD_KINDS.has(kind) ? 3 : 2;
  const label = keywords(t.slice(1, i), 2);
  if (word(t[i]) === "concurrently") i++;
  if (isWords(t, i, "if", "exists")) i += 2;
  const names = splitTopLevel(topLevel(t.slice(i)))
    .map((p) => readName(p, 0).parts)
    .filter((p) => p.length);
  if (names.length === 0) return `DROP ${label} without a readable name`;
  const outside = names.filter((p) => !inAgentRo(p));
  if (outside.length === 0) return null;
  const list = (ps) => ps.map((p) => p.join(".")).join(", ");
  if (hasWord(t, "cascade")) {
    return `DROP ${label} … CASCADE — also drops every object that depends on ${list(outside)}`;
  }
  if (DROP_PASS_KINDS.has(kind)) return null;
  const contracting = outside.filter(
    (p) => !(kind === "table" && ctx.created.has(relationKey(p))),
  );
  return contracting.length
    ? `DROP ${label} — destroys ${list(contracting)}`
    : null;
}

/** Words before `(` that open a clause, a list or a subquery, not a function call. */
const NOT_CALLS = new Set([
  "all",
  "and",
  "any",
  "array",
  "as",
  "by",
  "case",
  "else",
  "exists",
  "filter",
  "from",
  "in",
  "into",
  "join",
  "lateral",
  "not",
  "on",
  "or",
  "over",
  "row",
  "select",
  "some",
  "then",
  "union",
  "using",
  "values",
  "when",
  "where",
  "with",
  "within",
]);

/**
 * Functions a SELECT / PERFORM may call: PostgreSQL built-ins that compute, read or
 * set a sequence, and pg_partman's `create_parent` (it creates partitions). Any other
 * function may change data the guard cannot see, so its call holds.
 */
const READ_ONLY_CALLS = new Set([
  "abs",
  "array_agg",
  "array_length",
  "avg",
  "bool_and",
  "bool_or",
  "btrim",
  "cardinality",
  "ceil",
  "char_length",
  "coalesce",
  "concat",
  "concat_ws",
  "count",
  "current_setting",
  "date_trunc",
  "extract",
  "floor",
  "format",
  "format_type",
  "gen_random_uuid",
  "generate_series",
  "greatest",
  "json_agg",
  "json_build_array",
  "json_build_object",
  "jsonb_agg",
  "jsonb_array_elements",
  "jsonb_array_elements_text",
  "jsonb_array_length",
  "jsonb_build_array",
  "jsonb_build_object",
  "jsonb_each",
  "jsonb_each_text",
  "jsonb_object_agg",
  "jsonb_typeof",
  "least",
  "left",
  "length",
  "lower",
  "max",
  "md5",
  "min",
  "now",
  "nextval",
  "nullif",
  "partman.create_parent",
  "position",
  "quote_ident",
  "quote_literal",
  "regexp_replace",
  "replace",
  "right",
  "round",
  "row_number",
  "setval",
  "split_part",
  "string_agg",
  "substr",
  "substring",
  "sum",
  "to_char",
  "to_json",
  "to_jsonb",
  "to_regclass",
  "to_regtype",
  "trim",
  "unnest",
  "upper",
]);

/** The functions a statement calls (`name(` / `schema.name(`), outside casts. */
function calledFunctions(t) {
  const out = [];
  for (let k = 0; k < t.length - 1; k++) {
    const x = t[k];
    if ((x.k !== "w" && x.k !== "id") || t[k + 1].k !== "p") continue;
    if (t[k + 1].v !== "(") continue;
    const prev = t[k - 1];
    // `::numeric(10, 2)` / `CAST(x AS varchar(8))` name a type, not a call.
    if (prev?.k === "p" && prev.v === ":") continue;
    if (word(prev) === "as" || (x.k === "w" && NOT_CALLS.has(x.v))) continue;
    const qualified = prev?.k === "p" && prev.v === "." && t[k - 2];
    const name = qualified ? `${t[k - 2].v}.${x.v}` : x.v;
    out.push(name.replace(/^pg_catalog\./, ""));
  }
  return out;
}

/** SELECT / PERFORM: a read, unless it calls a function outside READ_ONLY_CALLS. */
function classifySelect(t) {
  const unknown = [
    ...new Set(calledFunctions(t).filter((f) => !READ_ONLY_CALLS.has(f))),
  ];
  return unknown.length
    ? `${word(t[0]).toUpperCase()} calls ${unknown.join(", ")} — a function the guard cannot read`
    : null;
}

/** `WITH … ` — a data-modifying CTE rewrites or destroys rows. */
function classifyWith(t) {
  const modifying = t.find(
    (x, k) =>
      ["delete", "update", "truncate"].includes(word(x)) &&
      !["for", "on", "do"].includes(word(t[k - 1])),
  );
  return modifying
    ? `WITH … ${modifying.v.toUpperCase()} — a data-modifying CTE`
    : classifySelect(t);
}

/** Words after which a PL/pgSQL body starts a new statement. */
const PLPGSQL_STATEMENT_START = new Set(["begin", "then", "else", "loop"]);

/** The index of the `)` closing the `(` at `open`. */
function closingParen(t, open) {
  let depth = 0;
  for (let k = open; k < t.length; k++) {
    if (t[k].k === "p" && t[k].v === "(") depth++;
    if (t[k].k === "p" && t[k].v === ")" && --depth === 0) return k;
  }
  return -1;
}

/**
 * The SQL an `EXECUTE` runs, or null when the guard cannot read it. Readable: a
 * lone literal, or `format()` of a literal template whose only placeholders are
 * `%I` / `%L` — they fill a quoted name or value, never SQL text (`%s` does).
 * Anything after it but `USING` (a `||`, …) makes the SQL dynamic.
 */
function executedSql(t) {
  let sql;
  let after;
  let placeholders = false;
  if (t[1]?.k === "str" || t[1]?.k === "dol") {
    sql = t[1].v;
    after = 2;
  } else if (word(t[1]) === "format" && t[2]?.v === "(" && t[3]?.k === "str") {
    const template = t[3].v.replace(/%%/g, "");
    if (/%(?![IL])/.test(template)) return null;
    placeholders = /%[IL]/.test(template);
    sql = template.replace(/%[IL]/g, (m) => (m === "%L" ? "'p'" : "p"));
    after = closingParen(t, 2) + 1;
    if (after === 0) return null;
  } else return null;
  if (t[after] && word(t[after]) !== "using") return null;
  return { sql, placeholders };
}

/** A copy of `ctx`: what a placeholder-named statement creates proves nothing. */
function scratchCtx(ctx) {
  return {
    created: new Set(ctx.created),
    added: new Map([...ctx.added].map(([rel, cols]) => [rel, new Set(cols)])),
    nullable: new Set(ctx.nullable),
  };
}

function classifyExecute(stmt, ctx) {
  const executed = executedSql(stmt);
  if (executed === null) return "EXECUTE of dynamic SQL the guard cannot read";
  let tokens;
  try {
    tokens = tokenize(executed.sql);
  } catch (e) {
    return `EXECUTE is unparseable (${e.message})`;
  }
  const into = executed.placeholders ? scratchCtx(ctx) : ctx;
  return (
    statements(tokens)
      .map((s) => classifyStatement(s, into))
      .find(Boolean) ?? null
  );
}

/** Statement heads read only inside a PL/pgSQL body: CALL holds, PERFORM is a SELECT. */
const PLPGSQL_ONLY_KINDS = new Set(["call", "perform"]);

function classifyDo(t, ctx) {
  const body = t.find((x) => x.k === "dol" || x.k === "str");
  if (!body) return "DO block without a readable body";
  let inner;
  try {
    inner = tokenize(body.v);
  } catch (e) {
    return `DO block is unparseable (${e.message})`;
  }
  for (let k = 0; k < inner.length; k++) {
    const prev = inner[k - 1];
    const atStart =
      k === 0 || isBoundary(prev) || PLPGSQL_STATEMENT_START.has(word(prev));
    const head = word(inner[k]);
    if (
      !atStart ||
      !(STATEMENT_KINDS.has(head) || PLPGSQL_ONLY_KINDS.has(head))
    )
      continue;
    let end = inner.findIndex((x, m) => m > k && isBoundary(x));
    if (end === -1) end = inner.length;
    const stmt = inner.slice(k, end);
    const problem =
      head === "execute"
        ? classifyExecute(stmt, ctx)
        : classifyStatement(stmt, ctx);
    if (problem) return `DO block: ${problem}`;
    k = end;
  }
  return null;
}

/** Statement heads the classifier reads; anything else holds as unparseable. */
const STATEMENT_KINDS = new Set([
  "alter",
  "comment",
  "create",
  "delete",
  "do",
  "drop",
  "execute",
  "grant",
  "insert",
  "revoke",
  "select",
  "truncate",
  "update",
  "with",
]);

/** One statement's hold reason, or null when it is not contracting. */
function classifyStatement(t, ctx) {
  const head = word(t[0]);
  switch (head) {
    case "create":
      return recordCreate(t, ctx);
    case "alter":
      return word(t[1]) === "table"
        ? classifyAlterTable(t, ctx)
        : classifyAlterOther(t);
    case "drop":
      return classifyDrop(t, ctx);
    case "update":
      return classifyUpdate(t, ctx);
    case "insert":
      return classifyInsert(t, ctx);
    case "delete":
    case "truncate":
      return classifyRowDestroy(t, ctx);
    case "with":
      return classifyWith(t);
    case "do":
      return classifyDo(t, ctx);
    case "select":
    case "perform":
      return classifySelect(t);
    case "grant":
    case "revoke":
    case "comment":
      return null;
    default:
      return `statement the guard cannot read (${head ? head.toUpperCase() : t[0].v})`;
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
 * @returns {{contracting: boolean, holds: Array<{statement: string, reason: string}>}}
 */
export function classifyMigration(sql) {
  let tokens;
  try {
    tokens = tokenize(String(sql ?? ""));
  } catch (e) {
    return {
      contracting: true,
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
  const ctx = { created: new Set(), added: new Map(), nullable: new Set() };
  const holds = [];
  for (const t of statements(tokens)) {
    const reason = classifyStatement(t, ctx);
    if (reason) holds.push({ statement: statementText(sql, t), reason });
  }
  return { contracting: holds.length > 0, holds };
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
        `${held.length} contracting migration(s) hold the release for the owner's word: ` +
        `${lines.join("; ")} — a manual release dispatch whose owner_quote names the migration file ` +
        `(${held.map((h) => `\`${h.file.replace(/\.sql$/, "")}\``).join(", ")}) releases it`,
    };
  }
  const safeCount = changes.length - released.length;
  return {
    ok: true,
    line:
      `${safeCount} migration(s) non-contracting` +
      (released.length
        ? `; ${released.join(", ")} released by the owner's word`
        : ""),
  };
}
