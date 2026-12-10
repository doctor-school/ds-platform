// tools/deploy/migration-guard.mjs — the release pre-flight's migration guard (#4649).
// Spec: apps/docs/content/specs/tech/2026-07-15-release-cycle-context-freshness-design-en.md
// §10.12 «Guardrails required before switch-on» item 1; runbook: skill
// `run-prod-deploy` checklist item 4.
//
// Every migration file in `<deployed>..<target>` is parsed by the PostgreSQL 17
// parser (libpg_query) and classified on its AST against an ALLOWLIST: a statement
// passes only when its node type and options are proven expand-safe; every other
// node — and SQL the parser cannot read — holds the release as contracting until a
// manual dispatch carries an `owner_quote` naming that migration file. An allowlist
// rather than a list of destructive shapes, because a denylist misses the shapes
// nobody enumerated (three review rounds of PR #4663 each found new ones). Whether
// a migration APPLIES on real data is not the guard's question: the release
// rehearsal (`infra/deploy/bin/rehearse-migration.py`) replays it on a restored copy.

import { Buffer } from "node:buffer";

/** Where drizzle-kit writes the migrations the box-side `migrate` applies. */
export const MIGRATIONS_DIR = "apps/api/drizzle";

const MIGRATION_FILE = /^[^/]+\.sql$/;

/** Statement text named in a hold, collapsed to one line. */
const STATEMENT_MAX = 160;

/**
 * drizzle-orm's migrator splits a file on this raw text — no SQL awareness, so also
 * inside a comment or mid-line — and runs each chunk as one query.
 */
const BREAKPOINT = "--> statement-breakpoint";

/**
 * Functions a statement may call: PostgreSQL built-ins that compute, read or set a
 * sequence, and pg_partman's `create_parent` (it creates partitions). Any other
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

/** Statements that only add an object, whatever their options. */
const ADDITIVE = new Set([
  "CreateSeqStmt",
  "GrantStmt",
  "GrantRoleStmt",
  "CommentStmt",
  "CreateRoleStmt",
  "CreateExtensionStmt",
  "CreateTrigStmt",
  "CreateFunctionStmt",
  "CreateEnumStmt",
  "CompositeTypeStmt",
  "CreateDomainStmt",
]);

/** A nested statement of these kinds changes rows (a data-modifying CTE). */
const DATA_MODIFYING = new Set([
  "InsertStmt",
  "UpdateStmt",
  "DeleteStmt",
  "MergeStmt",
]);

/** DROP kinds that hold no data and no name a rolled-back app reads by value. */
const DROP_PASS_KINDS = new Set([
  "OBJECT_INDEX",
  "OBJECT_TRIGGER",
  "OBJECT_POLICY",
]);

/** The PL/pgSQL statements a DO block may hold; their SQL and expressions are classified too. */
const PLPGSQL_STATEMENTS = new Set([
  "PLpgSQL_stmt_block",
  "PLpgSQL_stmt_assign",
  "PLpgSQL_stmt_if",
  "PLpgSQL_stmt_case",
  "PLpgSQL_stmt_loop",
  "PLpgSQL_stmt_while",
  "PLpgSQL_stmt_fori",
  "PLpgSQL_stmt_fors",
  "PLpgSQL_stmt_forc",
  "PLpgSQL_stmt_foreach_a",
  "PLpgSQL_stmt_exit",
  "PLpgSQL_stmt_return",
  "PLpgSQL_stmt_return_query",
  "PLpgSQL_stmt_raise",
  "PLpgSQL_stmt_assert",
  "PLpgSQL_stmt_execsql",
  "PLpgSQL_stmt_dynexecute",
  "PLpgSQL_stmt_dynfors",
  "PLpgSQL_stmt_getdiag",
  "PLpgSQL_stmt_open",
  "PLpgSQL_stmt_fetch",
  "PLpgSQL_stmt_close",
  "PLpgSQL_stmt_perform",
  "PLpgSQL_stmt_call",
]);

