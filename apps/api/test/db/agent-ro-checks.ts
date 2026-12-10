import type pg from "pg";

/**
 * The release-pipeline spec A1 «CI test» checks over the schema `agent_ro` and
 * the role `agent_ro` (#4399). Every check returns violations as
 * `<kind>: <detail>` lines, so the e2e can prove both that the committed
 * migration + manifest produce none and that each A1 violation class is caught.
 */

export type Manifest = Readonly<
  Record<string, Readonly<Record<string, string>>>
>;
export type Denied = Readonly<Record<string, readonly string[] | "all">>;
/** `AGENT_RO_SOURCE_COLUMNS`: every source column a view may read, with its class. */
export type Sources = Manifest;
/** `AGENT_RO_EXCLUDED_TABLES`: `public` tables with no view, each with its reason. */
export type Excluded = Readonly<Record<string, string>>;

export type ViolationKind =
  | "class-outside-set"
  | "undeclared-view"
  | "missing-view"
  | "undeclared-column"
  | "missing-column"
  | "type-class-mismatch"
  | "denied-column"
  | "unclassified-source-column"
  | "unknown-source-column"
  | "unread-source-column"
  | "source-type-class-mismatch"
  | "whole-row"
  | "foreign-source"
  | "non-builtin-function"
  | "non-view-object"
  | "unknown-denied-column"
  | "database-privilege"
  | "schema-privilege"
  | "relation-privilege"
  | "definer-function"
  | "role-attribute"
  | "role-membership"
  | "owner-attribute"
  | "owner-membership"
  | "owner-object"
  | "owner-grant"
  | "unproven-vocabulary"
  | "uncovered-table"
  | "unknown-excluded-table"
  | "excluded-table-read";

/** `FirstNormalObjectId`: every OID below it is a built-in object. */
const FIRST_NORMAL_OID = 16384;

/** Schemas whose USAGE every role holds through the Postgres 17 PUBLIC defaults. */
const PUBLIC_DEFAULT_SCHEMAS = ["public", "pg_catalog", "information_schema"];
/** System catalogs and views: readable through PUBLIC, never row data of ds_prod. */
const CATALOG_SCHEMAS = ["pg_catalog", "information_schema"];

const v = (kind: ViolationKind, detail: string): string => `${kind}: ${detail}`;

/** Postgres type facts → does it fit the A1 class? */
interface TypeFacts {
  typname: string;
  typtype: string;
  typcategory: string;
}

function fitsClass(cls: string, t: TypeFacts): boolean {
  const isEnum = t.typtype === "e";
  const isBool = t.typname === "bool";
  const isNumeric = t.typcategory === "N";
  switch (cls) {
    case "internal-id":
      return t.typname === "uuid";
    case "enum":
      return isEnum || isBool;
    case "timestamp":
      return ["timestamptz", "timestamp", "date"].includes(t.typname);
    case "number":
      return isNumeric;
    case "boolean":
      return isBool;
    case "masked-network":
      return t.typname === "cidr" || t.typname === "inet";
    case "text-shape":
      // length / language / moderation flag, or a keyed hash (bytea).
      return isNumeric || isBool || isEnum || t.typname === "bytea";
    case "vocabulary":
      // A text column; its closed set is proven by `checkVocabularies`.
      return t.typcategory === "S";
    default:
      return false;
  }
}

/**
 * A source column's type against its class: as a view column's, except that a
 * `text-shape` source may be the free text itself — the view exposes its shape.
 */
function fitsSourceClass(cls: string, t: TypeFacts): boolean {
  return fitsClass(cls, t) || (cls === "text-shape" && t.typcategory === "S");
}

