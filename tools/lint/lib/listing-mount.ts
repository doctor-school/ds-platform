/**
 * tools/lint/lib/listing-mount.ts — does a page use the list module?
 *
 * `route-mount-lint.ts` compares a page's declared `list` value (#4824, feature
 * 050 D9) with what the page uses. The walk goes by declaration, not by file
 * (TypeScript AST, types ignored): it starts at the route file's default export
 * and follows only the names a declaration mentions — other top-level
 * declarations of its file, and imports, each through re-exports (named,
 * renamed, `export *`) to the file that declares it — until one of them is
 * `PublicList`, `PagedSection` or `ListPanel` of `@ds/listing`. So a plain page exported
 * beside a list page is judged by itself. A namespace import and a dynamic
 * `import("…")` count as every export of the module.
 *
 * Specifiers followed: relative, the app's `@/` alias, and `@ds/*` workspace
 * packages through the `exports` of their package.json; an export that names a
 * build output (`./dist/x.js`) is read at its source (`./src/x.ts`), because the
 * guard runs on an unbuilt tree. A package that does not depend on
 * `@ds/listing`, itself or through another package, is not read.
 *
 * Limits. Using is not drawing: a page whose retry action alone redraws a
 * paged section (`retry-section-actions.ts` of the Academy expert page) still
 * passes as `module`. Names are matched without scopes: a parameter called like
 * a top-level name of the file counts as that name. Not followed: a dynamic
 * import with a computed specifier, a side-effect import, and a top-level
 * statement that declares nothing.
 */
import { readFileSync, statSync } from "node:fs";
import { posix, resolve } from "node:path";
import fg from "fast-glob";
import ts from "typescript";

const LISTING = "@ds/listing";
/**
 * The parts of the module that make a page's list, the panel of a `side` list
 * among them: such a page draws its records itself. The rest is states and rules.
 */
const LIST_PARTS = ["PublicList", "PagedSection", "ListPanel"];

/** The module that mounts a list part, repo-relative, and the part's name. */
export interface ListingMount {
  file: string;
  part: string;
}

/** A name of another module; `*` is every export of it. */
interface Ref {
  spec: string;
  name: string;
}

interface Module {
  /** What each top-level declaration mentions: names and dynamic imports. */
  uses: Map<string, (string | Ref)[]>;
  imports: Map<string, Ref>;
  /** Exported name → a local name or a name of another module. */
  exports: Map<string, string | Ref>;
  /** The specifiers of `export * from`. */
  stars: string[];
}

interface WorkspacePackage {
  dir: string;
  exports: ExportsMap;
  deps: string[];
}

type ExportsMap = Record<string, string | Record<string, string>>;

/**
 * A lookup over one repo tree; every module is parsed once. It answers with the
 * first module on the walk that takes one of `parts` (any list part by
 * default) from `@ds/listing`.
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

  const cache = new Map<string, Module>();
  const read = (rel: string): Module => {
    let mod = cache.get(rel);
    if (!mod) {
      mod = parseModule(rel, readFileSync(resolve(root, rel), "utf8"));
      cache.set(rel, mod);
    }
    return mod;
  };

  return (start, wanted = LIST_PARTS) => {
    /** `[file, name, whether the name is an export or a local one]`, each once. */
    const queue: [string, string, "export" | "local"][] = [];
    const seen = new Set<string>();
    const push = (...step: (typeof queue)[number]) => {
      const key = step.join("\0");
      if (!seen.has(key)) queue.push(step);
      seen.add(key);
    };
    /** Follows a use found in `rel`; answers with the list part it names. */
    const follow = (rel: string, use: string | Ref): string | undefined => {
      if (typeof use === "string") {
        push(rel, use, "local");
        return undefined;
      }
      if (use.spec === LISTING)
        return wanted.find((p) => use.name === "*" || use.name === p);
      const target = resolveSpec(rel, use.spec);
      if (target) push(target, use.name, "export");
      return undefined;
    };

    push(start, "default", "export");
    for (const [rel, name, kind] of queue) {
      const mod = read(rel);
      const uses: (string | Ref)[] = [];
      if (kind === "local") {
        const imported = mod.imports.get(name);
        uses.push(...(imported ? [imported] : (mod.uses.get(name) ?? [])));
      } else {
        const own = mod.exports.get(name);
        if (name === "*") uses.push(...mod.exports.values());
        if (own) uses.push(own);
        else uses.push(...mod.stars.map((spec) => ({ spec, name })));
      }
      for (const use of uses) {
        const part = follow(rel, use);
        if (part) return { file: rel, part };
      }
    }
    return null;
  };
}

