#!/usr/bin/env node
// tools/deploy/service-set.mjs — pure seam that derives the per-service verify
// set of a deploy from the TARGET tree's compose file (Issue #1896).
//
// Why this exists. `pnpm deploy:prod --ref <sha>` (#1881 / #1886) ships the
// TARGET tree, not `origin/main`. Every per-service assertion in the deploy
// tooling used to hard-code the service list of the LOCAL checkout
// (`portal + admin + doctor`, `doctor` added by #1860 on 2026-09-03). The first
// live hotfix — base `1455bb9c`, which has no `doctor` service — therefore built
// three images on the box and then demanded a fourth that cannot exist at that
// SHA: `doctor=NOSTART`, deploy aborted pre-swap. The gate was right to fail
// closed; its expectation was wrong.
//
// So the set of SHA-tagged images to boot-probe (#1410) and to success-verify
// (DSO-127 `verifyRunningSha`) is READ from the target's
// `infra/deploy/compose/api-prod/compose.yml` — `git show <target>:<path>` in
// prod.mjs, parsed here. Pure, deterministic, unit-tested
// (`service-set.test.mjs`); no git, no ssh, no I/O.
//
// A service belongs to the set iff its `image:` is SHA-tagged by the deploy,
// i.e. `ds-<repo>:${DEPLOY_SHA…}`, and `up` starts it (no `profiles:`). That is
// exactly the "pulled and swapped by this deploy" contract: upstream pins
// (zitadel, centrifugo, node) and the one-shot `ds-api-migrate:<sha>` runner
// (profile `migrate`) are not in it.

/** Path of the api-prod compose file inside the repo tree (git-show ref path). */
export const API_PROD_COMPOSE_PATH =
  "infra/deploy/compose/api-prod/compose.yml";

/**
 * Services deliberately excluded from the PRE-SWAP boot probe: the api needs
 * Postgres/Redis/Zitadel on the compose network, so a detached one-shot would
 * fail for reasons unrelated to the image (see `verifyImagesBoot` in prod.mjs).
 * It still belongs to the full set — `verifyRunningSha` asserts it.
 */
export const BOOT_PROBE_EXCLUDED = Object.freeze(["api"]);

/**
 * `image: ds-<repo>:${DEPLOY_SHA}` / `${DEPLOY_SHA:-local}` / `${DEPLOY_SHA:?}` — the
 * deploy-tagged shape. `:?` is what the pulling composes use (stage slots and api-prod,
 * #2981): an image that is only ever pulled has no `:local` fallback.
 */
const SHA_TAGGED_IMAGE_RE = /^(ds-[a-z0-9][a-z0-9-]*):\$\{DEPLOY_SHA(?::[-?][^}]*)?\}$/;

/**
 * Service names the generated verify shell can carry: lowercase, digit- and
 * dash-bearing, never leading with a digit. Enforced in `deployServiceSet` so a
 * compose rename can never emit a broken `docker inspect` script on prod.
 */
export const SERVICE_NAME_RE = /^[a-z][a-z0-9-]*$/;

/** A service name as a shell variable prefix (`sms-aero` → `sms_aero`). */
export function shellVarName(name) {
  return String(name ?? "").replace(/[^A-Za-z0-9]/g, "_");
}

/** Raised for an empty or unusable derivation — the caller must fail closed. */
export class ServiceSetError extends Error {
  constructor(message) {
    super(message);
    this.name = "ServiceSetError";
  }
}

/**
 * Parse the deploy-tagged services out of a compose file's text. Pure.
 *
 * Deliberately a small line scanner rather than a YAML dependency: the deploy
 * tooling is dependency-free by design (it must run from a maintenance branch
 * with no install), and the shape it reads is a two-space-indented `services:`
 * map whose entries carry an `image:` at four spaces and, for the Next apps, a
 * pinned `PORT:` under `environment:` at six.
 *
 * @param {string} composeText raw compose.yml contents
 * @returns {{ name: string, image: string, port: number|null }[]} in declaration order
 */