/** Manifest ↔ views ↔ column types, and the closed class set. */
export async function checkManifest(
  c: pg.ClientBase,
  manifest: Manifest,
  classes: readonly string[],
): Promise<string[]> {
  const out: string[] = [];
  for (const [view, cols] of Object.entries(manifest)) {
    for (const [col, cls] of Object.entries(cols)) {
      if (!classes.includes(cls))
        out.push(v("class-outside-set", `${view}.${col} = ${cls}`));
    }
  }
  const { rows } = await c.query<{
    view: string;
    col: string;
    typname: string;
    typtype: string;
    typcategory: string;
  }>(
    `SELECT cl.relname AS view, a.attname AS col, t.typname, t.typtype, t.typcategory
       FROM pg_class cl
       JOIN pg_namespace n ON n.oid = cl.relnamespace
       JOIN pg_attribute a ON a.attrelid = cl.oid AND a.attnum > 0 AND NOT a.attisdropped
       JOIN pg_type t ON t.oid = a.atttypid
      WHERE n.nspname = 'agent_ro' AND cl.relkind = 'v'`,
  );
  const live = new Map<string, Map<string, TypeFacts>>();
  for (const r of rows) {
    if (!live.has(r.view)) live.set(r.view, new Map());
    live.get(r.view)!.set(r.col, r);
  }
  for (const [view, cols] of live) {
    const declared = manifest[view];
    if (!declared) {
      out.push(v("undeclared-view", view));
      continue;
    }
    for (const [col, facts] of cols) {
      const cls = declared[col];
      if (cls === undefined) out.push(v("undeclared-column", `${view}.${col}`));
      else if (!fitsClass(cls, facts))
        out.push(
          v(
            "type-class-mismatch",
            `${view}.${col}: ${facts.typname} is not ${cls}`,
          ),
        );
    }
  }
  for (const [view, cols] of Object.entries(manifest)) {
    const liveCols = live.get(view);
    if (!liveCols) {
      out.push(v("missing-view", view));
      continue;
    }
    for (const col of Object.keys(cols)) {
      if (!liveCols.has(col)) out.push(v("missing-column", `${view}.${col}`));
    }
  }
  return out;
}

/**
 * The dependency graph of every `agent_ro` view (`pg_depend` through
 * `pg_rewrite`): source columns outside the classified set, denied source
 * columns, whole-row references, sources outside
 * `public`, non-built-in functions and operators. A `public` view it reads is
 * followed into its own dependencies.
 */
