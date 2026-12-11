// tools/deploy/migration-guard.mjs — the release pre-flight's migration guard (#4649).
// Spec: apps/docs/content/specs/tech/2026-07-15-release-cycle-context-freshness-design-en.md
// §10.12 «Guardrails required before switch-on» item 1; runbook: skill
// `run-prod-deploy` checklist item 4.
//
// Every migration file in `<deployed>..<target>` is parsed by the PostgreSQL 17
// parser (libpg_query) and classified on its AST against an ALLOWLIST: a statement
// passes only when its node type and options are proven expand-safe; every other
// node — and SQL the parser cannot read — holds the release as contracting unless the
// register `apps/api/migration-review.json` carries its reviewed decision (#4704). An allowlist
// rather than a list of destructive shapes, because a denylist misses the shapes
// nobody enumerated (three review rounds of PR #4663 each found new ones). Whether
// a migration APPLIES on real data is not the guard's question: the release
// rehearsal (`infra/deploy/bin/rehearse-migration.py`) replays it on a restored copy.
//
// Threat model: the guard catches an honest mistake, structurally — anything it
// cannot prove additive holds. A migration deliberately disguised to slip past it
// is caught by PR review and Mode (a), not by the guard.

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
  "jsonb_object_keys",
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
  "to_tsvector",
  "timezone",
  "trim",
  "txid_current",
  "unnest",
  "upper",
]);

/** Statements that only add an object, whatever their options. */
const ADDITIVE = new Set([
  "CreateSeqStmt",
  "CommentStmt",
  "CreateExtensionStmt",
  "CreateEnumStmt",
  "CompositeTypeStmt",
]);

/** Role attributes that bypass the app's privileges or its row security. */
const ROLE_POWERS = new Set([
  "superuser",
  "bypassrls",
  "createrole",
  "isreplication",
]);

/** CREATE ROLE options that make a membership (IN ROLE, ROLE, ADMIN). */
const ROLE_MEMBERSHIPS = new Set(["addroleto", "rolemembers", "adminmembers"]);

/** A nested statement of these kinds changes rows (a data-modifying CTE). */
const DATA_MODIFYING = new Set([
  "InsertStmt",
  "UpdateStmt",
  "DeleteStmt",
  "MergeStmt",
]);

/**
 * DROP kinds that hold no data and no name a rolled-back app relies on. An index is
 * not one: it may be the unique index a previous release's `ON CONFLICT` targets.
 */
const DROP_PASS_KINDS = new Set(["OBJECT_TRIGGER", "OBJECT_POLICY"]);

/**
 * drizzle-kit's name suffixes for a foreign key and a CHECK: dropping either only
 * relaxes what the previous release may write.
 */
const RELAXING_SUFFIXES = ["_fk", "_check"];

/** `CreateTrigStmt.timing` bits (PostgreSQL `TRIGGER_TYPE_BEFORE` / `_INSTEAD`). */
const TRIGGER_BEFORE = 2;
const TRIGGER_INSTEAD = 64;

/** PL/pgSQL `RAISE` levels from ERROR (EXCEPTION, the default) up abort the write. */
const ELOG_ERROR = 21;

/** The `blockingOf` kinds that still refuse a write from an AFTER trigger. */
const REFUSES_AFTER = new Set(["raises", "asserts"]);

/** How deep the guard follows calls among this migration's functions; deeper counts as refusing. */
const CALL_DEPTH = 8;

/**
 * Constraint kinds whose drop and same-name re-add cannot restore lost uniqueness: an
 * honest author re-adds a widened CHECK / FK as the kind it was.
 */
const READD_KINDS = new Set(["CONSTR_CHECK", "CONSTR_FOREIGN"]);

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
  "PLpgSQL_stmt_return_next",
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
 * Whether a call may run: a `pg_catalog`-qualified call of an allowlisted built-in;
 * otherwise, by the name as written, a function this migration created whose body
 * passed, or an allowlisted built-in this migration does not shadow.
 */
function callAllowed(funcname, ctx) {
  const parts = svals(funcname);
  if (parts[0] === "pg_catalog") {
    return READ_ONLY_CALLS.has(parts.slice(1).join("."));
  }
  const name = parts.join(".");
  if (ctx.shadowed.has(name)) return false;
  if (ctx.functions.has(name)) return ctx.functions.get(name);
  return READ_ONLY_CALLS.has(name);
}

/** `schema.name` of a function name as written (unqualified = public). */
function qualifiedFunc(funcname) {
  const parts = svals(funcname);
  return `${parts.length > 1 ? parts.at(-2) : "public"}.${parts.at(-1)}`;
}

/**
 * Record a created function under the names a call can reach it by. A name this
 * migration creates twice is never vetted: the guard does not resolve overloads,
 * so it cannot tell which body a call runs.
 */