export function parseDeployServices(composeText) {
  const lines = String(composeText ?? "").split(/\r?\n/);
  const found = [];
  let inServices = false;
  let current = null;

  for (const raw of lines) {
    const line = raw.replace(/\t/g, "  ");
    if (/^\s*(#.*)?$/.test(line)) continue;

    // A top-level key ends the services map (`volumes:`, `name:`, …).
    if (/^\S/.test(line)) {
      inServices = /^services:\s*$/.test(line);
      current = null;
      continue;
    }
    if (!inServices) continue;

    const header = /^ {2}([A-Za-z0-9][A-Za-z0-9._-]*):\s*$/.exec(line);
    if (header) {
      current = { name: header[1], image: null, port: null, profiled: false };
      continue;
    }
    if (!current) continue;

    // A profiled service is a one-shot `compose run` target (migrate), never
    // started by `up` — it has no running container to verify.
    if (/^ {4}profiles:/.test(line)) {
      current.profiled = true;
      continue;
    }

    const image = /^ {4}image:\s*(\S+)/.exec(line);
    if (image) {
      const m = SHA_TAGGED_IMAGE_RE.exec(image[1]);
      if (m) {
        current.image = m[1];
        found.push(current);
      }
      continue;
    }
    // `PORT: "3001"` under `environment:`. The exact key on purpose — never
    // SMS_AERO_ADAPTER_PORT / ZITADEL_DATABASE_POSTGRES_PORT.
    const port = /^ {6}PORT:\s*"?(\d{2,5})"?\s*$/.exec(line);
    if (port && current.image) current.port = Number(port[1]);
  }

  return found
    .filter(({ profiled }) => !profiled)
    .map(({ name, image, port }) => ({ name, image, port }));
}

/**
 * The full set of services this deploy builds, swaps and must verify, derived
 * from the TARGET tree's compose text. Fail-closed: an empty or unparsable
 * derivation throws rather than letting the deploy "verify nothing".
 *
 * @param {string} composeText
 * @param {{ source?: string }} [opts] human label for the error message
 * @returns {{ name: string, image: string, port: number|null }[]}
 */
export function deployServiceSet(composeText, { source } = {}) {
  const at = source ? ` (${source})` : "";
  const services = parseDeployServices(composeText);
  if (services.length === 0) {
    throw new ServiceSetError(
      `no SHA-tagged services found in ${API_PROD_COMPOSE_PATH}${at} —` +
        ` expected at least one \`image: ds-<repo>:\${DEPLOY_SHA…}\` entry.` +
        ` Refusing to deploy: a deploy that verifies nothing is not verified.`,
    );
  }
  // The deploy generates shell that turns each service name into a variable
  // prefix (`shVar` in prod.mjs). Reject a name that cannot survive that
  // transform STRUCTURALLY — a leading digit emits an invalid assignment, and
  // two names differing only in `.` vs `-` would collapse onto one variable and
  // silently compare the same container twice. Safe-by-construction beats
  // safe-by-current-content.
  const illegal = services
    .map((s) => s.name)
    .filter((n) => !SERVICE_NAME_RE.test(n));
  if (illegal.length > 0) {
    throw new ServiceSetError(
      `service name(s) unusable in the generated verify shell in` +
        ` ${API_PROD_COMPOSE_PATH}${at}: ${illegal.join(", ")} —` +
        ` expected \`[a-z][a-z0-9-]*\`.`,
    );
  }
  // Dedupe on the SHELL-VARIABLE form, not the raw name: `a.b` and `a-b` are
  // distinct compose services but one shell variable.
  const dupes = services
    .map((s) => shellVarName(s.name))
    .filter((n, i, all) => all.indexOf(n) !== i);
  if (dupes.length > 0) {
    throw new ServiceSetError(
      `duplicate (or shell-variable-colliding) service name(s) in` +
        ` ${API_PROD_COMPOSE_PATH}${at}: ${dupes.join(", ")}`,
    );
  }
  return services;
}

/**
 * The app-only rollback boundary (#1896). `rollback()` re-points `DEPLOY_SHA`
 * and restarts containers; it does NOT ship a tree, so `docker compose up -d`
 * runs against the compose ALREADY on the box — the one the last deploy
 * shipped, which is newer than the rollback target. A service the target
 * predates is still declared there as `ds-<svc>:${DEPLOY_SHA:?}`, so the
 * rollback would demand a `ds-<svc>:<target>` image that was never produced for
 * that SHA (no recorded digest serves it), and that surface would stay on — or
 * be torn off — the very release being reverted.
 *
 * So an app-only rollback may not cross a service-introduction boundary. Pure
 * verdict over the two derived sets; the caller dies on `ok: false` before any
 * ssh. The live set SHRINKING relative to the target (a service removed between
 * target and prod) is fine — nothing on the box would be rebuilt.
 *
 * @param {{ name: string }[]} liveServices set derived from the LIVE prod SHA
 * @param {{ name: string }[]} targetServices set derived from the rollback target
 * @returns {{ ok: boolean, extra: string[], reason: string|null }}
 */
export function rollbackBoundaryVerdict(liveServices, targetServices) {
  const targetNames = new Set((targetServices ?? []).map((s) => s.name));
  const extra = (liveServices ?? [])
    .map((s) => s.name)
    .filter((n) => !targetNames.has(n));
  if (extra.length === 0) return { ok: true, extra: [], reason: null };
  return {
    ok: false,
    extra,
    reason:
      `an app-only rollback cannot cross a service-introduction boundary:` +
      ` prod currently runs service(s) the rollback target does not declare —` +
      ` ${extra.join(", ")}. The box's compose still declares them as` +
      ` \`ds-<svc>:\${DEPLOY_SHA}\`, and no image of theirs exists for the` +
      ` rollback SHA: \`docker compose up -d\` cannot put that surface back on` +
      ` the target, so a "ROLLBACK OK" would be untrue for it.` +
      ` Ship a forward fix, or \`pnpm deploy:prod --ref <sha>\` a tree that` +
      ` actually declares the state you want.`,
  };
}

/**
 * The subset the PRE-SWAP boot probe runs against (#1410): every deploy-tagged
 * service except the api. Each needs a pinned PORT — without one the probe
 * cannot tell a booted app from a dead one, so an unpinned service is a hard
 * error rather than a silently skipped assertion.
 *
 * @param {{ name: string, image: string, port: number|null }[]} services
 * @returns {{ name: string, image: string, port: number }[]}
 */
export function bootProbeSet(services) {
  const probed = (services ?? []).filter(
    (s) => !BOOT_PROBE_EXCLUDED.includes(s.name),
  );
  const unpinned = probed.filter((s) => !s.port);
  if (unpinned.length > 0) {
    throw new ServiceSetError(
      `service(s) without a pinned \`PORT:\` in ${API_PROD_COMPOSE_PATH}:` +
        ` ${unpinned.map((s) => s.name).join(", ")} — the pre-swap boot probe` +
        ` (#1410) needs the port the image listens on.`,
    );
  }
  if (probed.length === 0) {
    throw new ServiceSetError(
      `the pre-swap boot probe (#1410) derived an EMPTY service set from` +
        ` ${API_PROD_COMPOSE_PATH} — refusing to swap unverified images.`,
    );
  }
  return probed;
}

/** The holding proxy between the storefront servers and the api (#5030). */
export const HOLDING_PROXY = "api-proxy";

/**
 * The holding proxy as a compose text declares it, for the running verify: every page
 * read goes through it, so a release with a broken one is not done. It runs a pinned
 * image, which no release pulls or replaces, so it is not in `deployServiceSet`. A
 * target from before it declares none: `[]`.
 *
 * @param {string} composeText
 * @returns {{ name: string, image: string, pinned: true }[]}
 */
export function holdingProxyOf(composeText) {
  const lines = String(composeText ?? "").split(/\r?\n/);
  const at = lines.findIndex((line) => line.trimEnd() === `  ${HOLDING_PROXY}:`);
  if (at < 0) return [];
  for (const line of lines.slice(at + 1)) {
    if (/^ {0,2}[^\s#]/.test(line)) break; // the next service or top-level key
    const image = /^ {4}image:\s*(\S+)/.exec(line);
    if (image) return [{ name: HOLDING_PROXY, image: image[1], pinned: true }];
  }
  throw new ServiceSetError(`${HOLDING_PROXY} is declared without an \`image:\``);
}

/** The image a service's container must run after the release of `sha`. */
export function runningImage(service, sha) {
  return service.pinned ? service.image : `${service.image}:${sha}`;
}

/** `api + portal + admin` — the human label for a derived set. */
export function formatServiceNames(services) {
  return (services ?? []).map((s) => s.name).join(" + ");
}

/** `ds-api / ds-portal / ds-admin` — the human label for the built repos. */
export function formatServiceImages(services, sep = " + ") {
  return (services ?? []).map((s) => s.image).join(sep);
}