export async function checkDependencies(
  c: pg.ClientBase,
  denied: Denied,
  sources: Sources,
  classes: readonly string[],
): Promise<string[]> {
  const out: string[] = [];

  // The column universe of `public` comes from the catalog, so a column added
  // to the schema is unclassified — and refused in a view — until a reviewed PR
  // classifies it. Every classified column must exist and fit its class.
  const { rows: catalog } = await c.query<{
    relname: string;
    attname: string;
    typname: string;
    typtype: string;
    typcategory: string;
  }>(
    `SELECT cl.relname, a.attname, t.typname, t.typtype, t.typcategory
       FROM pg_attribute a
       JOIN pg_class cl ON cl.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
       JOIN pg_type t ON t.oid = a.atttypid
      WHERE n.nspname = 'public' AND cl.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND a.attnum > 0 AND NOT a.attisdropped`,
  );
  const columnsOf = new Map<string, Map<string, TypeFacts>>();
  for (const r of catalog) {
    if (!columnsOf.has(r.relname)) columnsOf.set(r.relname, new Map());
    columnsOf.get(r.relname)!.set(r.attname, r);
  }
  for (const [table, cols] of Object.entries(sources)) {
    for (const [col, cls] of Object.entries(cols)) {
      const facts = columnsOf.get(table)?.get(col);
      if (!classes.includes(cls))
        out.push(v("class-outside-set", `public.${table}.${col} = ${cls}`));
      if (!facts)
        out.push(v("unknown-source-column", `public.${table}.${col}`));
      else if (!fitsSourceClass(cls, facts))
        out.push(
          v(
            "source-type-class-mismatch",
            `public.${table}.${col}: ${facts.typname} is not ${cls}`,
          ),
        );
    }
  }
  const classified = (table: string, col: string): boolean =>
    sources[table]?.[col] !== undefined;
  const isDenied = (table: string, col: string): boolean => {
    const deny = denied[table];
    return deny === "all" || (deny !== undefined && deny.includes(col));
  };
  const read = new Set<string>();

  // Every denied column must exist — a typo would otherwise deny nothing.
  for (const [table, cols] of Object.entries(denied)) {
    const { rows } = await c.query<{ attname: string }>(
      `SELECT a.attname FROM pg_attribute a
         JOIN pg_class cl ON cl.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = cl.relnamespace
        WHERE n.nspname = 'public' AND cl.relname = $1 AND a.attnum > 0 AND NOT a.attisdropped`,
      [table],
    );
    if (rows.length === 0) {
      out.push(v("unknown-denied-column", `${table} (no such table)`));
      continue;
    }
    if (cols === "all") continue;
    const have = new Set(rows.map((r) => r.attname));
    for (const col of cols)
      if (!have.has(col))
        out.push(v("unknown-denied-column", `${table}.${col}`));
  }

  const { rows: views } = await c.query<{ oid: number; relname: string }>(
    `SELECT cl.oid::int AS oid, cl.relname FROM pg_class cl
       JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'agent_ro' AND cl.relkind = 'v'`,
  );

  async function walk(
    viewOid: number,
    label: string,
    seen: Set<number>,
  ): Promise<void> {
    if (seen.has(viewOid)) return;
    seen.add(viewOid);
    const { rows: deps } = await c.query<{
      refclass: string;
      refobjid: number;
      refobjsubid: number;
      nspname: string | null;
      relname: string | null;
      relkind: string | null;
      attname: string | null;
      oprcode: number | null;
      fn: string | null;
    }>(
      `SELECT d.refclassid::regclass::text AS refclass, d.refobjid::int AS refobjid, d.refobjsubid,
              n.nspname, cl.relname, cl.relkind::text AS relkind, a.attname,
              o.oprcode::oid::int AS oprcode,
              CASE WHEN d.refclassid = 'pg_proc'::regclass THEN d.refobjid::regprocedure::text END AS fn
         FROM pg_rewrite r
         JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid AND d.deptype = 'n'
         LEFT JOIN pg_class cl ON d.refclassid = 'pg_class'::regclass AND cl.oid = d.refobjid
         LEFT JOIN pg_namespace n ON n.oid = cl.relnamespace
         LEFT JOIN pg_attribute a ON a.attrelid = cl.oid AND a.attnum = d.refobjsubid AND d.refobjsubid > 0
         LEFT JOIN pg_operator o ON d.refclassid = 'pg_operator'::regclass AND o.oid = d.refobjid
        WHERE r.ev_class = $1`,
      [viewOid],
    );
    // A whole-row Var (`varattno 0`, e.g. `to_jsonb(t)`) records a `refobjsubid
    // = 0` dependency only when the query names no column of that table; next
    // to a column reference Postgres records the column alone. So the rule's
    // query tree is read too: a whole-row Var counts as reading every column of
    // every `public` source of this rule.
    const { rows: wr } = await c.query<{ wholerow: boolean }>(
      `SELECT bool_or(ev_action::text ~ ':varattno 0 ') AS wholerow FROM pg_rewrite WHERE ev_class = $1`,
      [viewOid],
    );
    const wholeRowVar = wr[0]?.wholerow === true;
    for (const d of deps) {
      if (d.refclass === "pg_proc" && d.refobjid >= FIRST_NORMAL_OID) {
        out.push(v("non-builtin-function", `${label} calls ${d.fn}`));
      }
      if (
        d.refclass === "pg_operator" &&
        (d.refobjid >= FIRST_NORMAL_OID || (d.oprcode ?? 0) >= FIRST_NORMAL_OID)
      ) {
        out.push(
          v("non-builtin-function", `${label} uses operator ${d.refobjid}`),
        );
      }
      if (d.refclass !== "pg_class" || d.relname === null) continue;
      if (d.refobjid === viewOid) continue;
      if (d.nspname === "agent_ro") continue; // another agent_ro view: checked on its own
      if (d.nspname !== "public") {
        out.push(
          v("foreign-source", `${label} reads ${d.nspname}.${d.relname}`),
        );
        continue;
      }
      if (d.relkind === "v" || d.relkind === "m") {
        await walk(d.refobjid, `${label} → public.${d.relname}`, seen);
      }
      const table = d.relname;
      if (d.refobjsubid === 0 || wholeRowVar) {
        // A whole-row reference reads every column: each must be classified
        // and none denied.
        const all = [...(columnsOf.get(table)?.keys() ?? [])];
        for (const col of all) read.add(`${table}.${col}`);
        if (all.some((col) => !classified(table, col) || isDenied(table, col)))
          out.push(
            v("whole-row", `${label} reads every column of public.${table}`),
          );
        continue;
      }
      if (d.attname === null) continue;
      read.add(`${table}.${d.attname}`);
      if (!classified(table, d.attname))
        out.push(
          v(
            "unclassified-source-column",
            `${label} reads public.${table}.${d.attname}`,
          ),
        );
      if (isDenied(table, d.attname))
        out.push(
          v("denied-column", `${label} reads public.${table}.${d.attname}`),
        );
    }
  }

  for (const view of views)
    await walk(view.oid, `agent_ro.${view.relname}`, new Set());
  // A classified column no view reads is a grant to the view owner with no use.
  for (const [table, cols] of Object.entries(sources))
    for (const col of Object.keys(cols))
      if (!read.has(`${table}.${col}`))
        out.push(v("unread-source-column", `public.${table}.${col}`));
  return out;
}

