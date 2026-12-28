import { isDeepStrictEqual } from "node:util";
import { parseAllDocuments } from "yaml";

export function isVersionPackagesPr(metadata) {
  return (
    metadata?.headRefName === "changeset-release/main" &&
    metadata?.author?.is_bot === true &&
    ["app/github-actions", "github-actions[bot]"].includes(
      metadata.author.login,
    )
  );
}

function readLock(source) {
  const docs = parseAllDocuments(source);
  if (
    ![1, 2].includes(docs.length) ||
    docs.some((doc) => doc.errors.length || doc.warnings.length)
  )
    return null;

  // Normalizing a workspace reference must never mutate an aliased snapshot.
  const graph = docs.at(-1).toJS({ maxAliasCount: 0 });
  if (
    !graph?.importers?.["."] ||
    graph.importers["."].packageManagerDependencies
  )
    return null;
  if (docs.length === 1) return { graph, manager: null };

  const manager = docs[0].toJS({ maxAliasCount: 0 });
  if (!manager?.importers?.["."]?.packageManagerDependencies?.pnpm) return null;
  // ADR-0008 SD1: only the workspace graph may be regenerated. Compare
  // everything preceding its document marker, including comments and quoting.
  return { graph, manager: source.slice(0, docs[1].range[0]) };
}

/** Complete base/head blobs are supplied from the PR's native git comparison. */
export function classifyReleaseFiles(files) {
  const versions = new Map();
  const deny = (reason) => ({
    ok: false,
    reason: `Version Packages: ${reason}`,
  });
  for (const file of files) {
    if (file.previous_filename)
      return deny("renames are not release regeneration");
    const path = file.filename;
    if (/^(?:apps|packages)\/[^/]+\/package\.json$/.test(path)) {
      if (file.status !== "modified")
        return deny(`manifest must already exist: ${path}`);
      let before, after;
      try {
        before = JSON.parse(file.baseContent);
        after = JSON.parse(file.headContent);
      } catch {
        return deny(`complete manifest blobs unavailable: ${path}`);
      }
      const { version: oldVersion, ...oldRest } = before;
      const { version: newVersion, ...newRest } = after;
      const semver = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
      if (
        !semver.test(oldVersion) ||
        !semver.test(newVersion) ||
        oldVersion === newVersion ||
        !isDeepStrictEqual(oldRest, newRest) ||
        typeof before.name !== "string"
      )
        return deny(`handwritten manifest changes beyond version: ${path}`);
      versions.set(before.name, { oldVersion, newVersion });
    } else if (/^(?:apps|packages)\/[^/]+\/CHANGELOG\.md$/.test(path)) {
      if (!["added", "modified"].includes(file.status))
        return deny(`unexpected changelog operation: ${path}`);
    } else if (
      /^\.changeset\/[^/]+\.md$/.test(path) &&
      path !== ".changeset/README.md"
    ) {
      if (file.status !== "removed" || file.additions !== 0)
        return deny(`changesets may only be consumed: ${path}`);
    } else if (path !== "pnpm-lock.yaml" || file.status !== "modified")
      return deny(`not a release artifact: ${path}`);
  }
  if (!versions.size) return deny("no package version bump");
  for (const file of files.filter(
    (file) => file.filename === "pnpm-lock.yaml",
  )) {
    let before, after;
    try {
      const base = readLock(file.baseContent);
      const head = readLock(file.headContent);
      if (!base || !head) return deny("invalid lockfile");
      if (base.manager !== head.manager)
        return deny("lockfile package manager document changed");
      before = base.graph;
      after = head.graph;
    } catch {
      return deny("complete lockfile blobs unavailable");
    }
    // Only references to packages versioned in this release may change. All
    // external resolutions, settings, importer keys and package snapshots stay exact.
    for (const [workspace, importer] of Object.entries(
      before.importers ?? {},
    )) {
      for (const kind of [
        "dependencies",
        "devDependencies",
        "optionalDependencies",
      ]) {
        for (const [name, dependency] of Object.entries(importer[kind] ?? {})) {
          const bump = versions.get(name);
          const next = after.importers?.[workspace]?.[kind]?.[name];
          if (!bump || !next) continue;
          for (const key of ["specifier", "version"]) {
            const old = dependency[key];
            if (typeof old !== "string") continue;
            const prefix =
              old.startsWith("^") || old.startsWith("~") ? old[0] : "";
            if (
              old === `${prefix}${bump.oldVersion}` &&
              next[key] === `${prefix}${bump.newVersion}`
            )
              next[key] = old;
          }
        }
      }
    }
    if (!isDeepStrictEqual(before, after))
      return deny("lockfile changes beyond versioned workspace references");
  }
  return {
    ok: true,
    reason:
      "Native Version Packages bot; complete diff contains only verified release regeneration",
  };
}