/** SQL words for the ALTER TABLE subcommands a hold names. */
const AT_LABEL = {
  AT_AddColumn: "ADD COLUMN",
  AT_DropColumn: "DROP COLUMN",
  AT_AlterColumnType: "ALTER COLUMN … TYPE",
  AT_ColumnDefault: "DROP DEFAULT",
  AT_SetNotNull: "SET NOT NULL",
  AT_AddIdentity: "ADD GENERATED … AS IDENTITY",
  AT_DropIdentity: "DROP IDENTITY",
  AT_DropConstraint: "DROP CONSTRAINT",
  AT_DetachPartition: "DETACH PARTITION",
  AT_AttachPartition: "ATTACH PARTITION",
  AT_EnableRowSecurity: "ENABLE ROW LEVEL SECURITY",
  AT_DisableTrig: "DISABLE TRIGGER",
  AT_ChangeOwner: "OWNER TO",
};

let parserPromise;

/**
 * The PostgreSQL 17 parser, loaded on first use: `deploy-prod.yml` installs it for
 * the release pre-flight only, and every other release-runner subcommand runs
 * without an install.
 */
function loadParser() {
  parserPromise ??= import("@libpg-query/parser").then(async (m) => {
    await m.loadModule();
    return m;
  });
  return parserPromise;
}

const message = (e) => (e instanceof Error ? e.message : String(e));

/** The statement as a hold names it: one line, its leading comments dropped (display only). */
function collapse(text) {
  let s = String(text).trimStart();
  for (;;) {
    if (s.startsWith("--")) {
      const nl = s.indexOf("\n");
      s = nl < 0 ? "" : s.slice(nl + 1).trimStart();
    } else if (s.startsWith("/*") && s.includes("*/")) {
      s = s.slice(s.indexOf("*/") + 2).trimStart();
    } else break;
  }
  const t = (s || String(text)).replace(/\s+/g, " ").trim();
  return t.length > STATEMENT_MAX ? `${t.slice(0, STATEMENT_MAX - 1)}…` : t;
}

/** Every AST node `{Type: {...}}` below `value` (its own wrapper excluded). */
function* nodes(value) {
  if (Array.isArray(value)) {
    for (const v of value) yield* nodes(v);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [k, v] of Object.entries(value)) {
    if (v && typeof v === "object" && !Array.isArray(v) && /^[A-Z]/.test(k)) {
      yield [k, v];
    }
    yield* nodes(v);
  }
}

const svals = (list) => (list ?? []).map((n) => n.String?.sval ?? "?");

function funcName(funcname) {
  return svals(funcname)
    .join(".")
    .replace(/^pg_catalog\./, "");
}

const schemaOf = (rv) => rv.schemaname ?? "public";
const relName = (rv) => `${schemaOf(rv)}.${rv.relname}`;

/** `[schema?, name]` parts → the relation key `schema.name`. */
function relKey(parts) {
  return parts.length === 1 ? `public.${parts[0]}` : parts.slice(-2).join(".");
}

/** Name parts of a DROP object (a qualified name, a type, a function signature). */
function dropParts(o) {
  if (o.List) return svals(o.List.items);
  if (o.String) return [o.String.sval];
  if (o.TypeName) return svals(o.TypeName.names);
  if (o.ObjectWithArgs) return svals(o.ObjectWithArgs.objname);
  return null;
}

/**
 * Holds for every function call outside READ_ONLY_CALLS and every nested
 * data-modifying statement under `tree`.
 */
function expressionHolds(tree) {
  const out = [];
  for (const [type, node] of nodes(tree)) {
    if (type === "FuncCall") {
      const name = funcName(node.funcname);
      if (!READ_ONLY_CALLS.has(name)) {
        out.push(`FuncCall ${name}() — not a built-in on the allowlist`);
      }
    } else if (DATA_MODIFYING.has(type)) {
      out.push(`${type} in a nested query — a data-modifying CTE`);
    }
  }
  return out;
}

function addedColumns(ctx, rel) {
  if (!ctx.added.has(rel)) ctx.added.set(rel, new Set());
  return ctx.added.get(rel);
}