/**
 * The view owner `agent_ro_owner`: a view is checked with its owner's
 * privileges, so the owner's grants are the second wall behind the views. It
 * is a NOLOGIN role with no attribute and no membership either way, owns the
 * `agent_ro` views only and holds `SELECT` on exactly the classified source
 * columns — no table-level grant, no other privilege, no `CREATE`.
 */
export async function checkOwner(
  c: pg.ClientBase,
  sources: Sources,
): Promise<string[]> {
  const out: string[] = [];
  const { rows: role } = await c.query<Record<string, unknown>>(
    `SELECT rolcanlogin, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls
       FROM pg_roles WHERE rolname = 'agent_ro_owner'`,
  );
  if (role.length !== 1)
    return [v("owner-attribute", "role agent_ro_owner does not exist")];
  for (const [attr, value] of Object.entries(role[0]!))
    if (value !== false)
      out.push(v("owner-attribute", `${attr} = ${String(value)}`));

  // Either way: a role the owner is in widens what its views read; a role in
  // the owner reads the source columns. A creator's own ADMIN-only membership
  // (Postgres 16+ `CREATEROLE`, no INHERIT, no SET) carries no privilege.
  const { rows: members } = await c.query<{ member: string; granted: string }>(
    `SELECT m.member::regrole::text AS member, m.roleid::regrole::text AS granted
       FROM pg_auth_members m
      WHERE (m.member = 'agent_ro_owner'::regrole OR m.roleid = 'agent_ro_owner'::regrole)
        AND (m.inherit_option OR m.set_option)`,
  );
  for (const m of members)
    out.push(v("owner-membership", `${m.member} is a member of ${m.granted}`));

  const { rows: owned } = await c.query<{ what: string }>(
    `SELECT 'relation ' || n.nspname || '.' || cl.relname AS what
       FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE cl.relowner = 'agent_ro_owner'::regrole
        AND NOT (n.nspname = 'agent_ro' AND cl.relkind = 'v')
     UNION ALL
     SELECT 'function ' || p.oid::regprocedure::text FROM pg_proc p
      WHERE p.proowner = 'agent_ro_owner'::regrole
     UNION ALL
     SELECT 'schema ' || n.nspname FROM pg_namespace n
      WHERE n.nspowner = 'agent_ro_owner'::regrole
     UNION ALL
     SELECT 'type ' || t.typname FROM pg_type t
      WHERE t.typowner = 'agent_ro_owner'::regrole AND t.typrelid = 0 AND t.typelem = 0`,
  );
  for (const o of owned) out.push(v("owner-object", o.what));

  // Explicit grants on relations it does not own: column SELECT only, on
  // exactly the classified source columns.
  const { rows: tableAcl } = await c.query<{ rel: string; priv: string }>(
    `SELECT n.nspname || '.' || cl.relname AS rel, x.privilege_type AS priv
       FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace,
            aclexplode(cl.relacl) x
      WHERE x.grantee = 'agent_ro_owner'::regrole
        AND cl.relowner <> 'agent_ro_owner'::regrole`,
  );
  for (const t of tableAcl)
    out.push(v("owner-grant", `table-level ${t.priv} on ${t.rel}`));
  const { rows: colAcl } = await c.query<{
    nspname: string;
    relname: string;
    attname: string;
    priv: string;
  }>(
    `SELECT n.nspname, cl.relname, a.attname, x.privilege_type AS priv
       FROM pg_attribute a
       JOIN pg_class cl ON cl.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace,
            aclexplode(a.attacl) x
      WHERE x.grantee = 'agent_ro_owner'::regrole AND a.attnum > 0 AND NOT a.attisdropped`,
  );
  const granted = new Set<string>();
  for (const g of colAcl) {
    if (
      g.priv === "SELECT" &&
      g.nspname === "public" &&
      sources[g.relname]?.[g.attname] !== undefined
    )
      granted.add(`${g.relname}.${g.attname}`);
    else
      out.push(
        v(
          "owner-grant",
          `${g.priv} (${g.attname}) on ${g.nspname}.${g.relname}`,
        ),
      );
  }
  for (const [table, cols] of Object.entries(sources))
    for (const col of Object.keys(cols))
      if (!granted.has(`${table}.${col}`))
        out.push(v("owner-grant", `no SELECT (${col}) on public.${table}`));

  const { rows: creates } = await c.query<{ what: string }>(
    `SELECT 'schema ' || n.nspname AS what FROM pg_namespace n
      WHERE has_schema_privilege('agent_ro_owner', n.oid, 'CREATE')
     UNION ALL
     SELECT 'database ' || d.datname FROM pg_database d
      WHERE has_database_privilege('agent_ro_owner', d.oid, 'CREATE')`,
  );
  for (const w of creates) out.push(v("owner-grant", `CREATE on ${w.what}`));
  return out;
}