/** The top-level declarations, imports and exports of one module, types left out. */
function parseModule(rel: string, text: string): Module {
  const sf = ts.createSourceFile(
    rel,
    text,
    ts.ScriptTarget.Latest,
    false,
    rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const mod: Module = {
    uses: new Map(),
    imports: new Map(),
    exports: new Map(),
    stars: [],
  };
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) {
      const c = st.importClause;
      if (!c || c.isTypeOnly) continue;
      const spec = (st.moduleSpecifier as ts.StringLiteral).text;
      if (c.name) mod.imports.set(c.name.text, { spec, name: "default" });
      const b = c.namedBindings;
      if (b && ts.isNamespaceImport(b))
        mod.imports.set(b.name.text, { spec, name: "*" });
      else if (b)
        for (const e of b.elements)
          if (!e.isTypeOnly)
            mod.imports.set(e.name.text, {
              spec,
              name: (e.propertyName ?? e.name).text,
            });
    } else if (ts.isExportDeclaration(st)) {
      if (st.isTypeOnly) continue;
      const spec = (st.moduleSpecifier as ts.StringLiteral | undefined)?.text;
      const c = st.exportClause;
      if (c && ts.isNamedExports(c)) {
        for (const e of c.elements) {
          const name = (e.propertyName ?? e.name).text;
          if (!e.isTypeOnly)
            mod.exports.set(e.name.text, spec ? { spec, name } : name);
        }
      } else if (spec && c) mod.exports.set(c.name.text, { spec, name: "*" });
      else if (spec) mod.stars.push(spec);
    } else if (ts.isExportAssignment(st)) {
      mod.uses.set("default", usesOf(st.expression));
      mod.exports.set("default", "default");
    } else if (
      ts.isVariableStatement(st) ||
      ts.isFunctionDeclaration(st) ||
      ts.isClassDeclaration(st) ||
      ts.isEnumDeclaration(st)
    ) {
      const has = (kind: ts.SyntaxKind) =>
        st.modifiers?.some((m) => m.kind === kind) ?? false;
      const isDefault = has(ts.SyntaxKind.DefaultKeyword);
      const declared: [string, ts.Node][] = ts.isVariableStatement(st)
        ? st.declarationList.declarations.flatMap((d) =>
            boundNames(d.name).map((n): [string, ts.Node] => [n, d]),
          )
        : [[st.name?.text ?? "default", st]];
      for (const [name, node] of declared) {
        mod.uses.set(name, usesOf(node));
        if (has(ts.SyntaxKind.ExportKeyword))
          mod.exports.set(isDefault ? "default" : name, name);
      }
    }
  }
  return mod;
}

/** The names a variable declaration binds, destructured ones included. */
function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((e) =>
    ts.isBindingElement(e) ? boundNames(e.name) : [],
  );
}

/**
 * The names and literal dynamic imports a declaration mentions as values. A
 * member name (`x.Name`, `{ Name: … }`, a JSX attribute) and a type are not.
 */
function usesOf(root: ts.Node): (string | Ref)[] {
  const uses = new Map<string, string | Ref>();
  const visit = (n: ts.Node): void => {
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return;
    if (ts.isIdentifier(n)) uses.set(n.text, n.text);
    else if (ts.isPropertyAccessExpression(n)) visit(n.expression);
    else if (ts.isPropertyAssignment(n) || ts.isJsxAttribute(n)) {
      if (ts.isComputedPropertyName(n.name)) visit(n.name);
      if (n.initializer) visit(n.initializer);
    } else {
      if (
        ts.isCallExpression(n) &&
        n.expression.kind === ts.SyntaxKind.ImportKeyword
      ) {
        const arg = n.arguments[0];
        if (arg && ts.isStringLiteralLike(arg))
          uses.set(`import ${arg.text}`, { spec: arg.text, name: "*" });
      }
      ts.forEachChild(n, visit);
    }
  };
  visit(root);
  return [...uses.values()];
}