/** A column NOT NULL / PRIMARY KEY, and whether a value is supplied for an insert that omits it. */
function columnShape(colDef) {
  const types = (colDef.constraints ?? []).map((c) => c.Constraint?.contype);
  return {
    notNull:
      types.includes("CONSTR_NOTNULL") || types.includes("CONSTR_PRIMARY"),
    supplied:
      types.includes("CONSTR_DEFAULT") ||
      types.includes("CONSTR_IDENTITY") ||
      types.includes("CONSTR_GENERATED"),
  };
}

function classifyAlterTable(node, ctx, scope) {
  const rel = node.relation ? relName(node.relation) : "?";
  if (node.objtype !== "OBJECT_TABLE") {
    const kind = String(node.objtype).replace(/^OBJECT_/, "");
    return [
      `AlterTableStmt ALTER ${kind} ${rel} — only ALTER TABLE is on the allowlist`,
    ];
  }
  // A table this migration created holds no rows and no previous release reads it.
  if (ctx.created.has(rel)) return [];
  const out = [];
  for (const { AlterTableCmd: cmd } of node.cmds ?? []) {
    const at = `AlterTableStmt ${rel} ${cmd.subtype}`;
    switch (cmd.subtype) {
      case "AT_AddColumn": {
        const col = cmd.def.ColumnDef;
        const { notNull, supplied } = columnShape(col);
        // A DEFAULT / GENERATED expression runs for every existing row.
        out.push(...expressionHolds(col));
        if (notNull && !supplied) {
          out.push(
            `${at} (ADD COLUMN ${col.colname} NOT NULL) without a DEFAULT — the previous release's inserts omit it`,
          );
        }
        if (!cmd.missing_ok && scope.record) {
          addedColumns(ctx, rel).add(col.colname);
          if (supplied) ctx.defaulted.add(`${rel}.${col.colname}`);
        }
        break;
      }
      case "AT_AddConstraint":
        // A CHECK expression runs for every existing row.
        out.push(...expressionHolds(cmd.def));
        break;
      case "AT_ColumnDefault":
        if (!cmd.def) {
          out.push(
            `${at} (DROP DEFAULT ${cmd.name}) — only SET DEFAULT is on the allowlist`,
          );
          break;
        }
        out.push(...expressionHolds(cmd.def));
        if (scope.record) ctx.defaulted.add(`${rel}.${cmd.name}`);
        break;
      case "AT_SetNotNull":
        if (!ctx.defaulted.has(`${rel}.${cmd.name}`)) {
          out.push(
            `${at} (SET NOT NULL ${cmd.name}) without a DEFAULT this migration sets — the previous release's inserts omit it`,
          );
        }
        break;
      case "AT_DropNotNull":
        break;
      case "AT_DropConstraint":
        if (cmd.behavior === "DROP_CASCADE") {
          out.push(
            `${at} (DROP CONSTRAINT ${cmd.name} CASCADE) — drops every dependent object`,
          );
        }
        break;
      default: {
        const label = AT_LABEL[cmd.subtype];
        const name = cmd.name ?? cmd.def?.ColumnDef?.colname ?? "";
        out.push(
          `${at}${label ? ` (${label}${name ? ` ${name}` : ""})` : ""} — not on the allowlist`,
        );
      }
    }
  }
  return out;
}

const retentionTargets = (names) =>
  names.filter((n) => n && n.toLowerCase().includes("retention"));

function classifyInsert(node) {
  const rel = relName(node.relation);
  const out = expressionHolds(node);
  if (node.onConflictClause?.action === "ONCONFLICT_UPDATE") {
    out.push(
      `InsertStmt ${rel} ON CONFLICT DO UPDATE — rewrites existing rows`,
    );
  }
  if (schemaOf(node.relation) === "partman") {
    const cols = (node.cols ?? []).map((c) => c.ResTarget?.name);
    if (cols.length === 0) {
      out.push(
        `InsertStmt ${rel} without a column list — cannot prove it sets no retention`,
      );
    }
    const retention = retentionTargets(cols);
    if (retention.length) {
      out.push(
        `InsertStmt ${rel} sets ${retention.join(", ")} — pg_partman retention drops partitions`,
      );
    }
  }
  return out;
}