/** `agent_ro` holds views only: no table, sequence, function, type or operator. */
export async function checkObjects(c: pg.ClientBase): Promise<string[]> {
  const { rows } = await c.query<{ what: string }>(
    `SELECT 'relation ' || cl.relname || ' (relkind ' || cl.relkind::text || ')' AS what
       FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'agent_ro' AND cl.relkind <> 'v'
     UNION ALL
     SELECT 'function ' || p.oid::regprocedure::text
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'agent_ro'
     UNION ALL
     SELECT 'type ' || t.typname
       FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'agent_ro'
        -- a view's own row type and its array type are part of the view
        AND NOT EXISTS (SELECT 1 FROM pg_class vc WHERE vc.oid = t.typrelid AND vc.relkind = 'v')
        AND NOT EXISTS (SELECT 1 FROM pg_type et JOIN pg_class vc ON vc.oid = et.typrelid AND vc.relkind = 'v'
                         WHERE et.oid = t.typelem AND t.typcategory = 'A')
     UNION ALL
     SELECT 'operator ' || o.oprname
       FROM pg_operator o JOIN pg_namespace n ON n.oid = o.oprnamespace WHERE n.nspname = 'agent_ro'`,
  );
  return rows.map((r) => v("non-view-object", r.what));
}

/**
 * The EFFECTIVE privileges of `agent_ro`, PUBLIC included, over every database
 * of the cluster and every schema, relation and function of this database.
 */
