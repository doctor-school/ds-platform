/**
 * tools/lint/lib/listing-mount.ts — does a route file reach the list module?
 *
 * `route-mount-lint.ts` compares a page's declared `list` value (#4824, feature
 * 050 D9) with what the page imports. From the route file this walks the static
 * imports and re-exports (TypeScript AST, type-only ones ignored) until a
 * module imports `PublicList` or `PagedSection` from `@ds/listing`. Followed:
 * relative specifiers, the app's `@/` alias, and `@ds/*` workspace packages
 * through the `exports` of their package.json; an export that names a build
 * output (`./dist/x.js`) is read at its source (`./src/x.ts`), because the
 * guard runs on an unbuilt tree. A package that does not depend on `@ds/listing`,
 * itself or through another package, cannot import it and is not read.
 */
import { readFileSync, statSync } from "node:fs";
import { posix, resolve } from "node:path";
import fg from "fast-glob";
import ts from "typescript";

const LISTING = "@ds/listing";
/** The parts of the module that draw a list; the rest is states and rules. */
const LIST_PARTS = ["PublicList", "PagedSection"];

/** The module that mounts a list part, repo-relative, and the part's name. */
export interface ListingMount {
  file: string;
  part: string;
}

interface ModuleImports {
  /** The list parts this module imports itself. */
  parts: string[];
  /** Repo-relative files it imports at run time. */
  next: string[];
}

interface WorkspacePackage {
  dir: string;
  exports: ExportsMap;
  deps: string[];
}

type ExportsMap = Record<string, string | Record<string, string>>;

/**
 * A lookup over one repo tree; every module is read once. It answers with the
 * first module that imports one of `parts` (either list part by default).
 */
export function createListingLookup(
  root: string,
): (rel: string, parts?: readonly string[]) => ListingMount | null {
  const isFile = (rel: string) =>
    statSync(resolve(root, rel), { throwIfNoEntry: false })?.isFile() ?? false;

  /** A source file by its path without (or with a `.js`) extension. */
  const sourceOf = (path: string): string | null => {
    const stem = path.replace(/\.jsx?$/, "");
    for (const c of [
      path,
      `${stem}.ts`,
      `${stem}.tsx`,
      `${path}/index.ts`,
      `${path}/index.tsx`,
    ])
      if (/\.tsx?$/.test(c) && isFile(c)) return c;
    return null;
  };

  const packages = new Map<string, WorkspacePackage>();
  for (const rel of fg.sync("packages/*/package.json", { cwd: root })) {
    const p = JSON.parse(readFileSync(resolve(root, rel), "utf8")) as {
      name: string;
      exports?: ExportsMap;
      dependencies?: Record<string, string>;
    };
    packages.set(p.name, {
      dir: posix.dirname(rel),
      exports: p.exports ?? {},
      deps: Object.keys(p.dependencies ?? {}),
    });
  }
  /** Packages that can import the module: a direct or transitive dependent. */
  const dependents = new Set([LISTING]);
  for (const known of dependents)
    for (const [name, p] of packages)
      if (p.deps.includes(known)) dependents.add(name);

  const resolveSpec = (from: string, spec: string): string | null => {
    if (spec.startsWith("."))
      return sourceOf(posix.join(posix.dirname(from), spec));
    if (spec.startsWith("@/")) {
      const app = /^apps\/[^/]+/.exec(from)?.[0];
      return app ? sourceOf(posix.join(app, spec.slice(2))) : null;
    }
    const m = /^(@ds\/[^/]+)(\/.+)?$/.exec(spec);
    const pkg = m && dependents.has(m[1]) ? packages.get(m[1]) : undefined;
    const entry = pkg?.exports[`.${m?.[2] ?? ""}`];
    const target = typeof entry === "string" ? entry : entry?.default;
    if (!pkg || !target) return null;
    return sourceOf(
      posix.join(pkg.dir, target.replace(/^\.\/dist\//, "./src/")),
    );
  };

  const cache = new Map<string, ModuleImports>();
  const read = (rel: string): ModuleImports => {
    const known = cache.get(rel);
    if (known) return known;
    const sf = ts.createSourceFile(
      rel,
      readFileSync(resolve(root, rel), "utf8"),
      ts.ScriptTarget.Latest,
      false,
      rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const out: ModuleImports = { parts: [], next: [] };
    for (const st of sf.statements) {
      const names = runtimeNames(st);
      if (!names) continue;
      const spec = (
        (st as ts.ImportDeclaration | ts.ExportDeclaration)
          .moduleSpecifier as ts.StringLiteral
      ).text;
      if (spec === LISTING) {
        out.parts.push(...names.filter((n) => LIST_PARTS.includes(n)));
        continue;
      }
      const target = resolveSpec(rel, spec);
      if (target) out.next.push(target);
    }
    cache.set(rel, out);
    return out;
  };

  return (start, wanted = LIST_PARTS) => {
    const seen = new Set([start]);
    for (const rel of seen) {
      const { parts, next } = read(rel);
      const part = parts.find((p) => wanted.includes(p));
      if (part) return { file: rel, part };
      for (const n of next) seen.add(n);
    }
    return null;
  };
}

/**
 * The names a statement imports (or re-exports) from another module at run
 * time; empty for a side-effect, default, namespace or `export *` form; null
 * for a type-only one and for any other statement.
 */
function runtimeNames(st: ts.Statement): string[] | null {
  let named: readonly (ts.ImportSpecifier | ts.ExportSpecifier)[] | undefined;
  let other = false;
  if (ts.isImportDeclaration(st)) {
    const c = st.importClause;
    if (c?.isTypeOnly) return null;
    if (c?.namedBindings && ts.isNamedImports(c.namedBindings))
      named = c.namedBindings.elements;
    other = c?.name !== undefined;
  } else if (ts.isExportDeclaration(st) && st.moduleSpecifier) {
    if (st.isTypeOnly) return null;
    if (st.exportClause && ts.isNamedExports(st.exportClause))
      named = st.exportClause.elements;
  } else return null;
  if (!named) return [];
  const names = named
    .filter((e) => !e.isTypeOnly)
    .map((e) => (e.propertyName ?? e.name).text);
  return names.length > 0 || other || named.length === 0 ? names : null;
}