function classifyUpdate(node, ctx) {
  const rel = relName(node.relation);
  const out = expressionHolds(node);
  const cols = (node.targetList ?? []).map((t) => t.ResTarget?.name);
  if (schemaOf(node.relation) === "partman") {
    // pg_partman tuning; only its retention settings destroy data (they drop partitions).
    const retention = retentionTargets(cols);
    if (retention.length) {
      out.push(
        `UpdateStmt ${rel} SET ${retention.join(", ")} — pg_partman retention drops partitions`,
      );
    }
    return out;
  }
  if (ctx.created.has(rel)) return out;
  const added = ctx.added.get(rel) ?? new Set();
  const existing = cols.filter((c) => !added.has(c));
  if (existing.length) {
    out.push(
      `UpdateStmt ${rel} SET ${existing.join(", ")} — rewrites column(s) that existed before this migration`,
    );
  }
  return out;
}

function classifyDrop(node, ctx) {
  const kind = String(node.removeType)
    .replace(/^OBJECT_/, "")
    .replace(/_/g, " ");
  const parts = (node.objects ?? []).map(dropParts);
  const label = `DropStmt DROP ${kind} ${parts.map((p) => (p ? p.join(".") : "?")).join(", ")}`;
  if (node.behavior === "DROP_CASCADE") {
    return [`${label} CASCADE — drops every dependent object`];
  }
  if (DROP_PASS_KINDS.has(node.removeType)) return [];
  const inAgentRo =
    node.removeType === "OBJECT_SCHEMA"
      ? parts.every((p) => p?.length === 1 && p[0] === "agent_ro")
      : parts.every((p) => p?.length === 2 && p[0] === "agent_ro");
  if (inAgentRo) return [];
  if (
    node.removeType === "OBJECT_TABLE" &&
    parts.every((p) => p && ctx.created.has(relKey(p)))
  ) {
    return [];
  }
  return [
    `${label} — only an agent_ro object, an index / trigger / policy, or a table this migration created may be dropped`,
  ];
}

/** Holds of a PL/pgSQL expression, by the mode the PL/pgSQL parser read it in. */
function plpgsqlExprHolds(expr, ctx) {
  const q = expr.query ?? "";
  switch (expr.parseMode ?? 0) {
    case 0: // a whole SQL statement
      return sqlHolds(q, ctx, { record: false });
    case 2: // an expression
      return selectExprHolds(`SELECT ${q}`, ctx);
    case 3:
    case 4:
    case 5: // `target := expression`
      return selectExprHolds(`SELECT ${q.replace(":=", "=")}`, ctx);
    default:
      return [
        `PL/pgSQL expression in parse mode ${expr.parseMode} — not readable`,
      ];
  }
}

function selectExprHolds(sql, ctx) {
  try {
    return expressionHolds(ctx.parser.parseSync(sql).stmts);
  } catch (e) {
    return [`unparseable expression (${collapse(sql)}) — ${message(e)}`];
  }
}

/**
 * Dynamic SQL is readable only as a lone string literal; its content then passes
 * the same allowlist, and nothing it creates counts as created by this migration.
 */
function dynamicHolds(expr, ctx) {
  let literal;
  try {
    const [s] = ctx.parser.parseSync(`SELECT ${expr.query}`).stmts;
    const select = s.stmt.SelectStmt;
    const keys = Object.keys(select).filter(
      (k) => !["targetList", "limitOption", "op"].includes(k),
    );
    if (keys.length === 0 && select.targetList.length === 1) {
      literal = select.targetList[0].ResTarget.val?.A_Const?.sval?.sval;
    }
  } catch {
    literal = undefined;
  }
  if (literal === undefined) {
    return [
      `EXECUTE of dynamic SQL (${collapse(expr.query)}) — only a lone string literal is readable`,
    ];
  }
  return sqlHolds(literal, ctx, { record: false }).map((r) => `EXECUTE: ${r}`);
}