export async function checkPrivileges(c: pg.ClientBase): Promise<string[]> {
  const out: string[] = [];

  const { rows: role } = await c.query<Record<string, unknown>>(
    `SELECT rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls, rolconnlimit
       FROM pg_roles WHERE rolname = 'agent_ro'`,
  );
  if (role.length !== 1)
    return [v("role-attribute", "role agent_ro does not exist")];
  const r = role[0]!;
  for (const attr of [
    "rolsuper",
    "rolinherit",
    "rolcreaterole",
    "rolcreatedb",
    "rolreplication",
    "rolbypassrls",
  ]) {
    if (r[attr] !== false)
      out.push(v("role-attribute", `${attr} = ${String(r[attr])}`));
  }
  if (r.rolconnlimit !== 2)
    out.push(v("role-attribute", `rolconnlimit = ${String(r.rolconnlimit)}`));

  const { rows: members } = await c.query<{ granted: string }>(
    `SELECT m.roleid::regrole::text AS granted FROM pg_auth_members m
      WHERE m.member = 'agent_ro'::regrole`,
  );
  for (const m of members)
    out.push(v("role-membership", `agent_ro is a member of ${m.granted}`));

  const { rows: dbs } = await c.query<{
    datname: string;
    connect: boolean;
    create: boolean;
    explicit: boolean;
    current: boolean;
  }>(
    `SELECT d.datname,
            has_database_privilege('agent_ro', d.oid, 'CONNECT') AS connect,
            has_database_privilege('agent_ro', d.oid, 'CREATE') AS "create",
            EXISTS (SELECT 1 FROM aclexplode(d.datacl) x WHERE x.grantee = 'agent_ro'::regrole) AS explicit,
            d.datname = current_database() AS current
       FROM pg_database d`,
  );
  for (const d of dbs) {
    if (d.create)
      out.push(v("database-privilege", `CREATE on database ${d.datname}`));
    if (d.current) {
      if (!d.connect)
        out.push(
          v(
            "database-privilege",
            `no CONNECT on its own database ${d.datname}`,
          ),
        );
      continue;
    }
    // Other databases: CONNECT may come only from the PUBLIC default (the network
    // boundary is pg_hba) — never an explicit grant — and never on zitadel, where
    // the boundary SQL revokes PUBLIC CONNECT (release-pipeline spec A1, #4400).
    if (d.connect && d.datname === "zitadel")
      out.push(v("database-privilege", "CONNECT on database zitadel"));
    if (d.explicit)
      out.push(
        v("database-privilege", `explicit grant on database ${d.datname}`),
      );
  }

  const { rows: schemas } = await c.query<{
    nspname: string;
    usage: boolean;
    create: boolean;
  }>(
    `SELECT n.nspname,
            has_schema_privilege('agent_ro', n.oid, 'USAGE') AS usage,
            has_schema_privilege('agent_ro', n.oid, 'CREATE') AS "create"
       FROM pg_namespace n`,
  );
  for (const s of schemas) {
    if (s.create)
      out.push(v("schema-privilege", `CREATE on schema ${s.nspname}`));
    if (
      s.usage &&
      s.nspname !== "agent_ro" &&
      !PUBLIC_DEFAULT_SCHEMAS.includes(s.nspname)
    )
      out.push(v("schema-privilege", `USAGE on schema ${s.nspname}`));
  }

  const { rows: rels } = await c.query<{
    nspname: string;
    relname: string;
    relkind: string;
    sel: boolean;
    write: string | null;
  }>(
    `SELECT n.nspname, cl.relname, cl.relkind::text AS relkind,
            CASE WHEN cl.relkind = 'S' THEN has_sequence_privilege('agent_ro', cl.oid, 'SELECT,USAGE')
                 ELSE has_any_column_privilege('agent_ro', cl.oid, 'SELECT') END AS sel,
            CASE WHEN cl.relkind = 'S' THEN
                   CASE WHEN has_sequence_privilege('agent_ro', cl.oid, 'UPDATE') THEN 'UPDATE' END
                 ELSE concat_ws(',',
                   CASE WHEN has_any_column_privilege('agent_ro', cl.oid, 'INSERT') THEN 'INSERT' END,
                   CASE WHEN has_any_column_privilege('agent_ro', cl.oid, 'UPDATE') THEN 'UPDATE' END,
                   CASE WHEN has_any_column_privilege('agent_ro', cl.oid, 'REFERENCES') THEN 'REFERENCES' END,
                   CASE WHEN has_table_privilege('agent_ro', cl.oid, 'DELETE') THEN 'DELETE' END,
                   CASE WHEN has_table_privilege('agent_ro', cl.oid, 'TRUNCATE') THEN 'TRUNCATE' END,
                   CASE WHEN has_table_privilege('agent_ro', cl.oid, 'TRIGGER') THEN 'TRIGGER' END,
                   CASE WHEN has_table_privilege('agent_ro', cl.oid, 'MAINTAIN') THEN 'MAINTAIN' END)
            END AS write
       FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE cl.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')`,
  );
  for (const rel of rels) {
    const name = `${rel.nspname}.${rel.relname}`;
    // `pg_catalog.pg_settings` carries a built-in PUBLIC `UPDATE`: an UPDATE of
    // it is `set_config()` for the own session, which A1 already accounts for
    // («One statement, box-side ceilings»); it writes no row anywhere.
    const settingsView =
      name === "pg_catalog.pg_settings" && rel.write === "UPDATE";
    if (rel.write && !settingsView)
      out.push(v("relation-privilege", `${rel.write} on ${name}`));
    const allowedRead =
      (rel.nspname === "agent_ro" && rel.relkind === "v") ||
      CATALOG_SCHEMAS.includes(rel.nspname);
    if (rel.sel && !allowedRead)
      out.push(v("relation-privilege", `SELECT on ${name}`));
  }

  const { rows: fns } = await c.query<{ fn: string }>(
    `SELECT p.oid::regprocedure::text AS fn FROM pg_proc p
      WHERE p.prosecdef AND has_function_privilege('agent_ro', p.oid, 'EXECUTE')`,
  );
  for (const f of fns)
    out.push(v("definer-function", `EXECUTE on SECURITY DEFINER ${f.fn}`));

  return out;
}