function registerFunction(node, passed, ctx) {
  const name = svals(node.funcname).at(-1);
  const qualified = qualifiedFunc(node.funcname);
  const forms = [qualified, name];
  // A function named like an allowlisted built-in captures every call by that name.
  if (forms.some((f) => READ_ONLY_CALLS.has(f))) {
    for (const f of forms) ctx.shadowed.add(f);
  }
  const first = (key) => !ctx.functions.has(key);
  ctx.functions.set(qualified, first(qualified) && passed);
  // An unqualified call reaches a non-public function only through search_path.
  ctx.functions.set(
    name,
    first(name) && qualified === `public.${name}` && passed,
  );
  if ((node.parameters ?? []).length === 0) ctx.nullary.add(qualified);
}

/**
 * Holds for every function call `callAllowed` refuses and every nested
 * data-modifying statement under `tree`.
 */
function expressionHolds(tree, ctx) {
  const out = [];
  for (const [type, node] of nodes(tree)) {
    if (type === "FuncCall") {
      ctx.calls?.add(qualifiedFunc(node.funcname));
      if (!callAllowed(node.funcname, ctx)) {
        out.push(
          `FuncCall ${funcName(node.funcname)}() — not a built-in on the allowlist nor a function this migration vetted`,
        );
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

/** The columns a table constraint makes NOT NULL: a primary key's, or a CHECK's `col IS NOT NULL` conjuncts. */
function impliedNotNull(con) {
  if (con.contype === "CONSTR_PRIMARY") return svals(con.keys);
  if (con.contype !== "CONSTR_CHECK") return [];
  const cols = [];
  const walk = (e) => {
    if (e?.BoolExpr?.boolop === "AND_EXPR") {
      for (const a of e.BoolExpr.args ?? []) walk(a);
    } else if (e?.NullTest?.nulltesttype === "IS_NOT_NULL") {
      const col = e.NullTest.arg?.ColumnRef?.fields?.at(-1)?.String?.sval;
      if (col) cols.push(col);
    }
  };
  walk(con.raw_expr);
  return cols;
}

/** Every ColumnRef's column name under `tree`. */
function columnRefs(tree, into) {
  for (const [type, n] of nodes({ tree })) {
    const last = type === "ColumnRef" ? n.fields?.at(-1)?.String?.sval : null;
    if (last) into.add(last);
  }
  return into;
}

/** The columns a table constraint constrains; none when only an index names them. */
function constrainedColumns(con) {
  const cols = new Set();
  if (con.indexname) return [];
  switch (con.contype) {
    case "CONSTR_CHECK":
      columnRefs(con.raw_expr, cols);
      break;
    case "CONSTR_UNIQUE":
    case "CONSTR_PRIMARY":
      for (const c of [...svals(con.keys), ...svals(con.including)]) {
        cols.add(c);
      }
      break;
    case "CONSTR_FOREIGN":
      for (const c of svals(con.fk_attrs)) cols.add(c);
      break;
    case "CONSTR_EXCLUSION":
      for (const [type, n] of nodes(con.exclusions)) {
        if (type === "IndexElem" && n.name) cols.add(n.name);
      }
      columnRefs([con.exclusions, con.where_clause], cols);
      break;
    default:
      return [];
  }
  return [...cols];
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
        out.push(...expressionHolds(col, ctx));
        if (notNull && !supplied) {
          out.push(
            `${at} (ADD COLUMN ${col.colname} NOT NULL) without a DEFAULT — the previous release's inserts omit it`,
          );
        }
        if (!cmd.missing_ok && scope.record) {
          addedColumns(ctx, rel).add(col.colname);
        }
        // IF NOT EXISTS, or a DO block, may add it too: making it required needs a DEFAULT.
        if (!supplied) ctx.undefaulted.add(`${rel}.${col.colname}`);
        break;
      }
      case "AT_AddConstraint": {
        // A CHECK expression runs for every existing row.
        out.push(...expressionHolds(cmd.def, ctx));
        const con = cmd.def.Constraint;
        const name = con.conname ? ` ${con.conname}` : "";
        // Narrowing a column passes: the release rehearsal replays this migration on a
        // restored copy of production, so live rows that violate it fail the release
        // before the swap. One that names no column (USING INDEX, CHECK (false)) is unread.
        if (constrainedColumns(con).length === 0) {
          out.push(
            `${at} (ADD CONSTRAINT${name}) — no column it constrains is readable`,
          );
        } else if (con.conname && scope.record) {
          ctx.constraints.add(`${rel}.${con.conname}`);
        }
        if (con.conname && scope.record) {
          const key = `${rel}.${con.conname}`;
          if (!ctx.readded.has(key)) ctx.readded.set(key, new Set());
          ctx.readded.get(key).add(con.contype);
        }
        for (const c of impliedNotNull(con)) {
          if (ctx.undefaulted.has(`${rel}.${c}`)) {
            out.push(
              `${at} (ADD CONSTRAINT${name}) — implies NOT NULL on ${c}, a column this migration added, without a DEFAULT: the previous release's inserts omit it`,
            );
          }
        }
        break;
      }
      case "AT_ColumnDefault":
        if (!cmd.def) {
          out.push(
            `${at} (DROP DEFAULT ${cmd.name}) — only SET DEFAULT is on the allowlist`,
          );
          break;
        }
        out.push(...expressionHolds(cmd.def, ctx));
        if (scope.record) ctx.undefaulted.delete(`${rel}.${cmd.name}`);
        break;
      // Narrowing an existing column passes, as ADD CONSTRAINT above. A column this
      // migration added is one the previous release never writes: without a DEFAULT
      // its inserts fail, however the backfill filled the existing rows.
      case "AT_SetNotNull":
        if (ctx.undefaulted.has(`${rel}.${cmd.name}`)) {
          out.push(
            `${at} (SET NOT NULL ${cmd.name}) — a column this migration added, without a DEFAULT: the previous release's inserts omit it`,
          );
        }
        break;
      case "AT_DropNotNull":
        break;
      case "AT_DropConstraint": {
        const key = `${rel}.${cmd.name}`;
        const reason = `${at} (DROP CONSTRAINT ${cmd.name}) — neither a foreign key (_fk) nor a CHECK (_check) by name, nor added by this migration, nor re-added under its name as a CHECK / FOREIGN KEY: a dropped unique / primary key breaks the previous release's ON CONFLICT`;
        if (cmd.behavior === "DROP_CASCADE") {
          out.push(
            `${at} (DROP CONSTRAINT ${cmd.name} CASCADE) — drops every dependent object`,
          );
        } else if (
          RELAXING_SUFFIXES.some((s) => cmd.name.endsWith(s)) ||
          ctx.constraints.has(key)
        ) {
          break;
        } else if (scope.record) {
          // A widened CHECK / FK is dropped and re-added under its name later in the file.
          ctx.deferred.push({
            ...ctx.current,
            check: () => {
              const kinds = [...(ctx.readded.get(key) ?? [])];
              const kept =
                kinds.length && kinds.every((k) => READD_KINDS.has(k));
              return kept ? [] : [reason];
            },
          });
        } else {
          out.push(reason);
        }
        break;
      }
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

function classifyInsert(node, ctx) {
  const rel = relName(node.relation);
  const out = expressionHolds(node, ctx);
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
  const out = expressionHolds(node, ctx);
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
  const own = (set) => parts.every((p) => p && set.has(relKey(p)));
  if (node.removeType === "OBJECT_TABLE" && own(ctx.created)) return [];
  if (node.removeType === "OBJECT_INDEX") {
    return own(ctx.indexes)
      ? []
      : [
          `${label} — an index this migration did not create: it may be the unique index the previous release's ON CONFLICT targets`,
        ];
  }
  return [
    `${label} — only an agent_ro object, an index / trigger / policy, or a table this migration created may be dropped`,
  ];
}

/** Holds of a PL/pgSQL expression, by the mode the PL/pgSQL parser read it in. */
function plpgsqlExprHolds(expr, ctx, scope) {
  const q = expr.query ?? "";
  switch (expr.parseMode ?? 0) {
    case 0: // a whole SQL statement
      return sqlHolds(q, ctx, { record: false, live: scope.live });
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
    return expressionHolds(ctx.parser.parseSync(sql).stmts, ctx);
  } catch (e) {
    return [`unparseable expression (${collapse(sql)}) — ${message(e)}`];
  }
}

/**
 * Dynamic SQL is readable only as a lone string literal; its content then passes
 * the same allowlist, and nothing it creates counts as created by this migration.
 */
function dynamicHolds(expr, ctx, scope) {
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
  return sqlHolds(literal, ctx, { record: false, live: scope.live }).map(
    (r) => `EXECUTE: ${r}`,
  );
}

/**
 * Holds of the PL/pgSQL body in `text` (a DO or CREATE FUNCTION statement): every
 * statement on the allowlist, every embedded SQL and expression classified.
 * `label` names the statement when the body is unreadable.
 */
function plpgsqlHolds(text, ctx, scope, label) {
  let funcs;
  try {
    funcs = ctx.parser.parsePlPgSQLSync(text).plpgsql_funcs ?? [];
  } catch (e) {
    return { unreadable: `${label} — unparseable PL/pgSQL (${message(e)})` };
  }
  if (funcs.length !== 1) {
    return { unreadable: `${label} — unparseable PL/pgSQL` };
  }
  const out = [];
  for (const [type, n] of nodes(funcs[0])) {
    if (type.startsWith("PLpgSQL_stmt_") && !PLPGSQL_STATEMENTS.has(type)) {
      out.push(`${type} — not on the allowlist`);
    }
    if (type === "PLpgSQL_stmt_dynexecute" || type === "PLpgSQL_stmt_dynfors") {
      out.push(...dynamicHolds(n.query.PLpgSQL_expr, ctx, scope));
    }
    if (
      (type === "PLpgSQL_stmt_open" || type === "PLpgSQL_stmt_return_query") &&
      n.dynquery
    ) {
      out.push(...dynamicHolds(n.dynquery.PLpgSQL_expr, ctx, scope));
    }
    if (type === "PLpgSQL_expr") out.push(...plpgsqlExprHolds(n, ctx, scope));
  }
  return { holds: out, func: funcs[0].PLpgSQL_function };
}

/** A PL/pgSQL `RETURN` expression's value node, casts stripped; undefined when unreadable. */
function returnedValue(expr, ctx) {
  try {
    const [s] = ctx.parser.parseSync(`SELECT ${expr.query}`).stmts;
    let val = s.stmt.SelectStmt.targetList?.[0]?.ResTarget?.val;
    while (val?.TypeCast) val = val.TypeCast.arg;
    return val;
  } catch {
    return undefined;
  }
}

/** What a `RETURN` hands a BEFORE trigger that drops (NULL) or discards (OLD) the write. */
function returnBlocking(expr, func, ctx) {
  const val = returnedValue(expr, ctx);
  if (val?.A_Const?.isnull === true) return "returns NULL";
  const fields = val?.ColumnRef?.fields ?? [];
  const old =
    func.old_varno !== undefined &&
    fields.length === 1 &&
    fields[0].String?.sval === "old";
  return old ? "returns OLD" : null;
}

/**
 * How a function's body can refuse, drop or rewrite the row a trigger fires on:
 * RAISE at EXCEPTION level, ASSERT, RETURN NULL / OLD, or a write to NEW / NEW.<col>
 * (assignment, INTO, FETCH, GET DIAGNOSTICS). Empty when it can do none of these.
 */
function blockingOf(func, ctx) {
  const datums = func.datums ?? [];
  const newNo = func.new_varno;
  const isNew = (no) =>
    newNo !== undefined &&
    no !== undefined &&
    (no === newNo || datums[no]?.PLpgSQL_recfield?.recparentno === newNo);
  const targets = (t) => [
    ...(t?.PLpgSQL_row?.fields ?? []).map((f) => f.varno),
    t?.PLpgSQL_rec?.dno,
    t?.PLpgSQL_var?.dno,
  ];
  const out = new Set();
  for (const [type, n] of nodes(func.action)) {
    if (
      type === "PLpgSQL_stmt_raise" &&
      (n.elog_level ?? ELOG_ERROR) >= ELOG_ERROR
    ) {
      out.add("raises");
    } else if (type === "PLpgSQL_stmt_assert") {
      out.add("asserts");
    } else if (type === "PLpgSQL_stmt_return" && n.expr?.PLpgSQL_expr) {
      const how = returnBlocking(n.expr.PLpgSQL_expr, func, ctx);
      if (how) out.add(how);
    }
    if (!type.startsWith("PLpgSQL_stmt_")) continue;
    const written = [
      type === "PLpgSQL_stmt_assign" ? n.varno : undefined,
      ...targets(n.target),
      ...targets(n.var),
      ...(n.diag_items ?? []).map((d) => d.PLpgSQL_diag_item?.target),
    ];
    if (written.some(isNew)) out.add("assigns NEW");
  }
  return [...out];
}

function classifyDo(node, text, ctx) {
  const lang = (node.args ?? []).find((a) => a.DefElem?.defname === "language")
    ?.DefElem.arg?.String?.sval;
  if (lang && lang.toLowerCase() !== "plpgsql") {
    return [`DoStmt LANGUAGE ${lang} — only a PL/pgSQL block is readable`];
  }
  const { unreadable, holds } = plpgsqlHolds(
    text,
    ctx,
    { record: false, live: false },
    "DoStmt",
  );
  return unreadable ? [unreadable] : holds.map((r) => `DO block: ${r}`);
}

/**
 * A function body runs later, on the live rows of every release after this one:
 * it is classified like the migration's own SQL, except that nothing this
 * migration created counts as new for it and an UPDATE / DELETE always holds.
 */
function classifyFunction(node, text, ctx, outer) {
  const name = svals(node.funcname).join(".");
  const option = (k) =>
    (node.options ?? []).find((o) => o.DefElem?.defname === k)?.DefElem.arg;
  const lang = (option("language")?.String?.sval ?? "sql").toLowerCase();
  const body = {
    ...ctx,
    created: new Set(),
    added: new Map(),
    indexes: new Set(),
    constraints: new Set(),
    undefaulted: new Set(),
    calls: new Set(),
  };
  const scope = { record: false, live: true };
  const qualified = qualifiedFunc(node.funcname);
  const trigger = svals(node.returnType?.names).at(-1) === "trigger";
  const gate = (why) =>
    `CREATE OR REPLACE … RETURNS trigger whose body ${why} — it may already gate an existing table's writes`;
  // Parameter defaults are evaluated at every call.
  const out = expressionHolds(node.parameters, body);
  let own = [];
  if (lang === "plpgsql") {
    const { unreadable, holds, func } = plpgsqlHolds(
      text,
      body,
      scope,
      "CreateFunctionStmt",
    );
    out.push(...(unreadable ? [unreadable] : holds));
    if (func) own = blockingOf(func, ctx);
  } else if (lang === "sql" && node.sql_body) {
    for (const item of node.sql_body.List?.items ?? []) {
      for (const stmt of item.List?.items ?? [item]) {
        const [[type, n]] = Object.entries(stmt);
        out.push(...classifyStatement(type, n, text, body, scope));
      }
    }
  } else if (lang === "sql") {
    const src = option("as")?.List?.items?.[0]?.String?.sval;
    out.push(
      ...(src === undefined
        ? ["CreateFunctionStmt — no readable SQL body"]
        : sqlHolds(src, body, scope)),
    );
  } else {
    out.push(
      `CreateFunctionStmt LANGUAGE ${lang} — only a PL/pgSQL or SQL body is readable`,
    );
  }
  const blocking = trigger ? own : [];
  // A replaced trigger function may already run as a BEFORE trigger on an existing table.
  if (node.replace && blocking.length) out.push(gate(blocking.join(", ")));
  // A CREATE inside a DO block, dynamic SQL or a body may be conditional: never vetted.
  registerFunction(node, out.length === 0 && outer.record, ctx);
  ctx.blocking.set(qualified, blocking);
  // Every definition by a name counts: the guard does not resolve overloads.
  const prev = ctx.bodies.get(qualified);
  ctx.bodies.set(qualified, {
    refuses: [
      ...new Set([
        ...(prev?.refuses ?? []),
        ...own.filter((b) => REFUSES_AFTER.has(b)),
      ]),
    ],
    calls: new Set([...(prev?.calls ?? []), ...body.calls]),
  });
  // A helper it calls may be (re)defined later in the file: judged once the file is read.
  if (node.replace && trigger && !blocking.length) {
    ctx.deferred.push({
      ...ctx.current,
      check: () => {
        const why = callRefusal(body.calls, ctx);
        return why ? [`function ${name}: ${gate(why)}`] : [];
      },
    });
  }
  return out.map((r) => `function ${name}: ${r}`);
}

/**
 * Why calling `callee` can refuse a write: it, or a function of this migration it
 * reaches, raises or asserts; a cycle or a deeper chain than `CALL_DEPTH` counts too.
 * Null for a function this migration did not create.
 */
function refusalOf(callee, ctx, path) {
  const entry = ctx.bodies.get(callee);
  if (!entry) return null;
  if (path.includes(callee)) return "is in a call cycle";
  if (path.length >= CALL_DEPTH) {
    return `nests calls deeper than ${CALL_DEPTH} levels`;
  }
  if (entry.refuses.length) return entry.refuses.join(", ");
  for (const next of entry.calls) {
    const why = refusalOf(next, ctx, [...path, callee]);
    if (why) return why;
  }
  return null;
}

/** `calls <f>, which <why>` for the first call in `calls` that can refuse a write. */
function callRefusal(calls, ctx) {
  for (const callee of calls) {
    const why = refusalOf(callee, ctx, []);
    if (why) return `calls ${callee}, which ${why}`;
  }
  return null;
}

/**
 * A trigger on a table this migration created passes: the previous release never
 * writes it. On an existing table it runs on the previous release's writes, so it
 * passes only as an AFTER trigger whose function this migration created and vetted
 * and whose body — or a function of this migration it calls — cannot refuse the
 * write. An AFTER trigger's return value and its writes to NEW are ignored, so there
 * only a RAISE / ASSERT refuses it.
 */
function classifyTrigger(node, ctx) {
  const rel = relName(node.relation);
  const fn = qualifiedFunc(node.funcname);
  const whenCalls = new Set();
  const out = expressionHolds(node.whenClause, { ...ctx, calls: whenCalls });
  if (ctx.created.has(rel)) return out;
  const head = `CreateTrigStmt ${node.trigname} ON ${rel} EXECUTE ${fn}()`;
  const timing = node.timing ?? 0;
  if (timing & (TRIGGER_BEFORE | TRIGGER_INSTEAD)) {
    out.push(
      `${head} ${timing & TRIGGER_INSTEAD ? "INSTEAD OF" : "BEFORE"} on a table this migration did not create — only an AFTER trigger may run on the previous release's writes`,
    );
  }
  // A trigger function takes no arguments: only that overload is the one vetted.
  const vetted = ctx.functions.get(fn) === true && ctx.nullary.has(fn);
  const blocking = (ctx.blocking.get(fn) ?? []).filter((b) =>
    REFUSES_AFTER.has(b),
  );
  if (!vetted) {
    out.push(
      `${head} — neither a function this migration vetted nor a table it created`,
    );
  } else if (blocking.length) {
    out.push(
      `${head} — its function ${blocking.join(", ")}: it can refuse the previous release's writes`,
    );
  } else if (!(timing & (TRIGGER_BEFORE | TRIGGER_INSTEAD))) {
    // A helper it calls may be (re)defined later in the file: judged once the file is read.
    ctx.deferred.push({
      ...ctx.current,
      check: () => {
        const calls = [...(ctx.bodies.get(fn)?.calls ?? []), ...whenCalls];
        const why = callRefusal(calls, ctx);
        return why
          ? [
              `${head} — its function ${why}: it can refuse the previous release's writes`,
            ]
          : [];
      },
    });
  }
  return out;
}

/** Holds of a GRANT / REVOKE of privileges or of role membership, and of a CREATE ROLE. */
function classifyPrivileges(type, node) {
  if (type === "CreateRoleStmt") {
    const options = (node.options ?? []).map((o) => o.DefElem ?? {});
    const powers = options
      .filter((d) => ROLE_POWERS.has(d.defname) && d.arg?.Boolean?.boolval)
      .map(
        (d) =>
          `CreateRoleStmt ${node.role} ${d.defname === "isreplication" ? "REPLICATION" : d.defname.toUpperCase()} — bypasses the app's privileges or row security`,
      );
    const members = options
      .filter((d) => ROLE_MEMBERSHIPS.has(d.defname))
      .flatMap((d) =>
        (d.arg?.List?.items ?? []).map((r) => r.RoleSpec?.rolename ?? "?"),
      )
      .filter((r) => r.startsWith("pg_") || r === "?")
      .map(
        (r) =>
          `CreateRoleStmt ${node.role} IN ROLE / ROLE / ADMIN ${r} — a predefined pg_* role grants server-level powers`,
      );
    return [...powers, ...members];
  }
  if (!node.is_grant) {
    return [
      `${type} REVOKE — revoking can break the previous release's access`,
    ];
  }
  if (type !== "GrantRoleStmt") return [];
  return (node.granted_roles ?? [])
    .map((r) => r.AccessPriv?.priv_name ?? "?")
    .filter((r) => r.startsWith("pg_") || r === "?")
    .map(
      (r) =>
        `GrantRoleStmt GRANT ${r} — a predefined pg_* role grants server-level powers`,
    );
}

/**
 * The holds of one parsed statement. `scope.record` is false inside a DO block or
 * dynamic SQL: a create there may be conditional or its name unknown, so it never
 * proves an object new.
 */
function classifyStatement(type, node, text, ctx, scope) {
  if (ADDITIVE.has(type)) return [];
  if (scope.live && (type === "UpdateStmt" || type === "DeleteStmt")) {
    return [
      `${type} ${relName(node.relation)} in a function body — it runs later, on live rows`,
    ];
  }
  switch (type) {
    case "CreateStmt": {
      // A TEMP table shadows a same-named table only for this session.
      const temp =
        node.relation.relpersistence === "t" ||
        node.relation.schemaname === "pg_temp";
      // The previous release's writes to an existing parent are routed into its
      // partition / child, so only a child of a table created here is new.
      const parents = (node.inhRelations ?? []).map((r) =>
        r.RangeVar ? relName(r.RangeVar) : "?",
      );
      const ownParents = parents.every((p) => ctx.created.has(p));
      if (!node.if_not_exists && !temp && ownParents && scope.record) {
        ctx.created.add(relName(node.relation));
      }
      return [];
    }
    case "CreateFunctionStmt":
      return classifyFunction(node, text, ctx, scope);
    case "CreateTrigStmt":
      return classifyTrigger(node, ctx);
    case "CreateDomainStmt":
      return expressionHolds(node.constraints, ctx);
    case "GrantStmt":
    case "GrantRoleStmt":
    case "CreateRoleStmt":
      return classifyPrivileges(type, node);
    case "CreateSchemaStmt":
      return (node.schemaElts ?? []).flatMap((e) => {
        const [[t, n]] = Object.entries(e);
        return classifyStatement(t, n, text, ctx, scope);
      });
    case "IndexStmt": {
      const rel = relName(node.relation);
      if (node.idxname && !node.if_not_exists && scope.record) {
        ctx.indexes.add(`${schemaOf(node.relation)}.${node.idxname}`);
      }
      if (ctx.created.has(rel)) return [];
      // Index expressions and a partial-index predicate run for every existing row.
      return expressionHolds([node.indexParams, node.whereClause], ctx);
    }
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
      return classifyInsert(node, ctx);
    case "UpdateStmt":
      return classifyUpdate(node, ctx);
    case "SelectStmt": {
      const out = expressionHolds(node, ctx);
      if (node.intoClause) {
        out.push("SelectStmt … INTO — creates and fills a table");
      }
      return out;
    }
    case "CallStmt": {
      const name = funcName(node.funccall?.funcname);
      const out = expressionHolds(node.funccall?.args, ctx);
      ctx.calls?.add(qualifiedFunc(node.funccall?.funcname));
      if (!callAllowed(node.funccall?.funcname, ctx)) {
        out.push(
          `CallStmt CALL ${name}() — not a built-in on the allowlist nor a function this migration vetted`,
        );
      }
      return out;
    }
    case "DropStmt":
      return classifyDrop(node, ctx);
    case "DeleteStmt": {
      const rel = relName(node.relation);
      return ctx.created.has(rel)
        ? expressionHolds(node, ctx)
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
    functions: new Map(),
    shadowed: new Set(),
    nullary: new Set(),
    blocking: new Map(),
    bodies: new Map(),
    indexes: new Set(),
    constraints: new Set(),
    readded: new Map(),
    undefaulted: new Set(),
    // Verdicts that depend on a later statement of the file, judged after the last one.
    deferred: [],
    current: { statement: "", at: 0 },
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
      const statement = collapse(text);
      ctx.current = { statement, at: holds.length };
      const reasons = classifyStatement(type, node, text, ctx, {
        record: true,
        live: false,
      });
      for (const reason of new Set(reasons)) {
        holds.push({ statement, reason });
      }
    }
  }
  // Each deferred hold goes in at its statement's place, so holds keep file order.
  for (const { statement, at, check } of ctx.deferred.toReversed()) {
    const late = [...new Set(check())].map((reason) => ({ statement, reason }));
    holds.splice(at, 0, ...late);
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
 * The migration register (#4704): the decision on every migration the classifier
 * holds, made in review of the PR that adds it and committed with it. The release
 * and the automatic rollback only read it, at the SHA they ship.
 */
export const REGISTER_PATH = "apps/api/migration-review.json";

/**
 * `safe` — an app rollback over it runs and no data is lost; `rollback-unsafe` — no
 * data is lost, but the previous release cannot run on the migrated schema;
 * `destroys-data` — data is lost, released by the owner's word given at merge.
 */
export const VERDICTS = Object.freeze([
  "safe",
  "rollback-unsafe",
  "destroys-data",
]);

const PLACEHOLDER = /^(n\/?a|none|tbd|todo|-+|\?+|\.+|…|<.*>)$/i;

/**
 * A reason must say why the migration is safe for every held statement; a one-word
 * answer («ok», «safe») says nothing a reviewer can check.
 */
export const MIN_REASON_LENGTH = 20;

/** Why a text field is not a real answer, or null. */
function fieldProblem(name, value, minLength = 1) {
  if (typeof value !== "string" || value.trim() === "")
    return `${name} is empty`;
  if (PLACEHOLDER.test(value.trim()))
    return `${name} «${value.trim()}» is a placeholder`;
  if (value.trim().length < minLength)
    return `${name} «${value.trim()}» is shorter than ${minLength} characters`;
  return null;
}

/**
 * Why a register entry is not a reviewed decision, or null when it is one.
 *
 * @returns {string|null}
 */
export function registerEntryProblem(entry) {
  if (entry === undefined || entry === null) return "no register entry";
  if (typeof entry !== "object" || Array.isArray(entry))
    return "the register entry is not an object";
  if (!VERDICTS.includes(entry.verdict)) {
    return `verdict «${entry.verdict}» is not one of ${VERDICTS.join(" | ")}`;
  }
  const reason = fieldProblem("reason", entry.reason, MIN_REASON_LENGTH);
  if (reason) return reason;
  if (entry.verdict === "destroys-data") {
    return (
      fieldProblem("ownerQuote", entry.ownerQuote) ??
      fieldProblem("ownerQuoteSource", entry.ownerQuoteSource)
    );
  }
  return null;
}

/** Parse a register file's text; throws on anything but a JSON object. */
export function parseRegister(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error(`${REGISTER_PATH} is not JSON — ${message(e)}`, {
      cause: e,
    });
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${REGISTER_PATH} is not a JSON object`);
  }
  return parsed;
}

/**
 * The register as committed at `sha` — never the working tree; `{}` when the SHA
 * carries none. `git(args)` returns stdout (throws on a non-zero exit).
 */
export function readRegisterAt({ sha, git }) {
  const listed = git(["ls-tree", "--name-only", sha, "--", REGISTER_PATH]);
  if (String(listed).trim() === "") return {};
  return parseRegister(git(["show", `${sha}:${REGISTER_PATH}`]));
}

/** The holds of one change: the classifier's for an added file, a hold for M/D. */
async function holdsOfChange(c) {
  if (c.status === "A") return (await classifyMigration(c.sql)).holds;
  return [
    {
      statement: `${c.status} ${MIGRATIONS_DIR}/${c.file}`,
      reason:
        c.status === "D"
          ? "an already-shipped migration file was deleted"
          : "an already-shipped migration file was modified",
    },
  ];
}

const holdLines = (file, holds) =>
  holds.map((h) => `${file}: ${h.reason} — \`${h.statement}\``);

/**
 * The guard's verdict over the range's migrations: a held migration ships only
 * with a valid register entry; a modified or deleted shipped file always holds.
 *
 * @param {{list: () => Array<{file: string, status: string, sql: string|null}>, register: () => object}} args
 * @returns {Promise<{ok: true, line: string} | {ok: false, reason: string}>}
 */
export async function migrationGuard({ list, register }) {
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
  let entries;
  try {
    entries = register();
  } catch (e) {
    return {
      ok: false,
      reason: `cannot read the migration register ${REGISTER_PATH}: ${message(e)}`,
    };
  }
  const held = [];
  const reviewed = [];
  for (const c of changes) {
    let holds;
    try {
      holds = await holdsOfChange(c);
    } catch (e) {
      // The parser itself is missing or broken: nothing was classified, so fail closed.
      return {
        ok: false,
        reason: `cannot classify ${c.file} — the SQL parser @libpg-query/parser did not load (${message(e)}); the release pre-flight installs it with \`pnpm install --frozen-lockfile --filter .\``,
      };
    }
    if (holds.length === 0) continue;
    const entry = Object.hasOwn(entries, c.file) ? entries[c.file] : undefined;
    const problem = c.status === "A" ? registerEntryProblem(entry) : null;
    if (c.status === "A" && problem === null) {
      reviewed.push(`${c.file}: ${entry.verdict} — ${entry.reason.trim()}`);
    } else {
      held.push({ file: c.file, holds, problem });
    }
  }
  if (held.length > 0) {
    const lines = held.flatMap(({ file, holds, problem }) => [
      ...holdLines(file, holds),
      ...(problem && problem !== "no register entry"
        ? [`${file}: register entry invalid — ${problem}`]
        : []),
    ]);
    return {
      ok: false,
      reason:
        `${held.length} migration(s) the classifier holds have no valid reviewed decision: ` +
        `${lines.join("; ")} — a held migration ships once a PR lands its entry in ${REGISTER_PATH} ` +
        `(verdict + reason, reviewed in Mode (a)); a modified or deleted shipped migration file never ships — restore it and add a new migration`,
    };
  }
  return {
    ok: true,
    line:
      `${changes.length - reviewed.length} migration(s) non-contracting` +
      (reviewed.length ? `; ${reviewed.join("; ")}` : ""),
  };
}

/**
 * The migration file names committed at `sha` — never the working tree.
 * `git(args)` returns stdout (throws on a non-zero exit).
 *
 * @returns {Set<string>}
 */
export function migrationFilesAt({ sha, git }) {
  const listed = git([
    "ls-tree",
    "--name-only",
    sha,
    "--",
    `${MIGRATIONS_DIR}/`,
  ]);
  const files = new Set();
  for (const line of String(listed).split(/\r?\n/)) {
    if (!line.startsWith(`${MIGRATIONS_DIR}/`)) continue;
    const file = line.slice(MIGRATIONS_DIR.length + 1);
    if (MIGRATION_FILE.test(file)) files.add(file);
  }
  return files;
}

/**
 * The PR guard `migration-review` (#4704): the migration decision is made at
 * merge. `changes` = the PR's migration files vs its base (`migrationChanges`),
 * `register` = the PR head's register, `migrationFiles` = the migration file
 * names at the PR head (`migrationFilesAt`).
 *
 * @returns {Promise<{errors: string[], warnings: string[]}>}
 */
export async function reviewPrMigrations({
  changes,
  register,
  migrationFiles,
}) {
  const errors = [];
  const warnings = [];
  for (const [file, entry] of Object.entries(register)) {
    const problem = registerEntryProblem(entry);
    if (problem) errors.push(`${REGISTER_PATH} → ${file}: ${problem}`);
    // An entry for a file that does not exist yet would pre-decide content no
    // reviewer has seen: the PR that later adds the file is told to review only
    // the entries it adds or changes.
    if (!migrationFiles.has(file)) {
      errors.push(
        `${REGISTER_PATH} → ${file}: no such migration file in ${MIGRATIONS_DIR}/ — an entry is added with the migration it decides, in the same PR`,
      );
    }
  }
  for (const c of changes) {
    const holds = await holdsOfChange(c);
    if (c.status !== "A") {
      errors.push(
        `${holdLines(c.file, holds).join("; ")} — a migration that may have shipped is never edited or deleted; restore it and add a new migration`,
      );
      continue;
    }
    const has = Object.hasOwn(register, c.file);
    if (holds.length === 0) {
      if (has) {
        warnings.push(
          `${REGISTER_PATH} → ${c.file}: the classifier passes this migration; the entry is not needed`,
        );
      }
      continue;
    }
    if (!has) {
      errors.push(
        `${holdLines(c.file, holds).join("; ")} — add an entry for ${c.file} to ${REGISTER_PATH}: ` +
          `{"verdict": "safe" | "rollback-unsafe" | "destroys-data", "reason": "<why, true for every held statement>"}; ` +
          `destroys-data also needs "ownerQuote" (the owner's word, verbatim) and "ownerQuoteSource"`,
      );
    }
    // A present entry was validated above with the rest of the register.
  }
  return { errors, warnings };
}