function classifyDo(node, text, ctx) {
  const lang = (node.args ?? []).find((a) => a.DefElem?.defname === "language")
    ?.DefElem.arg?.String?.sval;
  if (lang && lang.toLowerCase() !== "plpgsql") {
    return [`DoStmt LANGUAGE ${lang} — only a PL/pgSQL block is readable`];
  }
  let funcs;
  try {
    funcs = ctx.parser.parsePlPgSQLSync(text).plpgsql_funcs ?? [];
  } catch (e) {
    return [`DoStmt — unparseable PL/pgSQL (${message(e)})`];
  }
  if (funcs.length !== 1) return ["DoStmt — unparseable PL/pgSQL"];
  const out = [];
  for (const [type, n] of nodes(funcs[0])) {
    if (type.startsWith("PLpgSQL_stmt_") && !PLPGSQL_STATEMENTS.has(type)) {
      out.push(`${type} — not on the allowlist`);
    }
    if (type === "PLpgSQL_stmt_dynexecute" || type === "PLpgSQL_stmt_dynfors") {
      out.push(...dynamicHolds(n.query.PLpgSQL_expr, ctx));
    }
    if (
      (type === "PLpgSQL_stmt_open" || type === "PLpgSQL_stmt_return_query") &&
      n.dynquery
    ) {
      out.push(...dynamicHolds(n.dynquery.PLpgSQL_expr, ctx));
    }
    if (type === "PLpgSQL_expr") out.push(...plpgsqlExprHolds(n, ctx));
  }
  return out.map((r) => `DO block: ${r}`);
}

/**
 * The holds of one parsed statement. `scope.record` is false inside a DO block or
 * dynamic SQL: a create there may be conditional or its name unknown, so it never
 * proves an object new.
 */
function classifyStatement(type, node, text, ctx, scope) {
  if (ADDITIVE.has(type)) return [];
  switch (type) {
    case "CreateStmt":
      if (!node.if_not_exists && scope.record) {
        ctx.created.add(relName(node.relation));
      }
      return [];
    case "CreateSchemaStmt":
      return (node.schemaElts ?? []).flatMap((e) => {
        const [[t, n]] = Object.entries(e);
        return classifyStatement(t, n, text, ctx, scope);
      });
    case "IndexStmt":
      // Index expressions and a partial-index predicate run for every existing row.
      return expressionHolds([node.indexParams, node.whereClause]);
    case "ViewStmt":
      if (schemaOf(node.view) === "agent_ro" || !node.replace) return [];
      return [
        `ViewStmt CREATE OR REPLACE VIEW ${relName(node.view)} — only an agent_ro view may be replaced`,
      ];
    case "AlterEnumStmt":
      return node.oldVal
        ? [
            `AlterEnumStmt ${svals(node.typeName).join(".")} RENAME VALUE '${node.oldVal}' TO '${node.newVal}' — only ADD VALUE is on the allowlist`,
          ]
        : [];
    case "AlterTableStmt":
      return classifyAlterTable(node, ctx, scope);
    case "InsertStmt":
      return classifyInsert(node);
    case "UpdateStmt":
      return classifyUpdate(node, ctx);
    case "SelectStmt": {
      const out = expressionHolds(node);
      if (node.intoClause) {
        out.push("SelectStmt … INTO — creates and fills a table");
      }
      return out;
    }
    case "CallStmt": {
      const name = funcName(node.funccall?.funcname);
      const out = expressionHolds(node.funccall?.args);
      if (!READ_ONLY_CALLS.has(name)) {
        out.push(`CallStmt CALL ${name}() — not a built-in on the allowlist`);
      }
      return out;
    }
    case "DropStmt":
      return classifyDrop(node, ctx);
    case "DeleteStmt": {
      const rel = relName(node.relation);
      return ctx.created.has(rel)
        ? expressionHolds(node)
        : [`DeleteStmt ${rel} — destroys existing rows`];
    }
    case "TruncateStmt": {
      const rels = (node.relations ?? []).map((r) => relName(r.RangeVar));
      return rels.every((r) => ctx.created.has(r))
        ? []
        : [`TruncateStmt ${rels.join(", ")} — destroys existing rows`];
    }
    case "DoStmt":
      return classifyDo(node, text, ctx);
    case "RenameStmt": {
      const target = node.relation
        ? relName(node.relation)
        : (dropParts(node.object ?? {}) ?? []).join(".");
      const from = node.subname ? ` ${node.subname}` : "";
      return [
        `RenameStmt ${node.renameType} ${target}${from} → ${node.newname} — a rename is not on the allowlist`,
      ];
    }
    default:
      return [`${type} — not on the allowlist`];
  }
}