/**
 * `pg_get_constraintdef` of a CHECK over one column, read as a closed literal
 * list: `col = ANY (ARRAY['a'::text, …])`, optionally `col IS NULL OR …` —
 * how Postgres renders `col IN ('a', …)`. Parentheses outside the literals
 * are dropped first; anything else in the definition is not a literal list.
 */
export function isLiteralListCheck(def: string, column: string): boolean {
  let flat = "";
  let quoted = false;
  for (const ch of def) {
    if (ch === "'") quoted = !quoted;
    if (!quoted && (ch === "(" || ch === ")")) continue;
    flat += ch;
  }
  const col = `"?${column.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"?`;
  const lit = `'(?:[^']|'')*'::(?:text|character varying)`;
  return new RegExp(
    `^CHECK (?:${col} IS NULL OR )?${col} = ANY ARRAY\\[${lit}(?:, ${lit})*\\]$`,
  ).test(flat);
}

/**
 * The `vocabulary` class (#4561): a source column classified `vocabulary` must
 * carry a validated CHECK constraint over that column alone that restricts it
 * to a literal list — the closed set is proven from the catalogue, not from
 * application code. A view column classified `vocabulary` must be a plain
 * reference (an updatable view column) to a same-named `vocabulary` source
 * column of a table the view reads: never an expression, which could carry
 * free text out of a `text-shape` source.
 */
