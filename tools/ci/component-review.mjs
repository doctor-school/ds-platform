import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Audit runs before any install. Read only pnpm's generated package keys, and
// compare with the workspace YAML parser in CI. pnpm 12 locks itself separately.
export function lockedPackages(lock) {
  const versions = new Set();
  const documents = lock.split(/^---\s*$/m).filter((doc) => doc.trim());
  assert(documents.length);
  for (const doc of documents) {
    assert(/^lockfileVersion: '9\.0'\r?$/m.test(doc));
    const section = doc.match(/^packages:\r?\n([\s\S]+?)^snapshots:/m);
    assert(section);
    const keys = section[1]
      .split(/\r?\n/)
      .filter((line) => line.trim() && !line.startsWith("    "));
    assert(keys.length);
    for (const key of keys) {
      const match = key.match(
        /^ {2}('?)((?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)\1:$/,
      );
      assert(match);
      versions.add(match[2]);
    }
  }
  return [...versions].sort();
}

function infrastructure() {
  const refs = new Set();
  const files = execFileSync(
    "git",
    [
      "ls-files",
      "-z",
      "infra/*compose*.yml",
      "infra/*compose*.yaml",
      "apps/*Dockerfile",
      "infra/*Dockerfile",
      "infra/*.terraform.lock.hcl",
    ],
    { encoding: "utf8" },
  );
  for (const file of files.split("\0").filter(Boolean)) {
    const source = readFileSync(file, "utf8");
    for (const [, ref] of source.matchAll(
      /^(?:FROM\s+|[ \t]+["']?image["']?:\s*["']?)([^\s"',]+)/gim,
    )) {
      // Dockerfile stage aliases, our builds and the independently managed IdP.
      if (
        !ref.includes(":") ||
        /^(?:ds-|ghcr\.io\/zitadel\/|\$\{IDP_LOGIN_IMAGE:)/.test(ref)
      )
        continue;
      assert(/^[\w./-]+:[\w.-]+(?:@sha256:[a-f\d]{64})?$/.test(ref));
      refs.add(ref);
    }
    for (const [, name, version] of source.matchAll(
      /^provider "([\w./-]+)" \{\s+version\s*=\s*"([\d.]+)"/gm,
    )) {
      refs.add(name + "@" + version);
    }
  }
  assert(refs.size);
  return [...refs].sort();
}

if (import.meta.main) {
  const packages = lockedPackages(readFileSync("pnpm-lock.yaml", "utf8"));
  const refs = infrastructure();
  const list = (items) => items.map((item) => "- `" + item + "`").join("\n");
  console.log(`## Component review

[Weekly checklist](https://github.com/doctor-school/ds-platform#component-review) · [Renovate dashboard](https://github.com/doctor-school/ds-platform/issues/1460) · [Open PRs](https://github.com/doctor-school/ds-platform/pulls)

Check security findings immediately. Each week review upstream bug fixes even on a clean audit. Record affected consumers, urgency, evidence and the update or deferral in the existing PR or issue. Zitadel is handled separately.

### Infrastructure declarations

Tags are mutable. Resolve the versions inside both images for the target platform, even for digest-only changes. These references do not verify running services.

Read the release notes for [PostgreSQL](https://www.postgresql.org/docs/release/) · [pgvector](https://github.com/pgvector/pgvector/blob/master/CHANGELOG.md) · [Redis](https://github.com/redis/redis/releases) · [Caddy](https://github.com/caddyserver/caddy/releases) · [Centrifugo](https://github.com/centrifugal/centrifugo/releases)

${list(refs)}

<details>
<summary>Locked npm packages including transitive and parallel versions (${packages.length})</summary>

Locate the changelog via the Renovate PR or \`pnpm view <package> repository.url\`. Trace consumers with \`pnpm why -r <package>\`.

${list(packages)}

</details>`);
}