/** Holds of a SQL text: every statement in it, or the parse error. */
function sqlHolds(sql, ctx, scope) {
  let stmts;
  try {
    stmts = ctx.parser.parseSync(sql).stmts ?? [];
  } catch (e) {
    return [`unparseable SQL (${collapse(sql)}) — ${message(e)}`];
  }
  const bytes = Buffer.from(sql, "utf8");
  return stmts.flatMap((s) => {
    const [[type, node]] = Object.entries(s.stmt);
    return classifyStatement(type, node, stmtText(bytes, s), ctx, scope);
  });
}

/** A statement's own text — libpg_query locates it in bytes, not characters. */
function stmtText(bytes, s) {
  const start = s.stmt_location ?? 0;
  const slice = s.stmt_len
    ? bytes.subarray(start, start + s.stmt_len)
    : bytes.subarray(start);
  return slice.toString("utf8");
}

/**
 * Classify one migration's SQL.
 *
 * @param {string} sql
 * @returns {Promise<{contracting: boolean, holds: Array<{statement: string, reason: string}>}>}
 */
export async function classifyMigration(sql) {
  const parser = await loadParser();
  const ctx = {
    parser,
    created: new Set(),
    added: new Map(),
    defaulted: new Set(),
  };
  const holds = [];
  for (const chunk of String(sql ?? "").split(BREAKPOINT)) {
    if (chunk.trim() === "") continue;
    let stmts;
    try {
      stmts = parser.parseSync(chunk).stmts ?? [];
    } catch (e) {
      holds.push({
        statement: collapse(chunk),
        reason: `unparseable SQL — ${message(e)}`,
      });
      continue;
    }
    const bytes = Buffer.from(chunk, "utf8");
    for (const s of stmts) {
      const [[type, node]] = Object.entries(s.stmt);
      const text = stmtText(bytes, s);
      const reasons = classifyStatement(type, node, text, ctx, {
        record: true,
      });
      for (const reason of new Set(reasons)) {
        holds.push({ statement: collapse(text), reason });
      }
    }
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
 * @returns {Promise<{ok: true, line: string} | {ok: false, reason: string}>}
 */
export async function migrationGuard({ list, ownerQuote }) {
  let changes;
  try {
    changes = list();
  } catch (e) {
    return {
      ok: false,
      reason: `cannot enumerate the migrations of the range: ${message(e)}`,
    };
  }
  if (changes.length === 0) {
    return { ok: true, line: "no migration in the range" };
  }
  const held = [];
  const released = [];
  for (const c of changes) {
    let holds;
    if (c.status === "A") {
      try {
        ({ holds } = await classifyMigration(c.sql));
      } catch (e) {
        // The parser itself is missing or broken: nothing was classified, so fail closed.
        return {
          ok: false,
          reason: `cannot classify ${c.file} — the SQL parser @libpg-query/parser did not load (${message(e)}); the release pre-flight installs it with \`pnpm install --frozen-lockfile --filter .\``,
        };
      }
    } else {
      holds = [
        {
          statement: `${c.status} ${MIGRATIONS_DIR}/${c.file}`,
          reason:
            c.status === "D"
              ? "an already-shipped migration file was deleted"
              : "an already-shipped migration file was modified",
        },
      ];
    }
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