export async function checkVocabularies(
  c: pg.ClientBase,
  manifest: Manifest,
  sources: Sources,
): Promise<string[]> {
  const out: string[] = [];
  for (const [table, cols] of Object.entries(sources)) {
    for (const [col, cls] of Object.entries(cols)) {
      if (cls !== "vocabulary") continue;
      const { rows } = await c.query<{ def: string }>(
        `SELECT pg_get_constraintdef(con.oid) AS def
           FROM pg_constraint con
           JOIN pg_class cl ON cl.oid = con.conrelid
           JOIN pg_namespace n ON n.oid = cl.relnamespace
           JOIN pg_attribute a ON a.attrelid = cl.oid AND a.attname = $2
          WHERE n.nspname = 'public' AND cl.relname = $1 AND con.contype = 'c'
            AND con.convalidated AND con.conkey = ARRAY[a.attnum]`,
        [table, col],
      );
      if (!rows.some((r) => isLiteralListCheck(r.def, col)))
        out.push(
          v(
            "unproven-vocabulary",
            `public.${table}.${col}: no validated CHECK restricts it to a literal list`,
          ),
        );
    }
  }
  for (const [view, cols] of Object.entries(manifest)) {
    for (const [col, cls] of Object.entries(cols)) {
      if (cls !== "vocabulary") continue;
      const { rows } = await c.query<{ plain: boolean; tables: string[] }>(
        `SELECT pg_column_is_updatable(vc.oid, a.attnum, false) AS plain,
                ARRAY(SELECT DISTINCT src.relname::text
                        FROM pg_rewrite r
                        JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid
                                        AND d.refclassid = 'pg_class'::regclass
                        JOIN pg_class src ON src.oid = d.refobjid
                        JOIN pg_namespace sn ON sn.oid = src.relnamespace
                       WHERE r.ev_class = vc.oid AND sn.nspname = 'public') AS tables
           FROM pg_class vc
           JOIN pg_namespace n ON n.oid = vc.relnamespace
           JOIN pg_attribute a ON a.attrelid = vc.oid AND a.attname = $2
          WHERE n.nspname = 'agent_ro' AND vc.relname = $1 AND vc.relkind = 'v'`,
        [view, col],
      );
      const r = rows[0];
      if (!r) continue; // missing-view / missing-column report it
      if (!r.plain || !r.tables.some((t) => sources[t]?.[col] === "vocabulary"))
        out.push(
          v(
            "unproven-vocabulary",
            `agent_ro.${view}.${col} is not a plain reference to a vocabulary source column`,
          ),
        );
    }
  }
  return out;
}

/**
 * Every table by default (#4561): every base table of `public` is read by an
 * `agent_ro` view or named in the exclusion list with its reason; an excluded
 * table must exist and be read by no view.
 */
export async function checkCoverage(
  c: pg.ClientBase,
  excluded: Excluded,
): Promise<string[]> {
  const out: string[] = [];
  const { rows: tables } = await c.query<{ relname: string }>(
    `SELECT cl.relname FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'public' AND cl.relkind IN ('r', 'p') AND NOT cl.relispartition`,
  );
  const { rows: readRows } = await c.query<{ relname: string }>(
    `SELECT DISTINCT src.relname
       FROM pg_class vc
       JOIN pg_namespace vn ON vn.oid = vc.relnamespace
       JOIN pg_rewrite r ON r.ev_class = vc.oid
       JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid
                       AND d.refclassid = 'pg_class'::regclass
       JOIN pg_class src ON src.oid = d.refobjid
       JOIN pg_namespace sn ON sn.oid = src.relnamespace
      WHERE vn.nspname = 'agent_ro' AND vc.relkind = 'v' AND sn.nspname = 'public'`,
  );
  const all = new Set(tables.map((t) => t.relname));
  const read = new Set(readRows.map((t) => t.relname));
  for (const table of [...all].sort())
    if (!read.has(table) && excluded[table] === undefined)
      out.push(
        v(
          "uncovered-table",
          `public.${table} has no agent_ro view and no exclusion entry`,
        ),
      );
  for (const table of Object.keys(excluded)) {
    if (!all.has(table))
      out.push(v("unknown-excluded-table", `public.${table}`));
    else if (read.has(table))
      out.push(
        v(
          "excluded-table-read",
          `public.${table} is excluded yet read by a view`,
        ),
      );
  }
  return out;
}

export async function checkAll(
  c: pg.ClientBase,
  manifest: Manifest,
  sources: Sources,
  denied: Denied,
  classes: readonly string[],
  excluded: Excluded,
): Promise<string[]> {
  return [
    ...(await checkManifest(c, manifest, classes)),
    ...(await checkDependencies(c, denied, sources, classes)),
    ...(await checkVocabularies(c, manifest, sources)),
    ...(await checkCoverage(c, excluded)),
    ...(await checkObjects(c)),
    ...(await checkPrivileges(c)),
    ...(await checkOwner(c, sources)),
  ];
}
