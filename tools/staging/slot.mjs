#!/usr/bin/env node
// tools/staging/slot.mjs — the slot tool, on the production deploy shape
// (Issue #2194; staging tech spec §3 «Slots» / §5 «Converge» / §8 step 4).
//
// A SLOT is one compose project running the product service set (`api`, `portal`,
// `doctor`, `admin`, `centrifugo`, plus a `migrate` one-shot) from images PULLED by the
// digests `runtime-images.yml` recorded for the commit (#2981) and tagged locally
// `ds-<image>:<full sha>`. Nothing is built on the box. The local tag is global per
// commit, and `docker ps` is the single authority on which slots are live.
//
// What this module owns:
//   * name derivation — slot → compose project, network, database, hostnames,
//     container aliases, tree directory. Every name is derived, never passed in, so a
//     slot cannot be addressed two ways;
//   * live-state parsing — `parseLiveSlots` over `docker ps`, `parseEnvFile` over the
//     box env files; free disk is measured BY THE BOX (`freeSpaceFloorScript`). Nothing is cached;
//   * remote RENDERING — `quoteCommand` and `remoteWriteScript` turn a plan step into
//     the text one ssh invocation runs. Nothing in this file executes locally;
//   * the ordered plans for `up` / `sync` / `down` / `reset` / `gc`, returned as DATA.
//     Every effect is injected, so every plan above is offline-testable.
//
// Style and guards are `golden-db.mjs`'s: pure planners, one injected executor, a
// thin CLI behind `invokedDirectly`. Database identifiers reuse that module's
// `DB_NAME_RE` / `assertDatabaseName` / `terminateBackendsStatement` rather than a
// second, subtly different guard; the compose service set reuses
// `tools/deploy/service-set.mjs`, the one production already verifies against.
//
// `reset main --yes --ref <sha>` drops `ds_main`, re-clones it from `ds_golden` and
// re-runs the ordinary converge on that SHA; it appends one audit line per run.
// `reset-identities <slot>` converges the golden fixture at the shared Zitadel, writes
// the tool-owned `DS_GOLDEN_SUB_*` file and flushes the slot's Redis logical database.
// Both IdP converges — the whole redirect-URI set on every `up`/`down`, and the golden
// identities — live in `idp.mjs` and arrive here as ONE injected `idp` effect.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  IMAGE_REGISTRY,
  IMAGES_WORKFLOW,
  KEPT_LOCAL_IMAGE_IDS_SHELL,
  RECORDED_IMAGE_NAMES,
  REGISTRY_PULL_TOKEN_FILE,
  RegistryError,
  assertImageDigests as registryAssertImageDigests,
  assertImageRefs as registryAssertImageRefs,
  IMAGES_FILE_STDIN,
  imageDigestScript as registryImageDigestScript,
  localImageTag,
  pullAndTagArgv,
  readImageManifestFile,
  recordedImageNames,
  RELEASE_MANIFEST_REFS,
  registryLogoutArgv,
  repoDigestsMatch,
  repoDigestsProbeArgv,
  resolveRecordedImages as registryResolveRecordedImages,
  resolveRecordedImagesViaGh as registryResolveRecordedImagesViaGh,
  selectImagesRun as registrySelectImagesRun,
  validateImageManifest as registryValidateImageManifest,
} from "../deploy/lib/registry.mjs";

import {
  BOX_ENTRYPOINTS,
  LOCAL_EXECUTOR,
  STALL_BUDGET_BUILD_MS,
  STALL_BUDGET_DEFAULT_MS,
  releaseFinishArgv,
  releaseForgetArgv,
  releaseInstallScript,
  releaseStateDir,
  runDurableStep,
  shipTree,
  sshCapture,
  sshScript,
} from "../deploy/lib/remote.mjs";
import {
  bootProbeSet,
  deployServiceSet,
  holdingProxyOf,
  runningImage,
  shellVarName,
} from "../deploy/service-set.mjs";
import {
  GOLDEN_SEED_ARGV,
  GOLDEN_DB_BASE,
  assertDatabaseName,
  terminateBackendsStatement,
} from "./golden-db.mjs";
import {
  GOLDEN_IDP_ACCOUNTS,
  GOLDEN_PASSWORD_STATE_PATH,
  GOLDEN_SUBJECTS_PATH,
  GOLDEN_SUBJECT_ENV_VARS,
  IDP_PAT_FILE,
  agentAdminCode,
  convergeStageStaff,
  convergeGoldenIdentities,
  convergeRedirectUris,
  convergeStorefrontClients,
  createIdpClient,
  ensureStorefrontClientKeys,
  slotStorefrontClientIds,
  parseStageStaffSecrets,
  parsePinnedUris,
  renderStageStaffSecrets,
  renderGoldenSubjectsEnv,
  readCurrentSubjects,
  stageStaffFor,
  unionUris,
} from "./idp.mjs";
import { alignGoldenSubjects } from "./golden-subjects.mjs";
import { STG_INFRA_COMPOSE_PATH, applyStageEdgeConfig } from "./edge-config.mjs";
import { HOLD_REFUSED_EXIT, convergeHoldCheck, readHoldScript } from "./slot-hold.mjs";

/** Raised for an unusable input or plan — the caller must fail closed. */
export class SlotError extends Error {
  constructor(message) {
    super(message);
    this.name = "SlotError";
  }
}

// --- constants ---------------------------------------------------------------

/**
 * `main` (the merged head) or `pr-<N>` (a preview). Nothing else is a slot.
 *
 * Also the authority `parseLiveSlots` filters compose projects through: a project
 * named `slot-<something else>` is somebody else's, never a slot.
 */
export const SLOT_NAME_RE = /^(?:main|pr-[1-9][0-9]{0,9})$/;

/** A full commit id — the image tag, verbatim, exactly as production tags. */
export const FULL_SHA_RE = /^[0-9a-f]{40}$/;

/**
 * An image this tool may remove: `ds-<repo>:<full sha>`.
 *
 * The tag carries no slot any more (the box holds one image set per COMMIT, which two
 * slots converged on the same commit share), so the gc authority is the live image
 * list, not the tag. The `ds-` prefix keeps every shared-infra image — caddy,
 * postgres, zitadel — structurally out of reach of `image rm`.
 */
export const SLOT_IMAGE_RE = /^ds-[a-z0-9][a-z0-9-]*:[0-9a-f]{40}$/;

/** RAM budget, not a preference: §3 «Box» sizes the box for `main` + 3 previews. */
export const PREVIEW_SLOT_CAP = 3;

/** Redis logical databases available to previews; `main` owns 0 (§3 «Slots»). */
export const REDIS_DB_MIN = 1;
export const REDIS_DB_MAX = 15;

/** The shared edge container `slot up` attaches to each slot network. */
export const CADDY_CONTAINER = "stg-infra-caddy-1";

/** The shared Postgres container the CLI reaches `psql` through. */
export const POSTGRES_CONTAINER = "stg-infra-postgres-1";

/**
 * The shared Redis container. One instance, one logical database per slot — so the
 * only per-slot reset is a `FLUSHDB` against that slot's index, never a `FLUSHALL`
 * (which would drop every other slot's sessions, OTP challenges and rate-limit keys).
 */
export const REDIS_CONTAINER = "stg-infra-redis-1";

/**
 * The shared MinIO container, one bucket per slot.
 *
 * Staging never touches the production Timeweb bucket (`infra/deploy/compose/stg-infra/compose.yml`
 * → `minio`), so a slot's uploads need a bucket of their own here — created by
 * {@link slotBucketCreateCommand} on every converge and dropped with the rest of a
 * preview's state by {@link slotBucketRemoveCommand}.
 */
export const MINIO_CONTAINER = "stg-infra-minio-1";

/** The public S3 host every slot's api signs its URLs for (one host, many buckets). */
export function s3Hostname(baseDomain) {
  assertBaseDomain(baseDomain);
  return `s3.${baseDomain}`;
}

/** Per-slot, non-secret env files. The box secret set stays in ONE file. */
export const SLOT_ENV_DIR = "/etc/ds-platform/slots";
export const STAGE_ENV_FILE = "/etc/ds-platform/stage.env";

/**
 * One shipped tree per slot, under the deploy user's own home.
 *
 * Production ships to `$HOME/ds-platform` (`tools/deploy/lib/remote.mjs`); a slot
 * ships to `$HOME/ds-platform.slots/<slot>`. The tree is DISPOSABLE — nothing is
 * preserved across ships, because everything durable (the database, the env file,
 * the audit log) lives outside it.
 */
export const SLOT_TREE_ROOT = "$HOME/ds-platform.slots";

/**
 * The ssh destination of the staging box; overridable for an ad-hoc stand. A `--local`
 * run (#2985: the box's own release driver) sets it to `LOCAL_EXECUTOR` before the box
 * is touched, so every step runs through the same transport on the box itself.
 */
export let STAGE_1 = process.env.DS_STAGE_SSH || "ds-stage-1";

/** The stand's basic-auth plaintext, root-only on the box (the box-local health check reads it). */
export const STAGE_BASIC_AUTH_FILE = "/etc/ds-platform/stage-basic-auth.txt";

/** The root of the tree this module runs from — what a `--local` run ships as the slot tree. */
export const SELF_TREE = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]+$/, "");

/**
 * Compose services that run once and exit.
 *
 * `bootProbeSet` demands a pinned `PORT:` from everything it probes, which is right
 * for a long-running service and meaningless for a one-shot: `migrate` listens on
 * nothing. Filtered out HERE rather than by widening `service-set.mjs`, so the
 * production boot probe keeps its shape unchanged.
 */
export const SLOT_ONE_SHOT_SERVICES = Object.freeze(["migrate"]);


/** Production's image retention and BuildKit cache ceiling, not an invented pair. */
export const IMAGE_RETENTION = 3;
export const BUILD_CACHE_RESERVED_SPACE = "10GB";

/**
 * Append-only audit trail of the destructive operator commands.
 *
 * `reset main` throws away the accumulated staging data of the shared `main` slot.
 * That is a legitimate operator action, but it must never be deniable: one line per
 * run naming the human, the moment and the SHA the slot was re-converged on.
 */
export const SLOT_LOG_DIR = "/var/log/ds-platform";
export const SLOT_LOG_PATH = `${SLOT_LOG_DIR}/slot.log`;

/**
 * Free-disk floor on the Docker root — held by every `up`/`sync` BEFORE it ships or
 * pulls, and by `gc` (#3248).
 *
 * Below it the box reclaims: the `ds-*:<sha>` images no container's bundle uses beyond
 * the newest `FLOOR_KEEP_NEWEST` of each repo, the registry digest records no kept tag
 * shares, then the dangling-image prune `image prune -f --filter until=24h`. A
 * converge still below it after reclaiming refuses to pull: a full disk takes the
 * shared stg-infra postgres down with it (`postmaster.pid: No space left on device`).
 * Above it nothing extra runs, so the BuildKit cache survives a healthy box.
 */
export const GC_FREE_SPACE_FLOOR = "10GB";
export const GC_FREE_SPACE_FLOOR_BYTES = 10 * 1024 ** 3;
/**
 * Tags per `ds-*` repo the below-floor reclaim never removes, newest by CreatedAt
 * (#3306): one per slot that can converge at once (`main` + the preview cap), so a
 * slot's fresh pull of a current build survives another slot's reclaim in the window
 * between its pull and its `up -d`, where no container uses it yet.
 */
export const FLOOR_KEEP_NEWEST = 1 + PREVIEW_SLOT_CAP;
export const DOCKER_ROOT = "/var/lib/docker";
/** Seconds between the progress probes of a long reclaim (see `progressShell`). */
export const RECLAIM_BEAT_SECONDS = 30;
/**
 * No-output budget of a reclaim step. A reclaim prints a line whenever free space
 * moved; a phase that frees nothing for this long is treated as a hang.
 */
export const STALL_BUDGET_RECLAIM_MS = 15 * 60 * 1000;

// --- name derivation ---------------------------------------------------------

export function assertSlotName(slot) {
  if (!SLOT_NAME_RE.test(String(slot ?? ""))) {
    throw new SlotError(
      `unusable slot name: ${JSON.stringify(slot)} — expected \`main\` or \`pr-<N>\``,
    );
  }
  return slot;
}

/** `pr-2034` → 2034; `main` → null. */
export function previewNumber(slot) {
  assertSlotName(slot);
  return slot === "main" ? null : Number(slot.slice(3));
}

/**
 * The slot's ds-release env (#2982): `main` → `stage-main`, `pr-<N>` → `stage-pr-<N>`.
 * Its long box steps run as durable units `ds-<env>-<sha12>-<step>`.
 */
export function slotReleaseEnv(slot) {
  assertSlotName(slot);
  return slot === "main" ? "stage-main" : `stage-${slot}`;
}

/** Attach the release unit `step` of this converge to a plan step (or pull item). */
function durable(slot, sha, step, planStep) {
  return { ...planStep, durable: { env: slotReleaseEnv(slot), sha, step } };
}

/**
 * Drop the env's recorded verdicts once what they describe is gone — a torn-down
 * slot, or `main` re-cloned (its `migrate` must run again). Probed first, so a box
 * that has never run ds-release stays tear-down-able.
 */
function forgetReleaseStep(slot) {
  const env = slotReleaseEnv(slot);
  return {
    kind: "ensure-absent",
    label: "forget the release state",
    items: [{ probe: ["sudo", "test", "-e", releaseStateDir(env)], remove: releaseForgetArgv(env) }],
  };
}

/** Compose project name — also the slot's own network name (see below). */
export function composeProjectName(slot) {
  return `slot-${assertSlotName(slot)}`;
}

/**
 * The slot's own compose network.
 *
 * Named explicitly (not `<project>_default`) because `slot up` connects the shared
 * Caddy container to it by name from the host, and `slot down` disconnects it.
 */
export function slotNetworkName(slot) {
  return `slot-${assertSlotName(slot)}`;
}

/**
 * `main` → `ds_main`, `pr-2034` → `ds_pr_2034`.
 *
 * The dash cannot survive: the name reaches `CREATE DATABASE` as raw SQL text, and
 * `golden-db.mjs`'s guard (the one the template build already uses) rejects it.
 */
export function slotDatabaseName(slot) {
  assertSlotName(slot);
  return assertDatabaseName(`ds_${slot.replace(/-/g, "_")}`);
}

const DOMAIN_RE =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

export function assertBaseDomain(baseDomain) {
  if (!DOMAIN_RE.test(String(baseDomain ?? ""))) {
    throw new SlotError(
      `unusable STAGE_BASE_DOMAIN: ${JSON.stringify(baseDomain)} — expected a hostname like stage.doctor.school`,
    );
  }
  return baseDomain;
}

/**
 * The public hostnames of a slot under the wildcard record (§3 «Hostnames»); `login`
 * is the slot's sign-in host (ADR-0015 §4), the base URI its storefront clients carry.
 */
export function slotHostnames(slot, baseDomain) {
  assertSlotName(slot);
  assertBaseDomain(baseDomain);
  return {
    academy: `academy-${slot}.${baseDomain}`,
    doctor: `doctor-${slot}.${baseDomain}`,
    admin: `admin-${slot}.${baseDomain}`,
    api: `api-${slot}.${baseDomain}`,
    login: `login-${slot}.${baseDomain}`,
  };
}

/** The shared IdP origin — one host for every slot, never per-slot (§3 «Identity»). */
export function idpHostname(baseDomain) {
  assertBaseDomain(baseDomain);
  return `id.${baseDomain}`;
}

/**
 * The container names the Caddy `(slot)` snippet dials.
 *
 * `infra/deploy/compose/stg-infra/Caddyfile` reverse-proxies `{args[0]}-portal:3001`
 * and friends, so these names are a CONTRACT, not an implementation detail: the slot
 * compose sets them as `container_name`.
 */
export function containerAliases(slot) {
  assertSlotName(slot);
  return {
    api: `${slot}-api`,
    portal: `${slot}-portal`,
    doctor: `${slot}-doctor`,
    admin: `${slot}-admin`,
    login: `${slot}-login`,
    centrifugo: `${slot}-centrifugo`,
  };
}

export function shortSha(sha) {
  if (!FULL_SHA_RE.test(String(sha ?? ""))) {
    throw new SlotError(
      `unusable commit id: ${JSON.stringify(sha)} — expected a full 40-character lowercase hex SHA`,
    );
  }
  return sha.slice(0, 7);
}

/** One shipped tree per slot — disposable, and never shared with another slot. */
export function slotTreeDir(slot) {
  return `${SLOT_TREE_ROOT}/${assertSlotName(slot)}`;
}

/** The compose file inside the slot's OWN tree, at the SHA that tree was shipped at. */
export function slotComposeFile(slot) {
  return `${slotTreeDir(slot)}/infra/deploy/compose/slot/compose.yml`;
}

export function slotEnvPath(slot) {
  return `${SLOT_ENV_DIR}/${assertSlotName(slot)}.env`;
}

/**
 * The slot's SECRET sign-in-host half (#3171, #3172), root-only beside the slot env:
 * the slot's storefront client ids and private_key_jwt keys, its
 * `SIGN_IN_RECORD_KEY` and its `INTERNAL_API_TOKEN`. A file of its own because the
 * slot env is non-secret by contract, and every secret here is tool-minted per slot
 * — never in git, never in the shared `stage.env`. Only the api mounts it; the
 * storefront servers get the token alone from {@link slotInternalEnvPath}.
 */
export function slotSignInEnvPath(slot) {
  return `${SLOT_ENV_DIR}/${assertSlotName(slot)}.sign-in.env`;
}

/**
 * The storefront servers' (portal, doctor) root-only slice of the sign-in env:
 * ONLY `INTERNAL_API_TOKEN` (003 EARS-62/71), the very value the api reads from
 * {@link slotSignInEnvPath} — written by the same converge, from that one value. A
 * file of its own so a storefront server never holds a client's private_key_jwt key
 * or the record key.
 */
export function slotInternalEnvPath(slot) {
  return `${SLOT_ENV_DIR}/${assertSlotName(slot)}.internal.env`;
}

/**
 * The slot's optional Telegram connector env (048 EARS-24, #4165): root-only,
 * placed by hand on the ONE slot whose api may poll the stand bot's token
 * (`TELEGRAM_BOT_TOKEN`). The slot compose loads it with `required: false`, so a
 * slot without it runs the connector off. `down` of a preview removes it.
 */
export function slotTelegramEnvPath(slot) {
  return `${SLOT_ENV_DIR}/${assertSlotName(slot)}.telegram.env`;
}

const RECORD_KEY_BYTES = 32;
const INTERNAL_TOKEN_BYTES = 32;
/** The storefront client keys a sign-in env already holds: `{ academy, doctor }`. */
export function slotClientKeysOf(text) {
  const env = parseEnvFile(text ?? "");
  return {
    academy: env.IDP_ACADEMY_CLIENT_KEY || undefined,
    doctor: env.IDP_DOCTOR_CLIENT_KEY || undefined,
  };
}
const internalTokenOf = (text) => {
  const value = parseEnvFile(text ?? "").INTERNAL_API_TOKEN ?? "";
  return /^[A-Za-z0-9+/=_-]+$/.test(value) && Buffer.byteLength(value, "utf8") >= INTERNAL_TOKEN_BYTES
    ? value
    : null;
};
const recordKeyOf = (text) => {
  const value = parseEnvFile(text ?? "").SIGN_IN_RECORD_KEY ?? "";
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value) && Buffer.from(value, "base64").length === RECORD_KEY_BYTES
    ? value
    : null;
};

/**
 * The sign-in env of `slot`: `clientIds` and `clientKeys` (003 EARS-62: each
 * storefront client's private_key_jwt JSON key, kept-or-minted by
 * `ensureStorefrontClientKeys`) from the IdP converge, plus the two tool-minted
 * secrets `existing` (the file as it is on the box) already holds — kept, so a
 * re-converge neither orphans records sealed under the record key nor rotates the
 * storefront servers' token under a running api — or fresh random ones: the record
 * key (003 EARS-64: AES-256-GCM, base64 of 32 bytes) and `INTERNAL_API_TOKEN`
 * (EARS-62/71: base64 of 32 random bytes, the ≥32-byte shape the api accepts).
 */
export function renderSlotSignInEnv({ slot, clientIds, clientKeys, existing }) {
  assertSlotName(slot);
  if (!clientIds?.academy || !clientIds?.doctor) {
    throw new SlotError(`cannot render the sign-in env of slot ${slot}: a storefront client id is missing`);
  }
  if (!clientKeys?.academy || !clientKeys?.doctor) {
    throw new SlotError(`cannot render the sign-in env of slot ${slot}: a storefront client key is missing`);
  }
  const key = recordKeyOf(existing) ?? randomBytes(RECORD_KEY_BYTES).toString("base64");
  const token = internalTokenOf(existing) ?? randomBytes(INTERNAL_TOKEN_BYTES).toString("base64");
  return [
    `# generated by tools/staging/slot.mjs for slot ${slot} — do not edit by hand`,
    `IDP_ACADEMY_CLIENT_ID=${clientIds.academy}`,
    `IDP_DOCTOR_CLIENT_ID=${clientIds.doctor}`,
    `IDP_ACADEMY_CLIENT_KEY=${clientKeys.academy}`,
    `IDP_DOCTOR_CLIENT_KEY=${clientKeys.doctor}`,
    `SIGN_IN_RECORD_KEY=${key}`,
    `INTERNAL_API_TOKEN=${token}`,
    "",
  ].join("\n");
}

/**
 * The storefront servers' internal env of `slot`: the `INTERNAL_API_TOKEN` line of
 * `signInEnv` (a rendered sign-in env) and nothing else. Refuses on a sign-in env
 * without a usable token rather than hand the storefronts an empty credential.
 */
export function renderSlotInternalEnv({ slot, signInEnv }) {
  assertSlotName(slot);
  const token = internalTokenOf(signInEnv);
  if (!token) {
    throw new SlotError(`cannot render the internal env of slot ${slot}: the sign-in env has no INTERNAL_API_TOKEN`);
  }
  return [
    `# generated by tools/staging/slot.mjs for slot ${slot} — do not edit by hand`,
    `INTERNAL_API_TOKEN=${token}`,
    "",
  ].join("\n");
}

/**
 * Write `slot`'s sign-in env from a `convergeStorefrontClients` result: read the
 * file as it is on the box (`readExisting`), keep-or-mint the two client keys at the
 * IdP, render, and hand the contents to `write` (the root-only heredoc writer); then
 * hand the storefront servers' token-only slice of that same rendering to
 * `writeInternal`. The secrets go from the IdP answer and the old file into the two
 * writers only — `log` gets key ids and kept/minted verdicts. Any missing id/key
 * refuses before `write`, so the files on the box stay as they were and the api
 * never boots on half a secret set; a failed `writeInternal` leaves a sign-in env
 * whose token the next converge keeps and re-slices.
 */
export async function convergeSlotSignInEnv({
  client,
  result,
  slot,
  readExisting,
  write,
  writeInternal,
  log = () => {},
}) {
  const existing = await readExisting();
  const clientIds = asSlotError(() => slotStorefrontClientIds(result, slot));
  let clientKeys;
  try {
    ({ keys: clientKeys } = await ensureStorefrontClientKeys({
      client,
      projectId: result?.projectId,
      result,
      slot,
      existing: slotClientKeysOf(existing),
      log,
    }));
  } catch (err) {
    throw new SlotError(`cannot key slot ${slot}'s storefront clients: ${err?.message ?? err}`);
  }
  const signInEnv = renderSlotSignInEnv({ slot, clientIds, clientKeys, existing });
  const internalEnv = renderSlotInternalEnv({ slot, signInEnv });
  await write(signInEnv);
  await writeInternal(internalEnv);
  log(
    `  ↳ sign-in env of ${slot}: record key ${recordKeyOf(existing) ? "kept" : "minted"}, ` +
      `internal api token ${internalTokenOf(existing) ? "kept" : "minted"}`,
  );
}

// --- live box state ----------------------------------------------------------

/**
 * Which slots are live, read off `docker ps -a`'s compose-project label.
 *
 * The authority used to be a registry FILE, and a file drifts: a container that died,
 * a `compose down` someone ran by hand, a half-failed converge all left the registry
 * claiming a slot that is not there (or hiding one that is). Docker's own labels
 * cannot drift from docker's own state.
 *
 * Input is one `<project>\t<Config.Image>` line per container. Projects that are not slots
 * (`stg-infra`, anything hand-run) and dangling containers with no project label are
 * dropped rather than guessed at.
 */
export function parseLiveSlots(stdout) {
  const slots = {};
  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [project, image] = line.split("\t");
    if (!project || !project.startsWith("slot-")) continue;
    const name = project.slice("slot-".length);
    if (!SLOT_NAME_RE.test(name)) continue;
    if (!slots[name]) slots[name] = { images: [] };
    const ref = String(image ?? "").trim();
    if (ref && !slots[name].images.includes(ref)) slots[name].images.push(ref);
  }
  return slots;
}

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The box's env files PARSED, never sourced.
 *
 * `stage.env` holds the box secret set and is root-owned; reading it means `sudo cat`
 * over ssh, and what comes back is text. Sourcing it into this process would execute
 * whatever a mis-edit put there; parsing it cannot. A line that is not `KEY=value` is
 * ignored rather than guessed at, and ONE matching pair of surrounding quotes is
 * stripped — the shape `printf '%s=%q'` and a human editor both produce.
 */
export function parseEnvFile(text) {
  const env = {};
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice("export ".length).trim();
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!ENV_KEY_RE.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    const quote = value[0];
    if (
      value.length >= 2 &&
      (quote === '"' || quote === "'") &&
      value.at(-1) === quote
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

// --- remote rendering --------------------------------------------------------

/** Characters that survive an unquoted shell word unchanged. */
const SHELL_SAFE_RE = /^[A-Za-z0-9_@%+=:,./-]+$/;

/**
 * The ONE expansion a rendered command is allowed to carry.
 *
 * The slot tree lives under the deploy user's home, and the tool does not know what
 * that path is — the box does. Quoting `$HOME/...` would ship the four literal
 * characters; leaving the whole argument unquoted would let a slot name expand
 * something else. So the exception is structural: `$HOME` followed only by path
 * segments of otherwise-safe characters, and nothing else.
 */
const HOME_PATH_RE = /^\$HOME(\/[A-Za-z0-9_@%+=:,.-]+)*$/;

/**
 * An argv rendered as ONE line of shell TEXT.
 *
 * Every command this tool runs happens over ssh, which means every command is text at
 * some point. Rendering it here — once, from an argv — is what keeps a slot name, a
 * SHA or an operator's `$(…)` from ever being interpreted: anything that is not
 * structurally safe is single-quoted, and a single quote inside is closed, escaped and
 * re-opened (`'\''`), which no shell metacharacter can escape from.
 */
export function quoteCommand(argv) {
  return (argv ?? [])
    .map((arg) => {
      const text = String(arg);
      if (SHELL_SAFE_RE.test(text) || HOME_PATH_RE.test(text)) return text;
      return `'${text.replace(/'/g, "'\\''")}'`;
    })
    .join(" ");
}

/** The heredoc delimiter every remote write uses — quoted, so nothing expands. */
export const REMOTE_HEREDOC_DELIMITER = "DS_SLOT_EOF";

/**
 * A file placed on the box as root: `mkdir -p`, the mode first (`install -m`, `chmod`),
 * then `tee` from a quoted heredoc.
 *
 * `sudo cat > path` would open the redirect as the CALLING user and fail on a
 * root-owned directory, so the write goes through `tee`, whose stdout is discarded.
 * The heredoc delimiter is single-quoted, so `$VAR` and backticks in the CONTENTS
 * reach the file verbatim.
 *
 * Two refusals, both about the bytes not matching what was rendered: contents holding
 * a lone delimiter line would end the heredoc early and spill the rest into the shell,
 * and contents with no trailing newline would silently gain one from the heredoc.
 */
export function remoteWriteScript(path, contents, mode, { append = false } = {}) {
  const text = String(contents ?? "");
  if (!text.endsWith("\n")) {
    throw new SlotError(
      `refusing to write ${path}: the contents do not end in a newline, and the heredoc ` +
        "would add one — the bytes on the box would differ from the bytes rendered here",
    );
  }
  if (text.split("\n").some((line) => line === REMOTE_HEREDOC_DELIMITER)) {
    throw new SlotError(
      `refusing to write ${path}: the contents contain a lone \`${REMOTE_HEREDOC_DELIMITER}\` ` +
        "line, which would close the heredoc early",
    );
  }
  const slash = path.lastIndexOf("/");
  const dir = slash > 0 ? path.slice(0, slash) : "/";
  const octal = (Number(mode) & 0o7777).toString(8).padStart(4, "0");
  // The mode is set BEFORE the contents arrive: `install -m` creates an absent file
  // empty at that mode, and `tee` keeps the mode of the file it opens — so a 0600
  // secret is never readable under root's umask, not even between two lines. An
  // existing file (an append target included) keeps its bytes; `chmod` tightens it.
  return [
    `sudo mkdir -p ${dir}`,
    `sudo test -e ${path} || sudo install -m ${octal} /dev/null ${path}`,
    `sudo chmod ${octal} ${path}`,
    `sudo tee ${append ? "-a " : ""}${path} >/dev/null <<'${REMOTE_HEREDOC_DELIMITER}'`,
    `${text}${REMOTE_HEREDOC_DELIMITER}`,
  ].join("\n");
}

// --- Redis logical database allocation --------------------------------------

/**
 * One Redis logical database per slot, `main` = 0.
 *
 * Deterministic from the PR number so a re-converge of the same slot lands on the
 * same database and the previous one is not orphaned. A collision with ANOTHER live
 * slot is probed past, never shared: two slots on one database would cross OTP
 * challenges, session revocation and rate-limit keys, and the failure would look like
 * a product bug.
 *
 * The allocation is computed over the WHOLE set at once, sorted by PR number, rather
 * than «whatever is taken right now» — `docker ps` has no stable order, and an
 * order-dependent probe would hand the same slot different databases on two
 * consecutive runs, stranding its sessions in a database nothing reads.
 */
export function allocateRedisDatabase(slot, liveSlots) {
  assertSlotName(slot);
  if (slot === "main") return 0;
  const names = [...new Set([...Object.keys(liveSlots ?? {}), slot])]
    .filter((name) => name !== "main" && SLOT_NAME_RE.test(name))
    .sort((a, b) => previewNumber(a) - previewNumber(b));
  const span = REDIS_DB_MAX - REDIS_DB_MIN + 1;
  const taken = new Set();
  for (const name of names) {
    const start = REDIS_DB_MIN + (previewNumber(name) % span);
    let assigned = null;
    for (let offset = 0; offset < span; offset += 1) {
      const candidate = REDIS_DB_MIN + ((start - REDIS_DB_MIN + offset) % span);
      if (!taken.has(candidate)) {
        assigned = candidate;
        break;
      }
    }
    if (assigned === null) {
      throw new SlotError(
        `no free Redis database in ${REDIS_DB_MIN}..${REDIS_DB_MAX} for ${name}: ` +
          `${[...taken].sort((a, b) => a - b).join(", ")} are all held. ` +
          "Take a slot down (its PR is closed or draft) and converge again.",
      );
    }
    taken.add(assigned);
    if (name === slot) return assigned;
  }
  throw new SlotError(`no Redis database was allocated for ${slot}`);
}

/** The fourth preview is refused — the box is sized for `main` + 3 (§3 «Box»). */
export function assertPreviewCapacity(slot, liveSlots) {
  assertSlotName(slot);
  if (slot === "main") return slot;
  const live = liveSlots ?? {};
  if (live[slot]) return slot;
  const previews = Object.keys(live).filter((name) => name !== "main");
  if (previews.length >= PREVIEW_SLOT_CAP) {
    throw new SlotError(
      `preview cap reached (${PREVIEW_SLOT_CAP}): ${previews.join(", ")} are up, refusing ${slot}. ` +
        `The box is sized for main + ${PREVIEW_SLOT_CAP} idle slots (spec §3 «Box»).`,
    );
  }
  return slot;
}

// --- database clone ----------------------------------------------------------

/**
 * `CREATE DATABASE ds_pr_<N> TEMPLATE ds_golden`, from scratch every time.
 *
 * Postgres refuses to use a template while another session is connected to it, so
 * the template's backends are terminated first — a forgotten `psql` or a concurrent
 * clone would otherwise stall the converge indefinitely.
 *
 * `bootstrap: true` is the ONE case that is not a re-clone: the very first `up main`
 * on a fresh box, where `ds_main` does not exist yet. It emits no `DROP`, because
 * dropping `ds_main` is exactly what must never happen (§4: `main` is persistent and
 * forward-migrated).
 */
export function cloneDatabaseStatements(slot, { bootstrap = false } = {}) {
  assertSlotName(slot);
  if (slot === "main" && !bootstrap) {
    throw new SlotError(
      "refusing to clone `main`: its database is persistent and forward-migrated (spec §4). " +
        "Only the first bring-up on an empty box bootstraps it from the template.",
    );
  }
  const database = slotDatabaseName(slot);
  const template = GOLDEN_DB_BASE;
  const statements = [];
  if (!bootstrap) {
    statements.push(dropDatabaseStatement(database));
  }
  // The template, unlike the dropped database, still needs an explicit terminate:
  // `CREATE DATABASE … TEMPLATE` fails while any session is on the template, and
  // `WITH (FORCE)` exists only for `DROP DATABASE`.
  statements.push(
    terminateBackendsStatement(template),
    `CREATE DATABASE "${database}" TEMPLATE "${template}"`,
  );
  return statements;
}

/**
 * Teardown of a preview database. `main` is never dropped by a teardown.
 *
 * `allowMain: true` is the ONE caller that may: `slot reset main`, which drops
 * `ds_main` only to re-clone it from `ds_golden` in the same plan. The escape lives
 * here rather than in a second, subtly different DROP builder, so the guard and the
 * statement order stay in one place — and so a future caller has to ask for it by
 * name instead of hand-rolling the SQL.
 */
export function dropDatabaseStatements(slot, { allowMain = false } = {}) {
  assertSlotName(slot);
  if (slot === "main" && !allowMain) {
    throw new SlotError(
      "refusing to drop `ds_main`: the main slot's database is persistent (spec §4).",
    );
  }
  return [dropDatabaseStatement(slotDatabaseName(slot))];
}

/**
 * One forced drop (Postgres >= 13; the stage cluster runs 17). A separate
 * `pg_terminate_backend` followed by a plain `DROP` leaves a gap: the slot's api
 * container is still running and its pool reconnects inside it, so the drop fails
 * with «database is being accessed by other users» (#2649). `WITH (FORCE)`
 * terminates and drops atomically, so there is no gap to reconnect into.
 */
function dropDatabaseStatement(database) {
  return `DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`;
}

/**
 * What a converge does to the slot's database.
 *
 * `clone`     — a preview: drop and re-clone from the template, every time.
 * `bootstrap` — the first `up main` on a box with no `ds_main` yet.
 * `reuse`     — `main` afterwards: forward-migrated in place, never re-created.
 */
export function databaseAction({ slot, action, exists }) {
  assertSlotName(slot);
  if (slot !== "main") return "clone";
  if (action === "up" && exists === false) return "bootstrap";
  return "reuse";
}

// --- command plans -----------------------------------------------------------

/**
 * The compose invocation for a slot.
 *
 * `sudo`, because the stand's docker socket is root-owned and every other box command
 * this tool issues is `sudo` too — a mixed set would work for the operator who
 * happens to be in the `docker` group and fail for everyone else.
 *
 * Both env files are passed with `--env-file` so compose INTERPOLATION sees them: the
 * box secret set (`stage.env` — `POSTGRES_PASSWORD`, the Centrifugo pair, the captcha
 * key) and the slot's own non-secret file. That is what lets the slot compose build
 * `DATABASE_URL` from `${POSTGRES_PASSWORD}` + `${SLOT_DB}` without a second on-box
 * copy of the password.
 *
 * `-f` points INTO the slot's own shipped tree: the compose file a slot runs is the
 * one at the commit that slot was converged on, never a shared copy that a later
 * `main` deploy would silently change underneath it.
 */
export function composeBase(slot) {
  return [
    "sudo",
    "docker",
    "compose",
    "--env-file",
    STAGE_ENV_FILE,
    "--env-file",
    slotEnvPath(slot),
    "-p",
    composeProjectName(slot),
    "-f",
    slotComposeFile(slot),
  ];
}

// --- the recorded images (#2981) ---------------------------------------------
//
// Nothing is built on the box. The record, its validation, the pull and the digest
// proof are shared with the production deploy (`tools/deploy/lib/registry.mjs`);
// this section binds them to slot semantics and rethrows a refusal as `SlotError`.

/** The `DEPLOY_SHA` a teardown interpolates the slot compose with — not a SHA, names no image. */
export const SLOT_DOWN_IMAGE_TAG = "teardown";
export { IMAGE_REGISTRY, IMAGES_WORKFLOW, RECORDED_IMAGE_NAMES, REGISTRY_PULL_TOKEN_FILE };

/** Runs `fn`, rethrowing a `RegistryError` as a `SlotError` with the same message. */
function asSlotError(fn) {
  const convert = (err) => {
    throw err instanceof RegistryError ? new SlotError(err.message) : err;
  };
  try {
    const result = fn();
    return result && typeof result.then === "function" ? result.catch(convert) : result;
  } catch (err) {
    return convert(err);
  }
}

const assertImageRefs = (images, options) => asSlotError(() => registryAssertImageRefs(images, options));

/**
 * Slot `main` runs only what a release may run — a `main` or `hotfix/<N>-<slug>`
 * build (the release pre-flight converges it to a `--ref` hotfix target too); a
 * preview its own `pr/<N>` build or a `main` one.
 */
function slotManifestPolicy(slot) {
  assertSlotName(slot);
  return {
    acceptRefs: slot === "main" ? RELEASE_MANIFEST_REFS : ["main", `pr/${slot.slice("pr-".length)}`],
    consumer: `slot ${slot}`,
    mainOnly: slot === "main",
    purpose: "stage",
    pr: slot === "main" ? undefined : slot.slice("pr-".length),
  };
}

/** Validates `images-<sha>.json` for a converge of `slot` on `sha`. */
export function validateImageManifest(manifest, { slot, sha }) {
  const { acceptRefs, consumer } = slotManifestPolicy(slot);
  shortSha(sha);
  return asSlotError(() => registryValidateImageManifest(manifest, { sha, acceptRefs, consumer }));
}

/** The `runtime-images.yml` run whose artifact a converge reads — or a refusal. */
export function selectImagesRun(runs, { slot, sha }) {
  const { mainOnly, purpose } = slotManifestPolicy(slot);
  shortSha(sha);
  return asSlotError(() => registrySelectImagesRun(runs, { sha, mainOnly, purpose }));
}

/** Operator-side resolution of the recorded digests: run → artifact → validated set. */
export function resolveRecordedImages({ slot, sha, gh, readText, tmpDir }) {
  const policy = slotManifestPolicy(slot);
  return asSlotError(() => registryResolveRecordedImages({ ...policy, sha, gh, readText, tmpDir }));
}

/**
 * The images, PULLED by their recorded digest and tagged `ds-<image>:<sha>`.
 *
 * A tag that already exists is reused only when its RepoDigests carry the recorded
 * digest (two slots on one SHA share one image set); any other tag is re-pulled and
 * re-tagged. The pull shell reads the token on the box and logs out on exit
 * (`pullAndTagArgv`); {@link registryLogoutCommand} closes the plan.
 */
export function pullCommandPlan(sha, images) {
  shortSha(sha);
  assertImageRefs(images);
  return {
    kind: "ensure-present",
    label: "pull recorded images",
    stallBudget: "build",
    items: recordedImageNames(images).map((name) => {
      const ref = images[name];
      const tag = localImageTag(name, sha);
      return {
        probe: repoDigestsProbeArgv(tag),
        match: (stdout) => repoDigestsMatch(stdout, ref),
        apply: pullAndTagArgv(ref, tag),
      };
    }),
  };
}

/** One durable unit per image the pull fetches (#2982): `pull-<image>`. */
function durablePulls(slot, sha, images, pull) {
  const names = recordedImageNames(images);
  return {
    ...pull,
    items: pull.items.map((item, index) =>
      durable(slot, sha, `pull-${names[index]}`, item),
    ),
  };
}

/** Unconditional, after the pulls (see `registryLogoutArgv`). */
export function registryLogoutCommand() {
  return { kind: "sh", label: "registry logout", command: registryLogoutArgv() };
}

/** Prints `digest:<image>=OK` per image whose local tag carries its recorded digest. */
export function imageDigestScript({ sha, images }) {
  return asSlotError(() => registryImageDigestScript({ sha, images }));
}

/** A missing verdict is a failure: truncated output must not read as «all match». */
export function assertImageDigests(stdout, images) {
  return asSlotError(() => registryAssertImageDigests(stdout, images));
}

export function upCommandPlan(slot) {
  return {
    kind: "sh",
    label: "up -d",
    command: [
      ...composeBase(slot),
      "up",
      "-d",
      "--no-build",
      "--remove-orphans",
    ],
  };
}

/** The longest wait for a replaced api to answer its healthcheck. */
const API_WAIT_S = 180;

/**
 * The slot's api replaced alone, until healthy, before {@link upCommandPlan} replaces the
 * rest: production's order and its reason (`API_UP` in tools/deploy/prod.mjs, #5030).
 */
export function apiUpCommandPlan(slot) {
  return {
    kind: "sh",
    label: "api up",
    command: [
      ...composeBase(slot),
      "up",
      "-d",
      "--no-build",
      "--wait",
      "--wait-timeout",
      String(API_WAIT_S),
      "api",
    ],
  };
}

/**
 * `docker compose down` for a slot.
 *
 * `-v` for a preview (its anonymous/named volumes are as disposable as its
 * database); NOT for `main`, whose volumes back the persistent slot.
 */
export function downCommandPlan(slot) {
  const command = [...composeBase(slot), "down", "--remove-orphans"];
  if (slot !== "main") command.push("-v");
  return { kind: "sh", label: "compose down", command };
}

/** Migrations run in the slot's OWN `migrate` image — never on the host (§3). */
export function migrateCommandPlan(slot) {
  return {
    kind: "sh",
    label: "migrate",
    command: [
      ...composeBase(slot),
      "--profile",
      "migrate",
      "run",
      "--rm",
      "migrate",
      "pnpm",
      "run",
      "drizzle:migrate:ci",
    ],
  };
}

/**
 * The BRANCH's golden seed, in the branch's own image.
 *
 * A clone of `ds_golden` is already seeded with the template's generation. This step
 * exists for the drift case (§9 «Golden seed drift»): a PR that extends the golden
 * set must see its own rows before the template is rebuilt on the next `main`
 * deploy. The seed is an idempotent upsert (§4), so running it on a fresh clone
 * changes nothing.
 */
export function seedCommandPlan(slot) {
  return {
    kind: "sh",
    label: "seed:golden",
    command: [
      ...composeBase(slot),
      "--profile",
      "migrate",
      "run",
      "--rm",
      "migrate",
      ...GOLDEN_SEED_ARGV,
    ],
  };
}

/**
 * The slot's compose service set, read through production's OWN parser.
 *
 * `deployServiceSet` returns only services whose `image:` is `ds-<repo>:${DEPLOY_SHA…}`
 * — which is exactly why the slot compose had to move onto that tag form: the boot
 * probe and the running-image verification are production's, and a second parser with
 * its own idea of what a SHA-tagged service looks like is how the two drift.
 *
 * `migrate` is filtered out of the probe set rather than given a fake `PORT:`: it
 * runs once and exits, so «did it come up on its port» has no honest answer for it.
 */
export function slotServiceSet(text) {
  const services = deployServiceSet(text, { source: "the slot compose" });
  const longRunning = services.filter(
    (service) => !SLOT_ONE_SHOT_SERVICES.includes(service.name),
  );
  return {
    services,
    longRunning,
    bootProbe: bootProbeSet(longRunning),
    // What the running verify asserts: the holding proxy too (#5030), on its own pin.
    running: [...longRunning, ...holdingProxyOf(text)],
  };
}

/**
 * Is Caddy on this network already? Reads `docker network inspect --format
 * '{{json .Containers}}'`, a map of container id → `{ Name, … }`.
 *
 * The membership question cannot be answered by an exit status: `network inspect`
 * exits 0 for a network that exists whether or not Caddy is on it. So the probe is
 * read for CONTENT, and output that is not the documented shape throws rather than
 * being guessed as «absent» — a wrong «absent» issues a `connect` that then fails.
 */
export function caddyIsAttached(stdout) {
  const text = String(stdout ?? "").trim();
  if (!text || text === "null") return false;
  let containers;
  try {
    containers = JSON.parse(text);
  } catch {
    throw new SlotError(
      `could not read \`docker network inspect --format '{{json .Containers}}'\`: ` +
        `expected a JSON object, got ${text.slice(0, 120)}`,
    );
  }
  if (containers === null) return false;
  if (typeof containers !== "object" || Array.isArray(containers)) {
    throw new SlotError(
      `could not read \`docker network inspect --format '{{json .Containers}}'\`: ` +
        `expected a JSON object, got ${text.slice(0, 120)}`,
    );
  }
  return Object.values(containers).some((entry) => entry?.Name === CADDY_CONTAINER);
}

function caddyAttachmentProbe(slot) {
  return [
    "sudo",
    "docker",
    "network",
    "inspect",
    slotNetworkName(slot),
    "--format",
    "{{json .Containers}}",
  ];
}

/**
 * Caddy joins the slot's network so it resolves `<slot>-portal` and friends.
 *
 * `ensure-present`, the twin of `ensure-absent` below, because neither `docker network
 * connect` nor `disconnect` is idempotent: a re-converge (`sync`, or a second `up` —
 * neither ever tears the network down) finds Caddy already attached and `connect`
 * exits 1 with «endpoint … already exists». Probing first makes the expected no-op a
 * SUCCESS with nothing to do, which leaves the failure of a connect that actually ran
 * meaning exactly one thing: the slot's hostnames resolve to nothing.
 */
export function caddyAttachCommand(slot) {
  return {
    kind: "ensure-present",
    label: "attach caddy",
    items: [
      {
        probe: caddyAttachmentProbe(slot),
        match: caddyIsAttached,
        apply: [
          "sudo",
          "docker",
          "network",
          "connect",
          slotNetworkName(slot),
          CADDY_CONTAINER,
        ],
      },
    ],
  };
}

/**
 * The slot network, made ABSENT after `compose down`.
 *
 * Compose owns `slot-<slot>` (`infra/deploy/compose/slot/compose.yml`) and removes it
 * on a healthy `compose down` — but only if nothing is still attached. So a network
 * that outlives `compose down` means something is still on it, and the §8 step-4
 * acceptance («no container, volume, database or image») is quietly missed.
 */
export function slotNetworkRemoveCommand(slot) {
  const network = slotNetworkName(slot);
  return {
    kind: "ensure-absent",
    label: "remove slot network",
    items: [
      {
        probe: ["sudo", "docker", "network", "inspect", network],
        remove: ["sudo", "docker", "network", "rm", network],
      },
    ],
  };
}

/**
 * The same membership fact as `caddyAttachCommand`, driven to the other end.
 *
 * A `down` after a partial `up` finds Caddy never attached, and `docker network
 * disconnect` exits 1 with «is not connected to network». Probed, that is the desired
 * end state and nothing runs; a disconnect that does run and fails leaves the network
 * un-removable a few steps later, so it stops the teardown instead of being logged.
 */
export function caddyDetachCommand(slot) {
  return {
    kind: "ensure-absent",
    label: "detach caddy",
    items: [
      {
        probe: caddyAttachmentProbe(slot),
        match: caddyIsAttached,
        remove: [
          "sudo",
          "docker",
          "network",
          "disconnect",
          slotNetworkName(slot),
          CADDY_CONTAINER,
        ],
      },
    ],
  };
}

// --- the per-slot object-storage bucket --------------------------------------

/**
 * `main` → `ds-main`, `pr-2034` → `ds-pr-2034`.
 *
 * The dash SURVIVES here, unlike {@link slotDatabaseName}: an S3 bucket name is
 * DNS-shaped (lowercase letters, digits and dashes, 3–63 characters), and an
 * underscore would be rejected by MinIO itself. `SLOT_NAME_RE` already admits only
 * lowercase-and-dash names, so the prefix is the whole transformation.
 */
export function slotBucketName(slot) {
  assertSlotName(slot);
  const bucket = `ds-${slot}`;
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new SlotError(`unusable S3 bucket name for slot ${slot}: ${bucket}`);
  }
  return bucket;
}

/**
 * One `mc` invocation inside the MinIO container, credentials never in the argv.
 *
 * `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` are the container's OWN environment
 * (compose sets them from `S3_ACCESS_KEY` / `MINIO_ROOT_PASSWORD` in `stage.env`), so
 * the secret is expanded by the shell INSIDE the container and never appears in the
 * host's process list, in the ssh command line or in the run log.
 *
 * The alias is re-set on every call rather than assumed: `mc ready local` in the
 * healthcheck proves `mc` exists in the image, not that the alias survives a restart.
 */
function minioCommand(script) {
  return [
    "sudo",
    "docker",
    "exec",
    MINIO_CONTAINER,
    "sh",
    "-c",
    'mc alias set local http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && ' +
      script,
  ];
}

/**
 * The slot's bucket, made PRESENT before `migrate` and the application start.
 *
 * `ensure-present` for the same reason the Caddy attach is: `mc mb` on an existing
 * bucket exits 1 with «already own it», which is the EXPECTED state of every `sync`
 * and every second `up`. Probing first keeps the re-converge a success with nothing
 * to do — and keeps the objects, so pushing a commit to an open PR never wipes what
 * its slot has already uploaded.
 *
 * Before `migrate`, not after `up -d`: the api resolves `S3_BUCKET_UPLOADS` at boot
 * and the branch seed (`seed:golden`) may write objects, so the bucket has to exist
 * before anything in the slot can reach for it.
 */
export function slotBucketCreateCommand(slot) {
  const bucket = slotBucketName(slot);
  return {
    kind: "ensure-present",
    label: "create slot bucket",
    items: [
      {
        probe: minioCommand(`mc ls local/${bucket} >/dev/null`),
        apply: minioCommand(`mc mb local/${bucket}`),
      },
    ],
  };
}

/**
 * A PREVIEW's bucket, made ABSENT with the rest of its state.
 *
 * Planned only for a preview, exactly like the database drop: `main`'s bucket is as
 * persistent as `ds_main`, and `slot reset main` re-seeds rows without touching
 * objects (`tools/staging/README.md`). `--force` because a bucket with objects in it
 * is the normal case, and a teardown that stopped there would leave the preview's
 * uploads on the box forever.
 */
export function slotBucketRemoveCommand(slot) {
  const bucket = slotBucketName(slot);
  return {
    kind: "ensure-absent",
    label: "remove slot bucket",
    items: [
      {
        probe: minioCommand(`mc ls local/${bucket} >/dev/null`),
        remove: minioCommand(`mc rb --force local/${bucket}`),
      },
    ],
  };
}

// --- the per-slot env file ---------------------------------------------------

/**
 * The slot's own, NON-SECRET env file.
 *
 * Deliberately no `DATABASE_URL`: it would carry `POSTGRES_PASSWORD` into a second
 * on-box file. The slot compose builds it from `${POSTGRES_PASSWORD}` (interpolated
 * from `stage.env`) and `${SLOT_DB}` from here, so the password lives in exactly one
 * place. Everything else a slot needs that is not slot-specific — the Centrifugo
 * pair, the captcha key, the sink endpoints — comes from `stage.env` directly.
 *
 * `DEPLOY_SHA` is the image tag, the same variable and the same full-SHA value
 * production's compose interpolates. There is no per-slot tag family any more, so
 * there is nothing else for the compose file to resolve an image from.
 *
 * `goldenSubjects` are every `DS_GOLDEN_SUB_*` id `reset-identities` wrote to
 * {@link GOLDEN_SUBJECTS_PATH}. They are merged here rather than left to a human,
 * because `seed:golden` resolves them inside the slot's own container and aborts
 * without them. Missing ⇒ a REFUSAL naming `ds-slot reset-identities`, never a blank
 * value: a blank would reach the seed as «provisioned but empty» and fail deep inside
 * a one-shot container instead of here, where the operator can act on it.
 *
 * The `S3_*` set is the same shape as `DATABASE_URL`'s: the ADDRESSING half is
 * slot-derived and non-secret and lives here, while the credential half stays in
 * `stage.env` — `S3_ACCESS_KEY` read straight from it, `S3_SECRET_KEY` interpolated
 * from `MINIO_ROOT_PASSWORD` by the slot compose. `S3_ENDPOINT` is the PUBLIC host,
 * not `http://minio:9000`: `urlFor` presigns a SigV4 GET whose signature is bound to
 * the host it was signed for (`apps/api/src/storage/storage.s3.ts`), so a browser
 * fetching the image has to reach the very host the api signed for.
 */
export function renderSlotEnv({ slot, sha, baseDomain, redisDb, goldenSubjects, committeeSubject }) {
  assertSlotName(slot);
  shortSha(sha);
  const hosts = slotHostnames(slot, baseDomain);
  const committeeAccount = stageStaffFor(slot).committee;
  const missing = GOLDEN_SUBJECT_ENV_VARS.filter((name) => !goldenSubjects?.[name]);
  if (missing.length) {
    throw new SlotError(
      `cannot render the env of slot ${slot}: ${missing.join(", ")} ` +
        `is not in ${GOLDEN_SUBJECTS_PATH} — run \`ds-slot reset-identities ${slot}\` first`,
    );
  }
  return [
    `# generated by tools/staging/slot.mjs for slot ${slot} — do not edit by hand`,
    "# Non-secret only: the box secret set stays in /etc/ds-platform/stage.env.",
    `SLOT=${slot}`,
    `SLOT_DB=${slotDatabaseName(slot)}`,
    `DEPLOY_SHA=${sha}`,
    `REDIS_URL=redis://redis:6379/${redisDb}`,
    // The api's own address: a branch from before the holding proxy (#5030) has no
    // other. The slot compose of a later one outranks it with `api-proxy`.
    "API_PROXY_TARGET=http://api:3000",
    `CENTRIFUGO_URL=https://${hosts.api}`,
    `IDP_ISSUER=https://${idpHostname(baseDomain)}`,
    `IDP_REDIRECT_URI=https://${hosts.api}/auth/callback`,
    // #2619 — admin «Публичная ссылка» (project / partner / expert) opens the
    // record on the slot's own Academy, never production. Read by the admin at
    // REQUEST time: the image is shared by every slot on one commit, so a
    // build-time value would carry one slot's host into another.
    `ACADEMY_PUBLIC_ORIGIN=https://${hosts.academy}`,
    // #3147 — the storefronts' footer crossing (017 EARS-12 / LD-4) stays on the
    // slot: the doctor storefront reads ACADEMY_PUBLIC_ORIGIN above, the Academy
    // reads this one — both at REQUEST time, for the same shared-image reason.
    `DOCTOR_PUBLIC_ORIGIN=https://${hosts.doctor}`,
    // The sign-in host's non-secret half (003 EARS-60/66/67): its own origin (the
    // form-post Origin check) and the storefront /login pages a stale or direct
    // visit returns to. The secret half is {@link slotSignInEnvPath}.
    `IDP_SIGN_IN_BASE_URI=https://${hosts.login}`,
    `SIGN_IN_ACADEMY_LOGIN_URL=https://${hosts.academy}/login`,
    `SIGN_IN_DOCTOR_LOGIN_URL=https://${hosts.doctor}/login`,
    // Sink partitioning is by sender local part, not by a Mailpit per slot
    // (spec §3 «Sink partitioning across slots»).
    `MAILER_SMTP_FROM=no-reply+${slot}@${baseDomain}`,
    // ... and the transport that carries it. The shared stage.env selects the intercept
    // transport (`EMAIL_DELIVERY_MODE=mailpit`), which `apps/api/src/mailer/
    // mailer.module.ts` builds from host + port + from and fails CLOSED when the
    // host is missing — the from-address alone left every verification-code email
    // dying as `mailer_relay_failure … "code":"configuration"`. `mailpit` is the
    // ONE shared service on the `stg-infra` network every slot api is attached to,
    // the same one `IDP_SMTP_HOST` points Zitadel at.
    "MAILER_SMTP_HOST=mailpit",
    "MAILER_SMTP_PORT=1025",
    // Object storage: addressing only. `S3_SECRET_KEY` is deliberately ABSENT — the
    // slot compose interpolates it from `MINIO_ROOT_PASSWORD` in stage.env, so the
    // box keeps exactly one copy of that secret.
    `S3_ENDPOINT=https://${s3Hostname(baseDomain)}`,
    `S3_BUCKET_UPLOADS=${slotBucketName(slot)}`,
    "S3_REGION=us-east-1",
    // MinIO serves buckets as a PATH, not as a `<bucket>.` sub-domain: the edge routes
    // exactly one `s3.` host and no wildcard beneath it.
    "S3_FORCE_PATH_STYLE=true",
    // Tool-managed and non-secret (`idp.mjs`): the golden fixture's subject ids, which
    // `seed:golden` needs. The golden PASSWORDS are secrets and stay in stage.env.
    ...GOLDEN_SUBJECT_ENV_VARS.map((name) => `${name}=${goldenSubjects[name]}`),
    // #5118: the committee member who signs in on THIS slot, for the seed's event grant.
    ...(committeeSubject
      ? [
          `${committeeAccount.subjectEnvVar}=${committeeSubject}`,
          `${committeeAccount.emailEnvVar}=${committeeAccount.username}`,
        ]
      : []),
    "",
  ].join("\n");
}

/**
 * The env file `down` writes before it calls compose.
 *
 * `composeBase` passes `--env-file <slot>.env`, and compose ABORTS when that file is
 * absent — so a `down` after a half-failed `up`, or after someone removed the file by
 * hand, could not tear anything down and left the containers, the network, the
 * volumes and the database behind. Re-rendering it first makes teardown total.
 *
 * ADDRESSING ONLY, deliberately: `down` matches containers by project label and never
 * resolves an image tag, so it needs no golden subjects and no REAL sha — a teardown
 * must stay possible on a box where `reset-identities` has never run, and without
 * knowing what was deployed. But compose interpolates the WHOLE file on every
 * command, `down` included, and the image lines are `ds-<app>:${DEPLOY_SHA:?}` (no
 * default: `up` must fail loudly without a SHA, never fall back to a local build). So
 * the down env fills `DEPLOY_SHA` with {@link SLOT_DOWN_IMAGE_TAG}, a fixed non-SHA
 * word that names no image and is never pulled, built or removed. `stage.env` must
 * never carry `DEPLOY_SHA`, or a missing up SHA would be masked.
 */
export function renderSlotDownEnv({ slot }) {
  assertSlotName(slot);
  return [
    `# generated by tools/staging/slot.mjs to tear slot ${slot} down — do not edit by hand`,
    "# Only what compose needs to ADDRESS the project: it matches containers by project",
    "# label, never by image tag. DEPLOY_SHA is a filler that satisfies the compose",
    "# interpolation of the image lines; it names no image.",
    `SLOT=${slot}`,
    `SLOT_DB=${slotDatabaseName(slot)}`,
    `DEPLOY_SHA=${SLOT_DOWN_IMAGE_TAG}`,
    "",
  ].join("\n");
}

// --- the shared IdP's redirect-URI set ---------------------------------------

/**
 * Every redirect URI the shared Zitadel app must hold, for the named slots.
 *
 * §3 «Identity» gives the stand ONE Zitadel instance, one project, one client, so a
 * slot's callback works only if it is registered on that shared app — and the
 * registration write is whole-set: a partial list silently drops the others. This
 * seam is that whole set, derived from the live slot names, so the converge can never
 * register one slot by blanking another.
 *
 * The redirect path is the one `renderSlotEnv` hands the api in `IDP_REDIRECT_URI`.
 * The post-logout set is the browser origins of each slot (the api BFF is a callback
 * target, never a logout landing).
 */
export function renderIdpRedirectUris(slotNames, baseDomain) {
  assertBaseDomain(baseDomain);
  const slots = [...new Set(slotNames ?? [])].sort();
  const redirectUris = [];
  const postLogoutUris = [];
  for (const slot of slots) {
    const hosts = slotHostnames(slot, baseDomain);
    redirectUris.push(`https://${hosts.api}/auth/callback`);
    postLogoutUris.push(
      `https://${hosts.academy}`,
      `https://${hosts.doctor}`,
      `https://${hosts.admin}`,
    );
  }
  return {
    redirectUris: [...new Set(redirectUris)],
    postLogoutUris: [...new Set(postLogoutUris)],
  };
}

/**
 * `pins ∪ rendered`, pins first — the whole set the converge writes.
 *
 * Exported and pure so the union has its own test: the write is whole-set, so sending
 * only what the live slots render would unregister the stage's OWN hosts that
 * `infra/dev-stand/idp/provision.sh` put there, and the stage would stop being able to
 * log in the moment a slot came up.
 */
export function resolveDesiredRedirectSet(step, env = process.env) {
  return {
    redirectUris: unionUris(parsePinnedUris(env.IDP_REDIRECT_URIS), step.desired.redirectUris),
    postLogoutUris: unionUris(
      parsePinnedUris(env.IDP_POST_LOGOUT_URIS),
      step.desired.postLogoutUris,
    ),
  };
}

/**
 * The desired set at CONVERGE time: the slots live now, with the step's own slot
 * forced in (`up`/`sync`) or out (`down`), plus the env pins.
 *
 * `liveSlotNames` is read immediately before the write, never the snapshot the command
 * took at start — a parallel session may have raised or removed a slot meanwhile, and
 * the whole-set write would otherwise drop it (#2694). Forcing the step's own slot keeps
 * a `down` from re-adding the slot it just removed if the read still lists it.
 */
/**
 * The slot names an idp step converges to: the live slots, with the step's own slot
 * added (`up`/`sync`) or dropped (`down`). Shared by the redirect set and the
 * per-slot storefront clients so both follow one membership rule.
 */
export function slotNamesAt(step, liveSlotNames) {
  const names = new Set(liveSlotNames ?? []);
  if (step.slot && step.membership === "include") names.add(step.slot);
  if (step.slot && step.membership === "exclude") names.delete(step.slot);
  return [...names];
}

export function desiredRedirectSetAt(step, liveSlotNames, env = process.env) {
  return resolveDesiredRedirectSet(
    { desired: renderIdpRedirectUris(slotNamesAt(step, liveSlotNames), step.baseDomain) },
    env,
  );
}

/**
 * `desired` is the plan-time rendering, read only by the plan tests; the converge
 * itself recomputes the set from the live slots via `desiredRedirectSetAt`.
 */
function idpRedirectStep(slotNames, baseDomain, { slot, membership }) {
  return {
    kind: "idp",
    op: "redirect-uris",
    label: "converge the shared IdP redirect set",
    slot,
    membership,
    baseDomain,
    desired: renderIdpRedirectUris(slotNames, baseDomain),
  };
}

/**
 * #3171: converge the storefront clients (the redirect step does it again after the
 * slot is live, and alone on `down`) to read THIS slot's client ids, then write the
 * slot's sign-in env. Before the api boots, so its sign-in host is never disabled.
 */
function signInHostStep(slot, baseDomain) {
  return {
    kind: "idp",
    op: "sign-in-host",
    label: "converge the slot's sign-in host clients and env",
    slot,
    membership: "include",
    baseDomain,
  };
}

// --- gc ----------------------------------------------------------------------

/**
 * `ds-*:<sha>` images no live slot is running.
 *
 * Live docker state is the authority: an image some live slot lists is in use, every
 * other `ds-<repo>:<sha>` image is garbage. Shared-infra images (caddy, postgres,
 * zitadel…) never match `SLOT_IMAGE_RE`, so a gc run structurally cannot take the
 * stand down.
 */
export function planUnreferencedImageGc({ images, liveSlots }) {
  const inUse = new Set(
    Object.values(liveSlots ?? {}).flatMap((entry) => entry?.images ?? []),
  );
  const remove = [...new Set((images ?? []).map(String))].filter(
    (ref) => SLOT_IMAGE_RE.test(ref) && !inUse.has(ref),
  );
  // Same shape as the teardown's image removal: an image a previous `gc` or `down`
  // already took is the desired end state, while one that is there and refuses to go
  // (still referenced by a stopped container) is an operator's problem, not a shrug.
  const commands = [
    ...(remove.length
      ? [
          {
            kind: "ensure-absent",
            label: "remove unreferenced slot images",
            items: remove.map((ref) => ({
              probe: ["sudo", "docker", "image", "inspect", ref],
              remove: ["sudo", "docker", "image", "rm", ref],
            })),
          },
        ]
      : []),
    // #3042: AFTER the tags go — a record is garbage once no kept tag shares its ID.
    { kind: "registry-records", label: "remove registry digest records no kept tag shares" },
  ];
  return { remove, commands };
}

/**
 * Live preview slots whose PR is no longer open — the ones `gc` takes down.
 *
 * `main` is never a candidate: it is the merged head, not a preview, and no PR number
 * could ever close it.
 */
export function slotsWithClosedPrs(liveSlots, openPrNumbers) {
  const open = new Set((openPrNumbers ?? []).map(Number));
  return Object.keys(liveSlots ?? {})
    .filter((name) => name !== "main" && !open.has(previewNumber(name)))
    .sort();
}

/**
 * The free-disk floor step — see `GC_FREE_SPACE_FLOOR`. Measured and acted on BY THE
 * BOX (`freeSpaceFloorScript`), so the verdict is the disk as it is at that moment,
 * re-measured after reclaiming. `refuse`: a converge fails rather than pull onto a
 * disk it would fill; `gc` reclaims what it can and reports.
 */
export function planFreeSpaceFloor({ refuse }) {
  return {
    kind: "disk-floor",
    label: `hold the ${GC_FREE_SPACE_FLOOR} free-disk floor`,
    refuse: Boolean(refuse),
  };
}

// --- reset-identities --------------------------------------------------------

/** The one audit line `reset-identities` appends. Pure, so its shape is testable. */
export function resetIdentitiesLogLine({ slot, actor, now = new Date() }) {
  return `${now.toISOString()} reset-identities ${slot} by ${actor || "unknown"}\n`;
}

/**
 * `reset-identities <slot>` — the golden fixture put back the way the scenarios expect.
 *
 * The IdP half (create/delete/password/verify at the shared Zitadel) happens in the
 * `idp` effect BEFORE this plan is built, because its output — every golden subject id —
 * is this plan's input. What is left is the box-local half, and its order is the point:
 *
 * 1. write the tool-owned `DS_GOLDEN_SUB_*` file (0644, non-secret: opaque ids, never
 *    passwords) so the next `slot up` renders a slot env that `seed:golden` can resolve;
 * 2. FLUSH the slot's Redis logical database — a rebuilt account keeps its username but
 *    gets a NEW subject, so every session, OTP challenge and rate-limit key keyed on the
 *    old one is stale. Leaving them behind is how a «the fixture is reset» run still
 *    fails on a half-live session;
 * 3. append one audit line.
 *
 * A preview that is not live is refused rather than defaulted: it owns no Redis
 * database, so «flush its database» has no honest answer.
 */
export function planResetIdentities({ slot, liveSlots, subjects, actor, now = new Date() }) {
  assertSlotName(slot);
  if (slot !== "main" && !liveSlots?.[slot]) {
    throw new SlotError(
      `refusing to reset the identities of \`${slot}\`: it is not running, so it ` +
        "owns no Redis logical database to flush. Bring it up first with " +
        `\`ds-slot up ${slot} --ref <sha>\`.`,
    );
  }
  const redisDb = allocateRedisDatabase(slot, liveSlots);
  const steps = [
    {
      kind: "write",
      label: "write the tool-owned golden subjects",
      path: GOLDEN_SUBJECTS_PATH,
      contents: renderGoldenSubjectsEnv(subjects),
      mode: 0o644,
    },
    {
      kind: "sh",
      label: "flush the slot's redis logical database",
      command: [
        "sudo",
        "docker",
        "exec",
        REDIS_CONTAINER,
        "redis-cli",
        "-n",
        String(redisDb),
        "FLUSHDB",
      ],
    },
    {
      kind: "append",
      label: "audit the identity reset",
      path: SLOT_LOG_PATH,
      contents: resetIdentitiesLogLine({ slot, actor, now }),
      mode: 0o640,
    },
  ];
  return { slot, redisDb, subjects, steps };
}

// --- the ordered plans -------------------------------------------------------

/**
 * `up` / `sync` — the converge, in the only order that is safe.
 *
 * The tree ships FIRST: everything after it — the compose file, the migrate
 * profile, the env file it reads — comes out of that tree, so a ship that failed must stop the
 * converge before anything on the box changes.
 *
 * The IdP converge comes AFTER `up -d` and the Caddy attach: a callback registered
 * for a host that answers 502 is worse than one registered a few seconds later. The
 * health check and the prune close the run, exactly as `tools/deploy/prod.mjs` orders
 * them, and the identity reset tail leaves the golden fixture in the state the
 * scenarios expect.
 */
export function planSlotUp({
  slot,
  sha,
  images,
  liveSlots,
  baseDomain,
  action = "up",
  databaseExists,
  subjects,
  committeeSubject,
  actor,
  shaInMain = false,
  now = new Date(),
}) {
  assertSlotName(slot);
  shortSha(sha);
  assertImageRefs(images);
  assertBaseDomain(baseDomain);
  if (action !== "up" && action !== "sync") {
    throw new SlotError(`unknown converge action: ${JSON.stringify(action)}`);
  }
  const live = liveSlots ?? {};
  assertPreviewCapacity(slot, live);
  const redisDb = allocateRedisDatabase(slot, live);
  const hostMap = slotHostnames(slot, baseDomain);
  const hosts = Object.values(hostMap);

  const steps = [
    // #3248: before anything lands on the disk — a pull onto a full disk takes the
    // shared stg-infra postgres (and with it every slot's sign-in) down.
    planFreeSpaceFloor({ refuse: true }),
    {
      kind: "ship",
      label: "ship the tree",
      sha,
      liveDir: slotTreeDir(slot),
      // Nothing survives a ship: the slot tree holds no state. The database, the env
      // file and the audit log all live outside it.
      preserved: [],
      tmpPrefix: `ds-slot-${slot}`,
      // #3125: the box-global entrypoints follow the last writer, so only a verified
      // `main` tree may write them. A PR slot or a hotfix-ref `main` uses the box's own.
      installEntrypoints: slot === "main" && shaInMain === true,
    },
    // #2920: the shared stg-infra edge config follows the `main` converge, from the tree
    // just shipped; a PR slot never writes what every slot is served through, and, as for
    // the entrypoints, only a verified `main` tree may write it.
    ...(slot === "main" && shaInMain === true
      ? [
          {
            kind: "edge-config",
            label: "install the stg-infra edge config",
            sha,
            sourceDir: `${slotTreeDir(slot)}/${STG_INFRA_COMPOSE_PATH}`,
          },
        ]
      : []),
    {
      kind: "write",
      label: "write slot env",
      path: slotEnvPath(slot),
      contents: renderSlotEnv({
        slot,
        sha,
        baseDomain,
        redisDb,
        goldenSubjects: subjects,
        committeeSubject,
      }),
      mode: 0o640,
    },
    durablePulls(slot, sha, images, pullCommandPlan(sha, images)),
    registryLogoutCommand(),
    { kind: "verify-images", label: "verify recorded digests and boot", sha, slot, images },
  ];

  const dbAction = databaseAction({ slot, action, exists: databaseExists });
  if (dbAction !== "reuse") {
    steps.push({
      kind: "sql",
      label: "clone database",
      statements: cloneDatabaseStatements(slot, {
        bootstrap: dbAction === "bootstrap",
      }),
    });
  }

  steps.push(
    // BEFORE the migrate/seed pair and before `up -d`: the branch seed may write
    // objects and the api resolves its bucket at boot. Kept across a `sync`, so a
    // push to an open PR never drops what the slot has already uploaded.
    slotBucketCreateCommand(slot),
    // Before `up -d`: the api reads the sign-in env at boot (module ON in every slot).
    signInHostStep(slot, baseDomain),
    durable(slot, sha, "migrate", migrateCommandPlan(slot)),
    durable(slot, sha, "seed", seedCommandPlan(slot)),
    durable(slot, sha, "up-api", apiUpCommandPlan(slot)),
    durable(slot, sha, "up", upCommandPlan(slot)),
    caddyAttachCommand(slot),
    idpRedirectStep([...Object.keys(live), slot], baseDomain, { slot, membership: "include" }),
    { kind: "verify-running", label: "verify the running images", sha, slot },
    {
      kind: "health",
      label: "health",
      slot,
      sha,
      url: `https://${hostMap.api}/v1/health`,
    },
    durable(slot, sha, "prune", {
      kind: "prune",
      label: "prune images and build cache",
      retention: IMAGE_RETENTION,
      reservedSpace: BUILD_CACHE_RESERVED_SPACE,
    }),
    // The slot IS live by the time this tail runs, so `planResetIdentities` is given
    // the live set it will have — not the one docker reported before the converge.
    ...planResetIdentities({
      slot,
      liveSlots: { ...live, [slot]: live[slot] ?? { images: [] } },
      subjects,
      actor,
      now,
    }).steps,
    // #2982: only a closed release frees the env lease for another SHA.
    {
      kind: "sh",
      label: "close the release",
      command: releaseFinishArgv(slotReleaseEnv(slot), sha, "succeeded"),
    },
  );

  return { slot, sha, redisDb, hosts, steps };
}

/**
 * `down` — detach the edge first, tear the slot down after, converge the IdP last.
 *
 * The image removal is the subtle half. Image tags are global per COMMIT now, so two
 * slots converged on one SHA share every tag: removing «this slot's images» on the
 * old, registry-derived reasoning would take the other slot down with an
 * ImageNotFound on its next restart. So the candidates are this slot's images MINUS
 * every image any other live slot lists, and when nothing is left the step is absent
 * from the plan entirely rather than present and empty.
 */
export function planSlotDown({ slot, liveSlots, baseDomain, now = new Date() }) {
  assertSlotName(slot);
  assertBaseDomain(baseDomain);
  void now;
  const live = liveSlots ?? {};

  const steps = [
    // #2982: the slot's recorded step verdicts describe containers about to go — a
    // later `up` at the same SHA must run every step again, not return «succeeded».
    // First, because `forget` refuses while a step unit still runs: a refused
    // teardown then leaves the slot and the shared IdP redirect set intact.
    forgetReleaseStep(slot),
    {
      kind: "write",
      label: "ensure slot env",
      path: slotEnvPath(slot),
      contents: renderSlotDownEnv({ slot }),
      mode: 0o640,
    },
    {
      // Compose loads every env_file on `down` too. `touch` never truncates: the
      // `main` slot keeps its record key across its own down.
      kind: "sh",
      label: "ensure sign-in env",
      command: ["sudo", "touch", slotSignInEnvPath(slot), slotInternalEnvPath(slot)],
    },
    caddyDetachCommand(slot),
    downCommandPlan(slot),
    slotNetworkRemoveCommand(slot),
  ];

  if (slot !== "main") {
    steps.push({
      kind: "sql",
      label: "drop database",
      statements: dropDatabaseStatements(slot),
    });
    // The object half of the same sentence: a preview's uploads are as disposable as
    // its database. `main` keeps its bucket exactly as it keeps `ds_main`.
    steps.push(slotBucketRemoveCommand(slot));
    const stillReferenced = new Set(
      Object.entries(live)
        .filter(([name]) => name !== slot)
        .flatMap(([, entry]) => entry?.images ?? []),
    );
    const orphaned = [
      ...new Set((live[slot]?.images ?? []).filter((ref) => SLOT_IMAGE_RE.test(ref))),
    ].filter((ref) => !stillReferenced.has(ref));
    if (orphaned.length) {
      steps.push({
        kind: "ensure-absent",
        label: "remove slot images",
        items: orphaned.map((ref) => ({
          probe: ["sudo", "docker", "image", "inspect", ref],
          remove: ["sudo", "docker", "image", "rm", ref],
        })),
      });
    }
    steps.push(
      {
        // `rm -rf` and `rm -f` are already idempotent; nothing to probe.
        kind: "sh",
        label: "remove the slot tree",
        command: ["sudo", "rm", "-rf", slotTreeDir(slot)],
      },
      {
        kind: "sh",
        label: "remove slot env",
        command: ["sudo", "rm", "-f", slotEnvPath(slot)],
      },
      {
        kind: "sh",
        label: "remove sign-in env",
        command: ["sudo", "rm", "-f", slotSignInEnvPath(slot), slotInternalEnvPath(slot)],
      },
      {
        kind: "sh",
        label: "remove telegram env",
        command: ["sudo", "rm", "-f", slotTelegramEnvPath(slot)],
      },
    );
  }

  // Last, over the slots that REMAIN: the torn-down slot's callback is gone from the
  // shared app rather than left pointing at nothing.
  steps.push(
    idpRedirectStep(
      Object.keys(live).filter((name) => name !== slot),
      baseDomain,
      { slot, membership: "exclude" },
    ),
  );

  return { slot, steps };
}

// --- reset -------------------------------------------------------------------

/** The one audit line a `reset main` appends. Pure, so its shape is testable. */
export function resetLogLine({ actor, sha, now = new Date() }) {
  return `${now.toISOString()} reset main by ${actor || "unknown"} sha=${sha}\n`;
}

/**
 * `reset main` — throw `ds_main` away and re-clone it from `ds_golden`.
 *
 * Only `main` is resettable, and that is not an arbitrary restriction: a preview's
 * database is re-cloned from the template on every single converge (§4), so `sync
 * pr-<N>` already IS its reset. `main` is the one slot whose database is persistent
 * and forward-migrated, so it is the one slot that can drift far enough from the
 * template to need a deliberate, audited wipe.
 *
 * The SHA is an ARGUMENT (`--ref`), not a lookup: there is no registry holding «what
 * main was converged on» any more, and inferring it from a running container's tag
 * would re-converge on whatever happened to be up rather than on what the operator
 * meant.
 *
 * Order: audit line FIRST, then the containers down, then the drop/clone, then the
 * ordinary converge. The audit line is written before anything is destroyed on
 * purpose — a line that only lands when the wipe succeeds cannot answer «who ran the
 * thing that broke the box halfway through».
 */
export function planSlotReset({
  sha,
  images,
  liveSlots,
  baseDomain,
  actor,
  subjects,
  committeeSubject,
  shaInMain = false,
  now = new Date(),
}) {
  assertBaseDomain(baseDomain);
  if (!sha) {
    throw new SlotError(
      "refusing to reset `main`: there is no SHA to re-converge on. Name it with " +
        "`ds-slot reset main --yes --ref <sha>`.",
    );
  }
  shortSha(sha);
  // `databaseExists: true` — the drop/clone below re-creates it in the same plan, so
  // the converge that follows must NOT emit a second clone.
  const up = planSlotUp({
    slot: "main",
    sha,
    images,
    liveSlots,
    baseDomain,
    action: "up",
    databaseExists: true,
    subjects,
    committeeSubject,
    actor,
    shaInMain,
    now,
  });
  const steps = [
    {
      kind: "append",
      label: "audit the reset",
      path: SLOT_LOG_PATH,
      contents: resetLogLine({ actor, sha, now }),
      mode: 0o640,
    },
    // The containers come DOWN before the drop: one `psql` runs per statement, so a
    // running api's pool re-opens a session on `ds_main` between the terminate and the
    // DROP and Postgres answers 55006 — a reset that aborts AFTER the audit line was
    // already written. `up.steps` below brings the slot back on the named SHA.
    downCommandPlan("main"),
    {
      kind: "sql",
      label: "re-clone the main database from the template",
      statements: [
        ...dropDatabaseStatements("main", { allowMain: true }),
        ...cloneDatabaseStatements("main", { bootstrap: true }),
      ],
    },
    // #2982: the recorded `migrate`/`seed` verdicts were for the dropped database.
    forgetReleaseStep("main"),
    ...up.steps,
  ];
  return { slot: "main", sha, redisDb: up.redisDb, hosts: up.hosts, steps };
}

// --- the executor ------------------------------------------------------------

/** The remote-only step kinds, each naming the effect that must supply it. */
const REMOTE_ONLY_KINDS = Object.freeze({
  ship: "ship",
  "verify-images": "verifyImages",
  "verify-running": "verifyRunning",
  health: "health",
  prune: "prune",
  "disk-floor": "diskFloor",
  "registry-records": "registryRecords",
  "edge-config": "edgeConfig",
});

/**
 * Runs a plan through injected effects.
 *
 * Every effect is supplied by `main()` and replaced wholesale in the tests, which is
 * what keeps every plan above unit-testable without ssh, Postgres or Docker.
 *
 * EVERY failure aborts the run — there is no tolerated failure and no step that is
 * allowed to fail. A step whose expected no-op looks like an error to docker is
 * expressed as a membership fact instead:
 *
 * - `ensure-absent` — «this must not exist afterwards». Each item is PROBED first and
 *   the removal runs only when the probe finds the resource.
 * - `ensure-present` — «this must exist afterwards», the exact twin: the apply runs
 *   only when the probe does NOT find it.
 *
 * The five REMOTE-ONLY kinds (`ship`, `verify-images`, `verify-running`, `health`,
 * `prune`) have no offline fallback at all — each one is a multi-command remote
 * routine, not a single argv — so a missing effect refuses BY NAME rather than
 * skipping the step. A converge that silently skipped its verification would report
 * success for a slot running the previous commit's images.
 */
export async function runSlotPlan(
  plan,
  {
    sql,
    sh,
    write,
    append,
    probe,
    idp,
    ship,
    verifyImages,
    verifyRunning,
    health,
    prune,
    diskFloor,
    registryRecords,
    edgeConfig,
    log = () => {},
  },
) {
  const remoteEffects = {
    ship,
    verifyImages,
    verifyRunning,
    health,
    prune,
    diskFloor,
    registryRecords,
    edgeConfig,
  };

  const present = async (item, step) => {
    if (probe) {
      const result = await probe(item.probe, step);
      if (!result?.ok) return false;
      return item.match ? Boolean(item.match(result.stdout ?? "")) : true;
    }
    if (item.match) {
      throw new SlotError(
        `step "${step.label}" reads its probe's OUTPUT and so needs a \`probe\` effect; ` +
          "only the exit status is available through `sh`",
      );
    }
    try {
      await sh(item.probe, step);
      return true;
    } catch {
      return false;
    }
  };

  for (const step of plan.steps) {
    log(`[${step.label}]`);
    if (step.kind === "sql") {
      for (const statement of step.statements) await sql(statement, step);
    } else if (step.kind === "sh") await sh(step.command, step);
    else if (step.kind === "ensure-absent") {
      for (const item of step.items) {
        if (!(await present(item, step))) {
          log("  ↳ already absent");
          continue;
        }
        await sh(item.remove, step);
      }
    } else if (step.kind === "ensure-present") {
      for (const item of step.items) {
        if (await present(item, step)) {
          log("  ↳ already present");
          continue;
        }
        // #2982: an item may carry its own durable unit (one per pulled image).
        await sh(item.apply, item.durable ? { ...step, durable: item.durable } : step);
      }
    } else if (step.kind === "write") await write(step.path, step.contents, step.mode);
    else if (step.kind === "append") {
      if (!append) {
        throw new SlotError(
          `step "${step.label}" appends to ${step.path} and so needs an \`append\` ` +
            "effect; `write` would truncate the audit trail it is adding to",
        );
      }
      await append(step.path, step.contents, step.mode);
    } else if (step.kind === "idp") {
      if (!idp) {
        throw new SlotError(
          `step "${step.label}" talks to the shared Zitadel and so needs an \`idp\` ` +
            "effect; there is no offline fallback, because an unregistered redirect URI " +
            "fails every login with `invalid redirect_uri`.",
        );
      }
      step.result = await idp(step);
    } else if (REMOTE_ONLY_KINDS[step.kind]) {
      const name = REMOTE_ONLY_KINDS[step.kind];
      const effect = remoteEffects[name];
      if (!effect) {
        throw new SlotError(
          `step "${step.label}" runs on the box and so needs a \`${name}\` effect; ` +
            "there is no offline fallback for it",
        );
      }
      step.result = await effect(step);
    } else throw new SlotError(`unknown step kind: ${step.kind}`);
  }
  return plan;
}

/**
 * The converge/teardown half of the CLI, lifted out of `main()` so the branches
 * themselves are testable with injected effects.
 *
 * Returns the line `main()` prints; failure is a throw, exactly as inside a plan.
 */
/**
 * #2982: a converge that fails closes its release as failed — best-effort, before the
 * error propagates — so the env lease never outlives the run holding it. A step still
 * running on the box refuses the close; a re-run of the same SHA then reattaches.
 */
async function runConverge(plan, effects) {
  try {
    return await runSlotPlan(plan, effects);
  } catch (error) {
    try {
      await effects.sh(releaseFinishArgv(slotReleaseEnv(plan.slot), plan.sha, "failed"), {
        label: "close the release as failed",
      });
    } catch (closeError) {
      console.error(`  ⚠ the release stays open: ${closeError.message}`);
    }
    throw error;
  }
}

/**
 * #3125: whether this converge may install the box-global entrypoints — `true` only
 * for slot `main` on a SHA contained in `origin/main`. A PR slot never asks. The
 * `--local` run (the stage release driver) is already proven: the driver extracted
 * the tree only after its GitHub `compare main...<sha>` answered behind|identical, so
 * it is not re-checked over the network. The operator asks `verdict` (a thunk or a
 * boolean; absent = no proof = no install).
 */
async function mainContainsShaVerdict(options, verdict) {
  if (options.slot !== "main") return false;
  if (options.local === true) return true;
  const answer = typeof verdict === "function" ? await verdict(options.sha) : verdict;
  return answer === true;
}

/**
 * #3125: a run that installs no entrypoints relies on the box's own, so it first
 * proves they are there — a fresh box, or one whose `main` never converged, fails
 * here with the fix named instead of at the first `ds-release` call.
 */
export function boxEntrypointsCheckScript(paths = BOX_ENTRYPOINTS.map(({ dest }) => dest)) {
  return [
    "missing=''",
    ...paths.map((path) => `test -x ${quoteCommand([path])} || missing="$missing ${path}"`),
    'if [ -n "$missing" ]; then',
    // Single-quoted message: its backticks must reach stderr, not a command substitution.
    `  echo "box entrypoints absent:$missing"' — converge \`main\` first (\`ds-slot up main --ref <sha>\`); only it installs them' >&2`,
    "  exit 1",
    "fi",
  ].join("\n");
}

/** `git` in the operator checkout this tool runs from; `{ status, stderr }`. */
function runGit(args) {
  const result = spawnSync("git", args, { cwd: SELF_TREE, encoding: "utf8" });
  if (result.error) return { status: -1, stderr: result.error.message };
  return { status: result.status, stderr: result.stderr ?? "" };
}

/**
 * #3125: is `sha` contained in `origin/main`? Fetches `main` first, so the answer is
 * about the remote branch, not a stale local ref. A SHA the freshly fetched checkout
 * does not hold cannot be in main (a PR or hotfix head); anything git cannot answer
 * is a refusal, never a guess.
 */
export function shaInOriginMain(sha, { git = runGit } = {}) {
  shortSha(sha);
  const fetched = git(["fetch", "--quiet", "origin", "main"]);
  if (fetched.status !== 0) {
    throw new SlotError(
      `cannot verify ${shortSha(sha)} against origin/main: \`git fetch origin main\` failed: ${fetched.stderr.trim()}`,
    );
  }
  if (git(["cat-file", "-e", `${sha}^{commit}`]).status !== 0) return false;
  const ancestor = git(["merge-base", "--is-ancestor", sha, "origin/main"]);
  if (ancestor.status === 0) return true;
  if (ancestor.status === 1) return false;
  throw new SlotError(
    `cannot verify ${shortSha(sha)} against origin/main: \`git merge-base --is-ancestor\` ` +
      `exited ${ancestor.status}: ${ancestor.stderr.trim()}`,
  );
}

/** #5178: the admin the part `courses` of the stage suite signs in as. */
async function convergeAgentCourses({ slot, goldenSubjects, effects }) {
  const courses = await effects.idp({
    op: "agent-courses",
    slot,
    label: "converge the agent admin of the course journeys and its TOTP",
    goldenSubjects,
  });
  if (!courses?.subject) throw new SlotError("the agent admin of the course journeys did not resolve to a subject");
  return courses;
}

export async function runSlotCommand({
  options,
  images,
  liveSlots,
  baseDomain,
  effects,
  databaseExists: mainDatabaseExists,
  shaInMain: mainContainsSha,
  // #4914: an operator suite holds slot `main` right now.
  mainHeld = false,
}) {
  if (options.command === "down") {
    // A teardown needs NO golden identities: it must stay possible on a box where the
    // fixture never converged, and on one where the shared Zitadel is unreachable.
    const plan = planSlotDown({ slot: options.slot, liveSlots, baseDomain });
    await runSlotPlan(plan, effects);
    return `slot ${options.slot} is down`;
  }

  if (!effects?.idp) {
    throw new SlotError(
      `\`${options.command}\` converges the golden fixture at the shared Zitadel and so ` +
        "needs an `idp` effect",
    );
  }
  if (options.command === "agent-courses") {
    // #5178: this one account and nothing else — no golden account, no session, no slot —
    // so it may run while a suite works on the slot, but not while a converge of `main` or,
    // for a PR slot, of any PR slot runs: when both enrol the first factor, the file keeps
    // the secret of one and the IdP the factor of the other, and later converges say `kept`.
    const goldenSubjects = await effects.idp({
      op: "golden-subjects",
      label: "read the golden subjects",
    });
    const { totp } = await convergeAgentCourses({ slot: options.slot, goldenSubjects, effects });
    await effects.append(
      SLOT_LOG_PATH,
      `${new Date().toISOString()} agent-courses ${options.slot} by ${options.actor ?? "unknown"}\n`,
      0o640,
    );
    const { username, secretsPath } = stageStaffFor(options.slot).courses;
    return `${username}: TOTP ${totp}; its values are in ${secretsPath}`;
  }
  // The converge runs FIRST and its subjects are every plan's input: writing a slot env
  // (or the subjects file) before the IdP agrees with it would leave the box claiming
  // subject ids that the identity provider does not hold.
  if (!effects.alignSubjects) {
    throw new SlotError(
      `\`${options.command}\` may move the golden subjects and so needs an \`alignSubjects\` effect`,
    );
  }
  const subjects = await effects.idp({
    op: "golden-identities",
    label: "converge the golden identities",
    // #4914: one slot replaces accounts, so two converges never delete the same one.
    replaceLongHistories: options.slot === "main" && !mainHeld,
  });
  // Straight after the IdP: until it is done, every slot holds the replaced subject.
  await effects.alignSubjects(subjects);
  // #2531: the stage-only agent admin and its TOTP factor, on every identity converge,
  // so a fresh box and a drifted one both end with an admin an agent can sign in as.
  // #5118: of this slot's own accounts only (`stageStaffFor`); the others stay as they are.
  const admin = await effects.idp({
    op: "agent-admin",
    slot: options.slot,
    label: "converge the agent admin and its TOTP",
    goldenSubjects: subjects,
  });
  if (!admin?.subject) throw new SlotError("the stage agent admin did not resolve to a subject");
  const committee = await effects.idp({
    op: "agent-committee",
    slot: options.slot,
    label: "converge the agent committee member and its TOTP",
    goldenSubjects: subjects,
    adminSubject: admin.subject,
  });
  if (!committee?.subject) throw new SlotError("the stage agent committee member did not resolve to a subject");
  await convergeAgentCourses({ slot: options.slot, goldenSubjects: subjects, effects });

  // #4914: this run seeded its database and wrote the subjects file from what the IdP
  // held at its start; `main` may have replaced an account since.
  const settleSubjects = () => effects.alignSubjects(subjects);

  if (options.command === "reset-identities") {
    const plan = planResetIdentities({
      slot: options.slot,
      liveSlots,
      subjects,
      actor: options.actor,
    });
    await runSlotPlan(plan, effects);
    await settleSubjects();
    return (
      `golden identities converged: ${GOLDEN_SUBJECTS_PATH} rewritten and redis db ` +
      `${plan.redisDb} (slot ${plan.slot}) flushed`
    );
  }

  if (options.command === "reset") {
    const plan = planSlotReset({
      sha: options.sha,
      images,
      liveSlots,
      baseDomain,
      actor: options.actor,
      subjects,
      committeeSubject: committee.subject,
      shaInMain: await mainContainsShaVerdict(options, mainContainsSha),
    });
    await runConverge(plan, effects);
    await settleSubjects();
    return (
      `slot main was reset from ${GOLDEN_DB_BASE} and re-converged on ` +
      `${shortSha(plan.sha)}: ${plan.hosts.join(", ")}`
    );
  }

  // Lazily: `databaseExists` may be a thunk, and it is asked ONLY here — inside the
  // `up`/`sync` branch, and only for `main`. A preview never asks, so a teardown or a
  // preview converge never depends on a healthy Postgres to answer it.
  const databaseExists =
    options.slot === "main" && typeof mainDatabaseExists === "function"
      ? await mainDatabaseExists()
      : mainDatabaseExists;
  const plan = planSlotUp({
    slot: options.slot,
    sha: options.sha,
    images,
    liveSlots,
    baseDomain,
    action: options.command,
    databaseExists,
    subjects,
    committeeSubject: committee.subject,
    actor: options.actor,
    shaInMain: await mainContainsShaVerdict(options, mainContainsSha),
  });
  await runConverge(plan, effects);
  await settleSubjects();
  return (
    `slot ${plan.slot} converged on ${shortSha(plan.sha)} ` +
    `(redis db ${plan.redisDb}): ${plan.hosts.join(", ")}`
  );
}

// --- CLI ---------------------------------------------------------------------

const COMMANDS_WITH_SLOT_AND_REF = new Set(["up", "sync"]);
const COMMANDS_WITH_SLOT = new Set(["down", "reset-identities", "agent-courses"]);
const COMMANDS_WITHOUT_ARGS = new Set(["status", "gc"]);

// #2982: a step ds-release recorded as failed is re-run only on this explicit flag;
// a succeeded one never is.
const RETRY_FAILED_FLAG = "--retry-failed";
const LOCAL_FLAG = "--local";
const IMAGES_FILE_FLAG = "--images-file";

/**
 * #2985: `--local --images-file <path|->` — the converge runs ON the box (the stage
 * release driver), with the recorded digests from that file (`-`: stdin) instead of the
 * operator's `gh`. Only `up main`: PR slots stay operator-driven (release-pipeline spec §3 item 8).
 * Returns the remaining flags and the local options.
 */
function takeLocal(command, slot, flags) {
  const rest = [];
  let local = false;
  let imagesFile;
  for (let index = 0; index < flags.length; index += 1) {
    if (flags[index] === LOCAL_FLAG) {
      local = true;
    } else if (flags[index] === IMAGES_FILE_FLAG) {
      imagesFile = flags[index + 1];
      index += 1;
      if (!imagesFile) throw new SlotError("`--images-file` requires a path");
    } else {
      rest.push(flags[index]);
    }
  }
  if (!local && imagesFile === undefined) return { flags: rest, local: {} };
  if (!local || imagesFile === undefined) {
    throw new SlotError("`--local` and `--images-file <path|->` go together");
  }
  if (command !== "up" || slot !== "main") {
    throw new SlotError("`--local` converges only `up main` (PR slots stay operator-driven)");
  }
  return { flags: rest, local: { local: true, imagesFile } };
}

function retryFailedOption(flags) {
  return flags.includes(RETRY_FAILED_FLAG) ? { retryFailed: true } : {};
}

/** `--ref <sha>` out of a flag list, or `undefined`. Unknown flags are refused. */
function takeRef(flags, { allowed }) {
  let sha;
  for (let index = 0; index < flags.length; index += 1) {
    const flag = flags[index];
    if (flag === "--ref") {
      sha = flags[index + 1];
      index += 1;
      if (!sha) throw new SlotError("`--ref` requires a full commit SHA");
      shortSha(sha);
      continue;
    }
    if (!allowed.includes(flag)) throw new SlotError(`unknown option: ${flag}`);
  }
  return sha;
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!command) {
    throw new SlotError(
      "usage: ds-slot up|sync <slot> --ref <sha> [--retry-failed] | " +
        "up main --ref <sha> --local --images-file <path|-> | down <slot> | " +
        "reset main --yes --ref <sha> [--retry-failed] | reset-identities <slot> | agent-courses <slot> | status | gc | " +
        "agent-admin-code <slot> [--json]",
    );
  }
  if (command === "agent-admin-code") {
    // #2531: the stage agent admin's current TOTP code. `--json` adds the username and
    // password for a Playwright drive; the plain form prints the code only.
    const [slot, ...extra] = rest.filter((arg) => arg !== "--json");
    if (!slot) {
      // #5118: no default. The old form printed the codes of `main`, and a code taken
      // from there can fail the suite that decides a release.
      throw new SlotError(
        "`agent-admin-code` requires <slot>: `pr-<N>` for a PR slot, `main` for slot main — " +
          "they have different agent admins (tools/staging/README.md)",
      );
    }
    if (extra.length) throw new SlotError(`\`agent-admin-code\` takes <slot> and \`--json\`, not ${extra[0]}`);
    assertSlotName(slot);
    return { command, slot, sha: undefined, json: rest.includes("--json") };
  }
  if (command === "reset") {
    // `reset` is the one destructive operator command, so both of its guards are
    // parse-time and neither is defaultable: the slot must be spelled `main` (a
    // preview is re-cloned by its every converge — `sync` already is its reset), and
    // `--yes` must be typed. A confirmation prompt would be worse than useless here:
    // the command is meant to be run over ssh in a non-interactive shell.
    const [slot, ...flags] = rest;
    if (!slot) throw new SlotError("`reset` requires <slot> (only `main` is resettable)");
    assertSlotName(slot);
    if (slot !== "main") {
      throw new SlotError(
        `refusing to reset \`${slot}\`: only \`main\` is resettable. A preview's database ` +
          "is re-cloned from `ds_golden` on every converge, so `ds-slot sync " +
          `${slot} --ref <sha>\` already is its reset.`,
      );
    }
    const sha = takeRef(flags, { allowed: ["--yes", "--ref", RETRY_FAILED_FLAG] });
    if (!flags.includes("--yes")) {
      throw new SlotError(
        "refusing to reset `main` without `--yes`: this DROPS `ds_main` and re-clones it " +
          "from `ds_golden`, discarding everything staging has accumulated there.",
      );
    }
    return { command, slot, sha, yes: true, ...retryFailedOption(flags) };
  }
  if (COMMANDS_WITH_SLOT_AND_REF.has(command)) {
    const [slot, ...flags] = rest;
    if (!slot) throw new SlotError(`\`${command}\` requires <slot> and \`--ref <sha>\``);
    assertSlotName(slot);
    // A BARE positional SHA is an error, not a second spelling: the commit a slot is
    // converged on is the one thing the preview workflow passes by hand, and two
    // spellings is how a workflow edit ends up shipping the wrong ref silently.
    const { flags: refFlags, local } = takeLocal(command, slot, flags);
    const sha = takeRef(refFlags, { allowed: [RETRY_FAILED_FLAG] });
    if (!sha) {
      throw new SlotError(
        `\`${command}\` requires \`--ref <sha>\` — a full 40-character commit id`,
      );
    }
    return { command, slot, sha, ...retryFailedOption(refFlags), ...local };
  }
  if (COMMANDS_WITH_SLOT.has(command)) {
    const [slot, ...flags] = rest;
    if (!slot) throw new SlotError(`\`${command}\` requires <slot>`);
    assertSlotName(slot);
    if (flags.length) throw new SlotError(`unknown option: ${flags[0]}`);
    return { command, slot, sha: undefined };
  }
  if (COMMANDS_WITHOUT_ARGS.has(command)) {
    if (rest.length) throw new SlotError(`\`${command}\` takes no arguments`);
    return { command, slot: undefined, sha: undefined };
  }
  throw new SlotError(`unknown command: ${command}`);
}

/**
 * The shared Zitadel's origin.
 *
 * `stage.env` deliberately carries NO `IDP_BASE_URL`: `stg-infra` passes the base URL to
 * `provision.sh` explicitly, and a hand-placed key here could drift from the issuer Caddy
 * actually serves. What the box DOES carry is the `IDP_EXTERNAL_DOMAIN` /
 * `IDP_EXTERNAL_PORT` / `IDP_EXTERNAL_SECURE` trio, which IS the authoritative origin of
 * the shared IdP — `IDP_EXTERNAL_DOMAIN` must equal the Caddy `id` vhost or OIDC discovery
 * advertises a wrong issuer. So derive the origin from that trio, and keep `IDP_BASE_URL`
 * as an explicit override for ad-hoc runs.
 */
export function resolveIdpBaseUrl(env = process.env) {
  const override = (env.IDP_BASE_URL ?? "").trim();
  if (override) return override.replace(/\/+$/, "");

  const domain = (env.IDP_EXTERNAL_DOMAIN ?? "").trim();
  if (domain) {
    const flag = (env.IDP_EXTERNAL_SECURE ?? "").trim().toLowerCase();
    const secure = flag === "true" || flag === "1";
    const scheme = secure ? "https" : "http";
    const defaultPort = secure ? "443" : "80";
    const port = (env.IDP_EXTERNAL_PORT ?? "").trim();
    const suffix = port && port !== defaultPort ? `:${port}` : "";
    return `${scheme}://${domain}${suffix}`;
  }

  throw new SlotError(
    "the shared IdP origin is not resolvable: set IDP_BASE_URL, or the " +
      "IDP_EXTERNAL_DOMAIN / IDP_EXTERNAL_PORT / IDP_EXTERNAL_SECURE trio, in " +
      "/etc/ds-platform/stage.env",
  );
}

// --- the box ------------------------------------------------------------------

/** One `sudo cat` over ssh, parsed — never sourced. See `parseEnvFile`. */
export async function readBoxEnvFile(path, { optional = false } = {}) {
  try {
    return parseEnvFile(await sshCapture(STAGE_1, `sudo cat ${path}`));
  } catch (err) {
    if (optional) return {};
    throw err;
  }
}

/**
 * The shell text printing ONLY the named keys' lines of a root-only env file. A file
 * without any of them prints nothing; an unreadable file or a sudo refusal fails.
 */
export function boxEnvKeysScript(path, keys) {
  for (const key of keys) {
    if (!ENV_KEY_RE.test(key)) throw new SlotError(`not an env key: ${JSON.stringify(key)}`);
  }
  // sed, not grep: grep's «no match» and a sudo refusal both exit 1.
  const line = `/^[[:space:]]*(export[[:space:]]+)?(${keys.join("|")})[[:space:]]*=/p`;
  return quoteCommand(["sudo", "sed", "-nE", line, path]);
}

/** {@link readBoxEnvFile} narrowed to the named keys: the rest of the file never leaves the box. */
export async function readBoxEnvKeys(path, keys) {
  return parseEnvFile(await sshCapture(STAGE_1, boxEnvKeysScript(path, keys)));
}

/** The bootstrap PAT, from the root-only file the stage provisioning writes. */
async function readIdpPat() {
  let pat;
  try {
    pat = (await sshCapture(STAGE_1, `sudo cat ${IDP_PAT_FILE}`)).trim();
  } catch {
    throw new SlotError(
      `${IDP_PAT_FILE} is not readable on ${STAGE_1} — the IdP bootstrap PAT is placed ` +
        "there by the stage provisioning; this tool never mints one",
    );
  }
  if (!pat) throw new SlotError(`${IDP_PAT_FILE} is empty on ${STAGE_1}`);
  return pat;
}

/** Which slots are live, straight from docker's own labels.
 *
 * `options` is passed through to `sshCapture` untouched; `pnpm bootstrap` supplies a
 * short ConnectTimeout plus an AbortSignal (#2233). */
export function liveSlotsScript() {
  // ps .Image may become an ID after a tag moves. Config.Image is the original
  // requested reference: retaining it also preserves a stopped slot's restart.
  return `ids=$(sudo docker ps -aq --filter label=com.docker.compose.project)
if [ -n "$ids" ]; then
  sudo docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}\t{{.Config.Image}}' $ids
fi`;
}

export async function readLiveSlots(options = {}) {
  return parseLiveSlots(await sshCapture(STAGE_1, liveSlotsScript(), options));
}

async function readBoxImages() {
  const out = await sshCapture(
    STAGE_1,
    "sudo docker image ls --format '{{.Repository}}:{{.Tag}}'",
  );
  return out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

async function boxDatabaseExists(name) {
  const out = await sshCapture(
    STAGE_1,
    quoteCommand([
      "sudo",
      "docker",
      "exec",
      "-i",
      POSTGRES_CONTAINER,
      "psql",
      "-U",
      "ds",
      "-d",
      "postgres",
      "-tAc",
      `SELECT 1 FROM pg_database WHERE datname = '${assertDatabaseName(name)}'`,
    ]),
  );
  return out.trim() === "1";
}

// --- the five remote-only routines -------------------------------------------
//
// Each one is a multi-command remote routine rather than a single argv, which is why
// the executor refuses them BY NAME when the effect is absent. The scripts and the
// verdict readers are pure functions, exported and unit-tested, so the text that
// reaches the box is asserted offline exactly as every plan above is.

/**
 * PRE-SWAP boot verify — `tools/deploy/prod.mjs` `verifyImagesBoot`, slot-scoped.
 *
 * The freshly pulled images are run as throwaway DETACHED containers with the same two
 * `env_file`s the slot compose gives them, and each must answer non-5xx on `/` from
 * inside the container. An image that does not boot aborts the converge while the
 * slot's PREVIOUS containers are still up — the reviewer's preview never sees it.
 *
 * No published ports, no compose network, and a name scoped to the slot: two slots
 * converging the same commit at the same time must not collide on one probe container.
 */
export function verifyImagesScript({ slot, sha, services }) {
  assertSlotName(slot);
  shortSha(sha);
  return `probe() {
  svc="$1"; repo="$2"; port="$3"
  name="ds-slotcheck-${slot}-$svc"
  sudo docker rm -f "$name" >/dev/null 2>&1 || true
  # -e PORT after the env files on purpose: an explicit -e outranks an --env-file,
  # the same precedence compose \`environment:\` has over \`env_file:\` (DSO-100).
  if ! sudo docker run -d --name "$name" \\
        --env-file ${STAGE_ENV_FILE} --env-file ${slotEnvPath(slot)} \\
        -e PORT="$port" -e HOSTNAME=0.0.0.0 "$repo:${sha}" >/dev/null 2>&1; then
    echo "$svc=NOSTART"; return
  fi
  deadline=$(( $(date +%s) + 120 ))
  status=PENDING
  while [ "$status" = PENDING ]; do
    running=$(sudo docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null || echo false)
    if sudo docker exec "$name" node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
      status=OK
    elif [ "$running" != true ]; then
      status=EXITED
    elif [ "$(date +%s)" -ge "$deadline" ]; then
      status=TIMEOUT
    else
      sleep 3
    fi
  done
  echo "$svc=$status"
  if [ "$status" != OK ]; then
    echo "---- $svc boot log (last 60) ----"
    sudo docker logs --tail 60 "$name" 2>&1 || true
  fi
  sudo docker rm -f "$name" >/dev/null 2>&1 || true
}
${services.map((service) => `probe ${service.name} ${service.image} ${service.port}`).join("\n")}`;
}

/**
 * Reads the probe's `<service>=<status>` lines.
 *
 * A service the box printed NO verdict for is a failure, never a pass: truncated
 * output must not read as «everything booted».
 */
export function assertImagesBoot(stdout, services) {
  const names = services.map((service) => service.name);
  const verdicts = Object.fromEntries(
    String(stdout ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim().match(/^([A-Za-z0-9._-]+)=(\w+)$/))
      .filter((match) => match && names.includes(match[1]))
      .map((match) => [match[1], match[2]]),
  );
  const bad = names.filter((name) => verdicts[name] !== "OK");
  if (bad.length > 0) {
    throw new SlotError(
      `recorded image(s) do NOT boot: ${bad
        .map((name) => `${name}=${verdicts[name] ?? "NO-VERDICT"}`)
        .join(", ")}\n` +
        "  Nothing was swapped — the slot's PREVIOUS containers are still up.",
    );
  }
  return verdicts;
}

/**
 * Truthful-success gate — `tools/deploy/prod.mjs` `verifyRunningSha`, slot-scoped.
 *
 * Runs AFTER `up -d` and proves the RUNNING containers carry the converged SHA's
 * images AND reached `healthy`. Without it a converge could report a slot on the
 * PR's commit while the box still runs the previous one.
 *
 * Containers are addressed by `container_name` (`<slot>-<service>`, the contract
 * `containerAliases` owns and the Caddy snippet dials), not by compose's
 * `<project>-<service>-1` default, which the slot compose overrides.
 */
export function verifyRunningScript({ slot, sha, services }) {
  assertSlotName(slot);
  shortSha(sha);
  const container = (name) => `${slot}-${name}`;
  const reads = services
    .map(
      (service) =>
        `  ${shellVarName(service.name)}_img=$(sudo docker inspect ${container(service.name)} --format '{{.Config.Image}}' 2>/dev/null || echo absent)\n` +
        `  ${shellVarName(service.name)}_h=$(sudo docker inspect ${container(service.name)} --format '{{.State.Health.Status}}' 2>/dev/null || echo absent)`,
    )
    .join("\n");
  const state = services
    .map(
      (service) =>
        `${service.name}=$${shellVarName(service.name)}_img($${shellVarName(service.name)}_h)`,
    )
    .join(" ");
  const condition = services
    .map(
      (service) =>
        `[ "$${shellVarName(service.name)}_img" = "${runningImage(service, sha)}" ] && [ "$${shellVarName(service.name)}_h" = healthy ]`,
    )
    .join(" \\\n     && ");
  return `deadline=$(( $(date +%s) + 240 ))
while true; do
${reads}
  state="${state}"
  if ${condition}; then
    echo "OK $state"; break
  fi
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "TIMEOUT $state"; break
  fi
  sleep 5
done`;
}

export function assertRunningVerdict(stdout, { slot, sha }) {
  const out = String(stdout ?? "").trim();
  if (out.startsWith("OK ")) return out;
  throw new SlotError(
    `slot ${slot}: the running containers do NOT carry ${shortSha(sha)} (or never got healthy):\n` +
      `  ${out || "(no verdict line)"}\n` +
      "  A converged line would be a lie — treating this converge as FAILED.",
  );
}

/**
 * #3459: the slot releases the box holds, read from its `ds-release` step units
 * (`ds-<env>-<sha12>-<step>`, {@link slotReleaseEnv}). A unit is started before its
 * step runs and stays loaded (`--remain-after-exit`) until the env's next release or
 * `forget` reaps it, so a slot whose `up` sits between its pulls and `up -d` — no
 * container yet — is named here from its first `pull-*` unit on.
 *
 * - `in_flight_shas`: the 12-hex SHA prefix of every stage release unit — the tags a
 *   prune spares beside the running bundles. At most one extra SHA per env stays
 *   spared (a failed release until the env's next one).
 * - `running_pulls`: the `pull-*` units still running — a pull whose record its
 *   `docker tag` does not name yet.
 *
 * A box whose units cannot be listed fails the step: a prune blind to in-flight
 * releases is the defect itself.
 */
const RELEASE_UNITS_SHELL = `release_units() {
  systemctl list-units --all --plain --no-legend --type=service 'ds-stage-*' \\
    || { echo "✗ could not list the stage release units (systemctl list-units)" >&2; return 1; }
}
in_flight_shas() {
  units=$(release_units) || return 1
  printf '%s\\n' "$units" | awk '{print $1}' \\
    | sed -nE 's/^ds-stage-(main|pr-[0-9]+)-([0-9a-f]{12})-[a-z][a-z0-9-]*\\.service$/\\2/p' | sort -u
}
running_pulls() {
  units=$(release_units) || return 1
  printf '%s\\n' "$units" \\
    | awk '$1 ~ /^ds-stage-(main|pr-[0-9]+)-[0-9a-f]{12}-pull-[a-z0-9-]+\\.service$/ && $3 != "inactive" && $3 != "failed" && $4 != "exited" {print $1}'
}
`;

/**
 * The containers' requested images (`in_use`) and the SHAs of the bundles they belong
 * to (`in_use_shas`). One-shot migrate has no container after `--rm`, but belongs to
 * the same bundle, and cached images retain their old CreatedAt: neither age nor a
 * missing container may evict that bundle.
 *
 * `spared <repo> <tag>`: such a tag, or one of an in-flight release (#3459). The caller
 * sets `in_flight` (`in_flight_shas`) AFTER listing its candidate tags: a release's unit
 * starts before its pull, so every tag the listing saw of a release in flight is named.
 */
const IN_USE_SHELL = `${RELEASE_UNITS_SHELL}spared() {
  printf '%s\\n' "$in_use" | grep -Fxq "$1:$2" && return 0
  printf '%s\\n' "$in_use_shas" | grep -Fxq "$2" && return 0
  printf '%s\\n' "$in_flight" | grep -Fxq "$(printf '%.12s' "$2")"
}
ids=$(sudo docker ps -aq)
in_use=""
if [ -n "$ids" ]; then
  in_use=$(sudo docker inspect --format '{{.Config.Image}}' $ids)
fi
in_use_shas=$(printf '%s\\n' "$in_use" | awk -F: '/^ds-/ && $2 ~ /^[0-9a-f]+$/ && length($2)==40 {print $2}')
`;

/**
 * #3042: the registry digest records no local `ds-<image>` tag shares an image ID with —
 * production's retention block (`tools/deploy/prod.mjs` `retentionScript`).
 *
 * A pull leaves `<registry>/<image>@sha256:…` beside the local `ds-<image>:<sha>` tag;
 * on the containerd image store it is a record of its own and keeps the layers alive
 * after the tag is pruned — the leak that filled the stage disk. Stage pulls PR images
 * from `<registry>/pr/<image>` too, and a reference filter's `*` does not cross a `/`,
 * so both depths are listed. `rmi` without `-f`: a running container's image is
 * refused and kept. Each removal prints a line — the progress a full-disk run shows.
 *
 * #3459: a slot's pull (`pullAndTagArgv`) runs `docker pull <ref> && docker tag`, so
 * while its `pull-*` unit runs, its record has no tag yet. The order closes that window:
 * the records are listed, THEN the running pulls are read — any running ⇒ no record is
 * removed this time — THEN the kept IDs: a pull that tagged and exited after the
 * listing has its tag counted.
 */
export function registryRecordsScript() {
  return `${RELEASE_UNITS_SHELL}records=$(sudo docker images --digests --filter 'reference=${IMAGE_REGISTRY}/*' --filter 'reference=${IMAGE_REGISTRY}/*/*' --format '{{.Repository}}@{{.Digest}} {{.ID}}')
pulls=$(running_pulls) || exit 1
if [ -n "$pulls" ]; then
  echo "  registry records kept: a pull is in flight ($(printf '%s' "$pulls" | tr '\\n' ' ')) — the next prune removes the orphans"
else
${KEPT_LOCAL_IMAGE_IDS_SHELL}
printf '%s\\n' "$records" | while read -r ref id; do
    if [ -z "$ref" ]; then continue; fi
    if printf '%s\\n' "$kept_ids" | grep -Fxq "$id"; then continue; fi
    if sudo docker rmi "$ref" >/dev/null 2>&1; then echo "  removed $ref"; fi
  done
fi
`;
}

/**
 * `with_progress <label> <command…>`: the command in the background, the box's free
 * space probed every `beatSeconds`, one line printed whenever it MOVED (#3248).
 *
 * On a full disk the 24h prune runs for tens of minutes without a line, and the
 * operator-side stall watchdog called a prune that completed STALLED. The beat is the
 * real progress signal, not a keep-alive: a prune that frees nothing prints nothing,
 * so a genuine hang still trips `STALL_BUDGET_RECLAIM_MS`. The command's own exit
 * status is the step's (`wait`).
 */
export function progressShell(beatSeconds = RECLAIM_BEAT_SECONDS) {
  return `avail() { sudo df -B1 --output=avail ${DOCKER_ROOT} | tail -n 1 | tr -d ' '; }
gib() { awk -v b="$1" 'BEGIN { printf "%.1f GiB", b / 1073741824 }'; }
# The verdict's input: a \`df\` that does not answer a number fails the step — never
# a default to «plenty» (the operator's own disk is never measured: this runs on the box).
free_bytes() {
  v=$(avail)
  case "$v" in
    ""|*[!0-9]*) echo "✗ could not read free space on ${DOCKER_ROOT} from df: '$v'" >&2; return 1 ;;
  esac
  echo "$v"
}
with_progress() {
  label="$1"; shift
  "$@" &
  pid=$!
  last=$(avail); started=$(date +%s); tick=0
  while kill -0 "$pid" 2>/dev/null; do
    sleep 1; tick=$((tick + 1))
    if [ "$tick" -ge ${beatSeconds} ]; then
      tick=0; now=$(avail)
      if [ "$now" != "$last" ]; then
        echo "  … $label still running ($(( $(date +%s) - started ))s): $(gib "$now") free"
        last="$now"
      fi
    fi
  done
  wait "$pid"
}
`;
}

/**
 * The free-disk floor, held by the box (#3248) — see `GC_FREE_SPACE_FLOOR`.
 *
 * Above the floor: one line, nothing removed. Below it, in order: the `ds-*:<sha>`
 * tags no container's bundle uses, past the newest `FLOOR_KEEP_NEWEST` of their repo;
 * the registry digest records no kept tag shares; then the 24h DANGLING-image prune —
 * then the disk is measured again. Still below: a converge (`refuse`) exits 1 naming
 * the free space, before a pull fills the disk; `gc` says so and exits 0, having
 * reclaimed what it could.
 *
 * The prune takes no `-a` (#3306): `-a` removes every image no container uses, tagged
 * or not, so it would delete the very tags this step keeps — the running bundle's
 * one-shot migrate image and another slot's fresh pull — whenever they were built more
 * than 24h ago. The tags are reclaimed by the explicit loop above, which decides what
 * is kept; non-`ds-` images stay out of reach, as in `pruneScript`.
 */
export function freeSpaceFloorScript({ refuse, beatSeconds = RECLAIM_BEAT_SECONDS }) {
  const below = refuse
    ? `echo "✗ $(gib "$free") free on ${DOCKER_ROOT} after reclaiming — below the ${GC_FREE_SPACE_FLOOR} floor; refusing to pull onto a disk the pull would fill. Free space on the box (slot.mjs gc, closed PR slots) and re-run." >&2
    exit 1`
    : `echo "⚠ $(gib "$free") free on ${DOCKER_ROOT} after reclaiming — still below the ${GC_FREE_SPACE_FLOOR} floor"`;
  return `${progressShell(beatSeconds)}free=$(free_bytes)
if [ "$free" -ge ${GC_FREE_SPACE_FLOOR_BYTES} ]; then
  echo "  $(gib "$free") free on ${DOCKER_ROOT} — at or above the ${GC_FREE_SPACE_FLOOR} floor, nothing to reclaim"
else
  echo "  $(gib "$free") free on ${DOCKER_ROOT} — below the ${GC_FREE_SPACE_FLOOR} floor, reclaiming"
${IN_USE_SHELL}sudo docker images --format '{{.Repository}}' \\
  | { grep -E '^ds-[a-z0-9][a-z0-9-]*$' || true; } \\
  | sort -u \\
  | while IFS= read -r repo; do
      tags=$(sudo docker images "$repo" --format '{{.CreatedAt}}\\t{{.Tag}}' \\
        | sort -r \\
        | awk -F'\\t' '{print $2}' \\
        | { grep -E '^[0-9a-f]{40}$' || true; } \\
        | awk -v k=${FLOOR_KEEP_NEWEST} 'NR>k')
      if [ -z "$tags" ]; then continue; fi
      in_flight=$(in_flight_shas) || exit 1
      printf '%s\\n' "$tags" | while IFS= read -r tag; do
          ref="$repo:$tag"
          if spared "$repo" "$tag"; then continue; fi
          if sudo docker rmi "$ref" >/dev/null 2>&1; then echo "  removed $ref"; fi
        done
    done
${registryRecordsScript()}with_progress "image prune" sudo docker image prune -f --filter until=24h
  free=$(free_bytes)
  if [ "$free" -lt ${GC_FREE_SPACE_FLOOR_BYTES} ]; then
    ${below}
  fi
  echo "  $(gib "$free") free on ${DOCKER_ROOT} after reclaiming"
fi
`;
}

/**
 * Image retention + BuildKit cache cap — production's `retentionScript`: `prune_repo`
 * verbatim, then its registry digest record block (#3042).
 *
 * The repo list is DERIVED from the box rather than hard-coded the way production
 * hard-codes its four: a slot converges arbitrary branches, and a branch that adds a
 * service would otherwise leak every tag of that repo forever. `ds-` scoping keeps
 * the shared-infra images (caddy, postgres, zitadel) structurally out of reach.
 *
 * Preserve requested tags explicitly: Docker can untag a referenced image when
 * it has another tag, and a moved tag is no longer the container's image ID.
 * Docker's refusal remains a final race safety net, not the retention authority.
 */
export function pruneScript({ retention, reservedSpace }) {
  return `${IN_USE_SHELL}prune_repo() {
  repo="$1"; keep="$2"
  # \`|| true\` on grep: under pipefail a grep that filters out EVERY line (only
  # \`:local\` tags exist yet) exits 1. "Nothing to prune" is success, not failure.
  tags=$(sudo docker images "$repo" --format '{{.CreatedAt}}\\t{{.Tag}}' \\
    | { grep -vP '\\tlocal$' || true; } \\
    | sort -r \\
    | awk -v k="$keep" -F'\\t' 'NR>k{print $2}')
  if [ -z "$tags" ]; then return 0; fi
  in_flight=$(in_flight_shas) || return 1
  printf '%s\\n' "$tags" | while IFS= read -r tag; do
      if spared "$repo" "$tag"; then continue; fi
      [ -n "$tag" ] && sudo docker rmi "$repo:$tag" >/dev/null 2>&1 || true
    done
}
sudo docker images --format '{{.Repository}}' \\
  | { grep -E '^ds-[a-z0-9][a-z0-9-]*$' || true; } \\
  | sort -u \\
  | while IFS= read -r repo; do
      if [ -n "$repo" ]; then prune_repo "$repo" ${retention}; fi
    done
${registryRecordsScript()}# \`buildx prune --reserved-space\`, NOT \`builder prune --filter until=\`: on the
# containerd snapshotter the \`until=\` filter can silently reclaim 0 bytes (#1419).
sudo docker buildx prune -f --reserved-space ${reservedSpace} || true
echo "build cache after prune:"; sudo docker system df --format '  {{.Type}}: {{.Size}} (reclaimable {{.Reclaimable}})' || true
`;
}

/** How long the converge waits for the slot's api to serve the converged SHA. */
export const HEALTH_DEADLINE_MS = 120_000;
export const HEALTH_POLL_MS = 5_000;
const HEALTH_TIMEOUT_MS = 15_000;

/**
 * The external health verdict: what the slot's PUBLIC api hostname actually serves.
 *
 * `verifyRunningScript` above proves the box's own view; this proves the edge —
 * Caddy routing, the certificate and the slot's basic-auth gate — because a slot a
 * reviewer cannot reach is not converged, however healthy the container is.
 */
export function healthVerdict({ status, body, sha }) {
  if (status !== 200) {
    return { ok: false, reason: `HTTP ${status}` };
  }
  let json;
  try {
    json = JSON.parse(String(body ?? ""));
  } catch {
    return { ok: false, reason: "the health response was not JSON" };
  }
  const version =
    json && typeof json === "object" && typeof json.version === "string"
      ? json.version.trim()
      : "";
  if (version === "") {
    return { ok: false, reason: "the health response carried no `.version`" };
  }
  if (version !== sha) {
    return {
      ok: false,
      reason: `serving ${version.slice(0, 12)}, expected ${shortSha(sha)}`,
    };
  }
  return { ok: true, reason: `/v1/health reports ${shortSha(sha)}` };
}

/**
 * The stand's basic-auth password, from the OPERATOR's machine.
 *
 * The box stores only the bcrypt hash (`STAGE_BASIC_AUTH_HASH`, the Caddyfile's
 * `staging_basic_auth`), so the plaintext cannot come from `stage.env` — the health
 * assertion would authenticate with nothing and read Caddy's 401 as an outage. Absent
 * ⇒ a named refusal, never a skipped verification.
 */
export function requiredOperatorPassword(env) {
  const password = env?.STAGE_BASIC_AUTH_PASS;
  if (!password) {
    throw new SlotError(
      "STAGE_BASIC_AUTH_PASS is not set on THIS machine — the stand sits behind one " +
        "basic-auth pair and the box holds only its bcrypt hash, so the health check " +
        "cannot authenticate without the plaintext. Export it and re-run.",
    );
  }
  return password;
}

/**
 * The box captcha trio must be COHERENT before a slot is converged (#2207).
 *
 * The api guard (`apps/api/src/bot-protection`) is enabled by `BOT_PROTECTION_ENABLED`
 * and rejects every bot-protected call that carries no token — the login journey's OTP
 * request, registration, verification resend, password reset (the host password step
 * `POST /v1/sign-in-host/login`
 * itself is not decorated); the storefront only produces a
 * token when its container runs with a real `SMARTCAPTCHA_SITE_KEY` (the box env
 * `stage.env`, loaded as `env_file` and read per request — #2981). Half a pair therefore has ONE observable
 * outcome — every slot login answers 403 (seen live on 2026-09-14, all three slots) —
 * and nothing in the converge noticed. So `up|sync` refuse by name:
 *   ON  ⇒ a real `ysc2_` server key AND a real `ysc1_` site key — the two halves of the
 *         DEDICATED STAGING captcha the owner created in the Yandex Cloud console
 *         (SmartCaptcha has no vendor test pair: keys are always per-captcha and bound
 *         to a host list), never the production pair;
 *   OFF ⇒ an EMPTY site key (a placeholder site key breaks the login form client-side).
 * Truthiness mirrors the api env schema exactly (`apps/api/src/config/env.schema.ts` →
 * `z.stringbool({ truthy: ["true", "1"], falsy: ["false", "0", ""] })`, which lower-cases
 * its input): `TRUE`/`True` are ON like `true`; a value outside both sets is refused here
 * by name — the api container refuses to boot on it, so "OFF" would be a guess.
 */
const BOT_PROTECTION_TRUTHY = ["true", "1"];
const BOT_PROTECTION_FALSY = ["false", "0", ""];

export function assertCaptchaCoherent(boxEnv) {
  const rawEnabled = (boxEnv?.BOT_PROTECTION_ENABLED ?? "").trim();
  const flag = rawEnabled.toLowerCase();
  const enabled = BOT_PROTECTION_TRUTHY.includes(flag);
  if (!enabled && !BOT_PROTECTION_FALSY.includes(flag)) {
    throw new SlotError(
      `BOT_PROTECTION_ENABLED=${JSON.stringify(rawEnabled)} in ${STAGE_ENV_FILE} on ${STAGE_1} is ` +
        "neither true/1 nor false/0 (the api env schema accepts nothing else, case-insensitively, " +
        "and the api container fails to boot on it). Set it to true with BOTH staging-captcha halves " +
        "or to false with an empty SMARTCAPTCHA_SITE_KEY (infra/deploy/stage.env.example → Bot protection).",
    );
  }
  const serverKey = (boxEnv?.SMARTCAPTCHA_SERVER_KEY ?? "").trim();
  const siteKey = (boxEnv?.SMARTCAPTCHA_SITE_KEY ?? "").trim();
  assertTestTokenCoherent(boxEnv, enabled);
  if (!enabled) {
    if (siteKey !== "") {
      throw new SlotError(
        `SMARTCAPTCHA_SITE_KEY is set in ${STAGE_ENV_FILE} on ${STAGE_1} while ` +
          "BOT_PROTECTION_ENABLED is off — the storefront would mount a captcha widget the " +
          "api never validates. Empty the site key, or turn bot protection ON with the full " +
          "staging-captcha pair (infra/deploy/stage.env.example → Bot protection).",
      );
    }
    return { enabled: false };
  }
  const halves = [
    ["SMARTCAPTCHA_SERVER_KEY", serverKey, "ysc2_"],
    ["SMARTCAPTCHA_SITE_KEY", siteKey, "ysc1_"],
  ];
  for (const [name, value, prefix] of halves) {
    if (!value.startsWith(prefix)) {
      throw new SlotError(
        `${name} in ${STAGE_ENV_FILE} on ${STAGE_1} is ${value === "" ? "empty" : "not a real key"} ` +
          `(expected the \`${prefix}\` staging-captcha half) while BOT_PROTECTION_ENABLED is on — ` +
          "with half a pair every slot login answers 403 (api guard `missing-token`). Either " +
          "place BOTH halves of the dedicated staging captcha (Yandex Cloud console, never the " +
          "production pair) or set BOT_PROTECTION_ENABLED=false with " +
          "an empty SMARTCAPTCHA_SITE_KEY (infra/deploy/stage.env.example → Bot protection).",
      );
    }
  }
  return { enabled: true };
}

/**
 * The optional bot-protection test token (#2605) must be coherent too. It lets the
 * agent drive captcha-gated journeys on a slot (`packages/e2e/lib/captcha-stub.ts`
 * resolves the widget with it), so it is meaningful only while bot protection is ON;
 * and the api env schema refuses to boot on a token shorter than 32 characters or
 * one set without a non-production `SENTRY_ENVIRONMENT` — refused here by name before
 * any image is pulled. Empty means "no token".
 */
const TEST_TOKEN_MIN_LENGTH = 32;
const NON_PRODUCTION_SENTRY_ENVIRONMENTS = ["stage", "development", "test"];

function assertTestTokenCoherent(boxEnv, enabled) {
  const token = (boxEnv?.BOT_PROTECTION_TEST_TOKEN ?? "").trim();
  if (token === "") return;
  const where = `in ${STAGE_ENV_FILE} on ${STAGE_1}`;
  if (!enabled) {
    throw new SlotError(
      `BOT_PROTECTION_TEST_TOKEN is set ${where} while BOT_PROTECTION_ENABLED is off — nothing ` +
        "validates captcha tokens then, so the test token is a meaningless half. Empty it, or turn " +
        "bot protection ON with the staging-captcha pair (infra/deploy/stage.env.example → Bot protection).",
    );
  }
  if (token.length < TEST_TOKEN_MIN_LENGTH) {
    throw new SlotError(
      `BOT_PROTECTION_TEST_TOKEN ${where} is shorter than ${TEST_TOKEN_MIN_LENGTH} characters — the api ` +
        "refuses to boot on it. Regenerate it on the box with `openssl rand -hex 32`.",
    );
  }
  const sentryEnvironment = (boxEnv?.SENTRY_ENVIRONMENT ?? "").trim();
  if (!NON_PRODUCTION_SENTRY_ENVIRONMENTS.includes(sentryEnvironment)) {
    throw new SlotError(
      `BOT_PROTECTION_TEST_TOKEN is set ${where} but SENTRY_ENVIRONMENT=${JSON.stringify(sentryEnvironment)} ` +
        `is not a non-production marker (${NON_PRODUCTION_SENTRY_ENVIRONMENTS.join(", ")}; unset defaults to ` +
        "production) — the api refuses to boot with the test token in production. Set SENTRY_ENVIRONMENT=stage.",
    );
  }
}

/**
 * The stand's basic-auth USER, which — unlike the password — is box configuration.
 *
 * Extracted so every command that has to come in through the public edge (the converge
 * health assertion, `e2e-stage.mjs`) reads the one pair from the one place instead of
 * re-deriving it.
 */
export function requiredBasicAuthUser(boxEnv) {
  const user = boxEnv?.STAGE_BASIC_AUTH_USER;
  if (!user) {
    throw new SlotError(
      `STAGE_BASIC_AUTH_USER is not in ${STAGE_ENV_FILE} on ${STAGE_1} — the ` +
        "stage provisioning places it there alongside its bcrypt hash",
    );
  }
  return user;
}

export function basicAuthHeader(user, password) {
  return `Basic ${Buffer.from(`${user}:${password}`, "utf8").toString("base64")}`;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The slot's service set, read off the compose file IN ITS OWN SHIPPED TREE.
 *
 * Never off the local checkout: the operator's working tree may be many commits away
 * from the slot's, and a service that branch does not declare cannot be verified. An
 * unreadable compose is a refusal, never an assumed set.
 */
async function readSlotServices(slot) {
  let text;
  try {
    text = await sshCapture(STAGE_1, quoteCommand(["cat", slotComposeFile(slot)]));
  } catch (e) {
    throw new SlotError(
      `cannot read ${slotComposeFile(slot)} on ${STAGE_1} (${e.message}) — without the ` +
        "shipped tree's own compose there is no authority on which images this slot runs",
    );
  }
  return slotServiceSet(text);
}

/** One health read; every failure degrades to a verdict, so the poll can retry it. */
async function probeSlotHealth(url, headers, sha) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    return healthVerdict({ status: res.status, body: await res.text(), sha });
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

/** A root-owned file of the box, or "" when it is not there. */
const readRootFile = (path) =>
  sshCapture(STAGE_1, `if sudo test -e ${path}; then sudo cat ${path}; fi`);

/**
 * The effects, all of them over ssh — except `health`, which must come in through the
 * public edge the way a reviewer does.
 *
 * The five REMOTE-ONLY ones are the routines above: `ship` streams a `git archive` of
 * the committed SHA into the slot's disposable tree, `verifyImages` asserts the pulled
 * images carry their recorded digests and boot-probes them BEFORE the swap,
 * `verifyRunning` proves the running containers carry that SHA and are healthy AFTER it, `health` asserts the public api serves it,
 * and `prune` caps the box's images and BuildKit cache. Each one reads the slot's own
 * shipped compose for its service set, so a branch that adds or drops a service is
 * verified against what that branch actually declares.
 */
function realEffects(
  boxEnv,
  { retryFailed = false, operatorPassword = async () => requiredOperatorPassword(process.env) } = {},
) {
  const streamed = (script, step) =>
    sshScript(STAGE_1, script, {
      label: step?.label ?? "slot",
      stallBudgetMs:
        step?.stallBudget === "reclaim"
          ? STALL_BUDGET_RECLAIM_MS
          : step?.stallBudget === "build"
            ? STALL_BUDGET_BUILD_MS
            : STALL_BUDGET_DEFAULT_MS,
    });
  // #2982: a step carrying a `durable` unit runs through ds-release — started or
  // attached, then polled — so a killed operator session never kills it.
  const run = (script, step) =>
    step?.durable
      ? runDurableStep(STAGE_1, { ...step.durable, script, label: step.label, retryFailed })
      : streamed(script, step);
  const idpClient = async () =>
    createIdpClient({
      fetch: globalThis.fetch,
      baseUrl: resolveIdpBaseUrl(boxEnv),
      pat: await readIdpPat(),
    });
  return {
    sql: (statement, step) =>
      run(
        quoteCommand([
          "sudo",
          "docker",
          "exec",
          "-i",
          POSTGRES_CONTAINER,
          "psql",
          "-U",
          "ds",
          "-d",
          "postgres",
          "-v",
          "ON_ERROR_STOP=1",
          "-c",
          statement,
        ]),
        step,
      ),
    sh: (command, step) => run(quoteCommand(command), step),
    // The probe REPORTS the exit status instead of throwing on it — «not found» is an
    // answer, not an error. `sshCapture` rejects on a non-zero exit, so the status is
    // captured INSIDE the script and comes back on its own first line.
    probe: async (command) => {
      const captured = await sshCapture(
        STAGE_1,
        [
          `if out=$(${quoteCommand(command)} 2>/dev/null); then echo DS_PROBE_OK; else echo DS_PROBE_FAIL; fi`,
          `printf '%s' "$out"`,
        ].join("\n"),
      );
      const newline = captured.indexOf("\n");
      const head = newline === -1 ? captured : captured.slice(0, newline);
      return {
        ok: head.trim() === "DS_PROBE_OK",
        stdout: newline === -1 ? "" : captured.slice(newline + 1),
        stderr: "",
      };
    },
    write: (path, contents, mode) =>
      sshScript(STAGE_1, remoteWriteScript(path, contents, mode), { label: `write ${path}` }),
    // Separate from `write` because it must NOT truncate: the audit trail of
    // `reset main` is the whole point of the file it appends to.
    append: (path, contents, mode) =>
      sshScript(STAGE_1, remoteWriteScript(path, contents, mode, { append: true }), {
        label: `append ${path}`,
      }),
    // The ONE effect that does not go to the box: the shared Zitadel's management API.
    // Built per step, so every command that emits no `idp` step still runs on a box
    // where the bootstrap PAT file is not readable.
    // --- the five remote-only routines ---------------------------------------
    // #3125: the ship installs the box entrypoints from the tree it just shipped only
    // when the plan says so (a `main` converge of a SHA contained in main).
    ship: async (step) => {
      await shipTree(step.sha, STAGE_1, {
        liveDir: step.liveDir,
        preserved: step.preserved,
        tmpPrefix: step.tmpPrefix,
        // #2985: on the box there is no checkout; the tree this run came from (the
        // codeload tarball of the SHA the driver extracted) is the one installed.
        ...(STAGE_1 === LOCAL_EXECUTOR ? { sourceDir: SELF_TREE } : {}),
      });
      if (step.installEntrypoints) {
        await streamed(releaseInstallScript(step.liveDir, { sha: step.sha }), { label: "install ds-release" });
      } else {
        await streamed(boxEntrypointsCheckScript(), { label: "check the box entrypoints" });
        console.log(
          `# box entrypoints: not installed from this tree (only a \`main\` converge of a SHA in ` +
            `main installs them) — this run uses the ones ${STAGE_1} has installed`,
        );
      }
    },
    verifyImages: async (step) => {
      const { services, bootProbe } = await readSlotServices(step.slot);
      // Every image the shipped compose runs must be one the manifest recorded: a
      // service outside it would have nothing to pull and no build to fall back to.
      const unrecorded = services
        .map((service) => service.image)
        .filter((image) => !recordedImageNames(step.images).includes(image.replace(/^ds-/, "")));
      if (unrecorded.length) {
        throw new SlotError(
          `the slot compose runs image(s) no recorded manifest carries: ${unrecorded.join(", ")}`,
        );
      }
      const digests = await sshCapture(STAGE_1, imageDigestScript({ sha: step.sha, images: step.images }));
      console.log(digests.split(/\r?\n/).map((line) => `  ${line}`).join("\n"));
      assertImageDigests(digests, step.images);
      const out = await sshCapture(
        STAGE_1,
        verifyImagesScript({ slot: step.slot, sha: step.sha, services: bootProbe }),
      );
      console.log(out.split(/\r?\n/).map((line) => `  ${line}`).join("\n"));
      return assertImagesBoot(out, bootProbe);
    },
    verifyRunning: async (step) => {
      const { running } = await readSlotServices(step.slot);
      const out = await sshCapture(
        STAGE_1,
        verifyRunningScript({ slot: step.slot, sha: step.sha, services: running }),
      );
      console.log(`  ${out}`);
      return assertRunningVerdict(out, { slot: step.slot, sha: step.sha });
    },
    // NOT over ssh: the assertion is worth making only through the edge a reviewer
    // uses — Caddy's routing, the wildcard certificate and the stand's basic auth.
    health: async (step) => {
      const user = requiredBasicAuthUser(boxEnv);
      const headers = {
        authorization: basicAuthHeader(user, await operatorPassword()),
        accept: "application/json",
      };
      const deadline = Date.now() + HEALTH_DEADLINE_MS;
      let verdict;
      for (;;) {
        verdict = await probeSlotHealth(step.url, headers, step.sha);
        if (verdict.ok || Date.now() >= deadline) break;
        await delay(HEALTH_POLL_MS);
      }
      if (!verdict.ok) {
        throw new SlotError(`${step.url} is not serving the converged commit: ${verdict.reason}`);
      }
      console.log(`  ↳ ${verdict.reason}`);
      return verdict;
    },
    // Build-class budget when streamed (`gc`): the first prune on a box that has never
    // been GC'd walks the whole snapshotter content store and can go minutes without a
    // line. Inside a converge it is the release's durable `prune` unit.
    prune: (step) =>
      run(pruneScript({ retention: step.retention, reservedSpace: step.reservedSpace }), {
        ...step,
        stallBudget: "build",
      }),
    // #3248: streamed, never durable — idempotent, and re-measured on every run. The
    // reclaim budget, because a full-disk prune is legitimately long; its progress
    // lines (free space moving) keep a working reclaim from reading as a stall.
    diskFloor: (step) =>
      streamed(freeSpaceFloorScript({ refuse: step.refuse }), { ...step, stallBudget: "reclaim" }),
    registryRecords: (step) => streamed(registryRecordsScript(), { ...step, stallBudget: "reclaim" }),
    edgeConfig: (step) =>
      applyStageEdgeConfig({
        sha: step.sha,
        sourceDir: step.sourceDir,
        capture: (script) => sshCapture(STAGE_1, script),
      }),
    alignSubjects: (subjects) =>
      alignGoldenSubjects({
        readSubjects: async () => readCurrentSubjects({ client: await idpClient(), subjects }),
        readFile: () => readRootFile(GOLDEN_SUBJECTS_PATH),
        writeFile: (contents) =>
          sshScript(STAGE_1, remoteWriteScript(GOLDEN_SUBJECTS_PATH, contents, 0o644), {
            label: `write ${GOLDEN_SUBJECTS_PATH}`,
          }),
        query: (database, statement) =>
          sshCapture(
            STAGE_1,
            quoteCommand([
              ...["sudo", "docker", "exec", "-i", POSTGRES_CONTAINER, "psql", "-U", "ds"],
              ...["-d", database, "-v", "ON_ERROR_STOP=1", "-At", "-c", statement],
            ]),
          ),
        redis: (args) =>
          sshCapture(
            STAGE_1,
            quoteCommand(["sudo", "docker", "exec", REDIS_CONTAINER, "redis-cli", "-e", ...args]),
          ),
        log: (line) => console.log(line),
      }),
    idp: async (step) => {
      const client = await idpClient();
      const projectName = boxEnv.IDP_PROJECT_NAME || undefined;
      const appName = boxEnv.IDP_APP_NAME || undefined;
      const log = (line) => console.log(line);
      if (step.op === "redirect-uris") {
        await convergeRedirectUris({
          client,
          projectName,
          appName,
          // Re-read the live slots AT converge time (and again for the read-back),
          // never the start-time snapshot `main()` took (#2694).
          readDesired: async () =>
            desiredRedirectSetAt(step, Object.keys(await readLiveSlots()), boxEnv),
          // The shared app's Login V2 base_uri is desired state too: the IdP origin's
          // login UI unless stage.env carries provision.sh's own override.
          loginBaseUri: boxEnv.IDP_LOGIN_BASE_URI,
          log,
        });
        // One Academy + one doctor storefront client per live slot (003 EARS-60):
        // created on up/sync, removed on down and by the whole-registry sweep. The
        // shared headless app above is converged exactly as before.
        await convergeStorefrontClients({
          client,
          projectName,
          slots: slotNamesAt(step, Object.keys(await readLiveSlots())),
          baseDomain: step.baseDomain,
          log,
        });
        return undefined;
      }
      const passwordState = {
        read: () => readRootFile(GOLDEN_PASSWORD_STATE_PATH),
        write: (contents) =>
          sshScript(STAGE_1, remoteWriteScript(GOLDEN_PASSWORD_STATE_PATH, contents, 0o600), {
            label: `write ${GOLDEN_PASSWORD_STATE_PATH}`,
          }),
      };
      if (step.op === "golden-identities") {
        // The BOX env is the password map: the five `DS_GOLDEN_PASSWORD_*` are
        // owner-placed in /etc/ds-platform/stage.env and read by name, never logged.
        return convergeGoldenIdentities({
          client,
          accounts: GOLDEN_IDP_ACCOUNTS,
          passwords: boxEnv,
          env: boxEnv,
          projectName,
          passwordState,
          replaceLongHistories: step.replaceLongHistories === true,
          log,
        });
      }
      if (step.op === "golden-subjects") return readCurrentSubjects({ client, subjects: {} });
      if (/^agent-(admin|committee|courses)$/.test(step.op)) {
        const actor = step.op.slice("agent-".length);
        const account = stageStaffFor(step.slot)[actor];
        const { secretsPath } = account;
        // Tool-minted credentials stay in the actor's own root-only file.
        return convergeStageStaff({
          client,
          slot: step.slot,
          actor,
          goldenSubjects: step.goldenSubjects,
          passwordState,
          adminSubject: step.adminSubject,
          readSecrets: async () =>
            parseStageStaffSecrets(
              await sshCapture(
                STAGE_1,
                `if sudo test -e ${secretsPath}; then sudo cat ${secretsPath}; fi`,
              ),
              account,
            ),
          writeSecrets: (secrets) =>
            sshScript(
              STAGE_1,
              remoteWriteScript(secretsPath, renderStageStaffSecrets(secrets, account), 0o600),
              { label: `write ${secretsPath}` },
            ),
          env: boxEnv,
          projectName,
          log,
        });
      }
      if (step.op === "sign-in-host") {
        const result = await convergeStorefrontClients({
          client,
          projectName,
          slots: slotNamesAt(step, Object.keys(await readLiveSlots())),
          baseDomain: step.baseDomain,
          log,
        });
        const path = slotSignInEnvPath(step.slot);
        const internalPath = slotInternalEnvPath(step.slot);
        await convergeSlotSignInEnv({
          client,
          result,
          slot: step.slot,
          // Read root-only and never echoed.
          readExisting: () => sshCapture(STAGE_1, `if sudo test -e ${path}; then sudo cat ${path}; fi`),
          write: (contents) =>
            sshScript(STAGE_1, remoteWriteScript(path, contents, 0o600), { label: `write ${path}` }),
          writeInternal: (contents) =>
            sshScript(STAGE_1, remoteWriteScript(internalPath, contents, 0o600), {
              label: `write ${internalPath}`,
            }),
          log,
        });
        return undefined;
      }
      throw new SlotError(`unknown idp step op: ${step.op}`);
    },
    log: (line) => console.log(line),
  };
}

export function requiredBaseDomain(boxEnv) {
  const baseDomain = boxEnv.STAGE_BASE_DOMAIN;
  if (!baseDomain) {
    throw new SlotError(
      `STAGE_BASE_DOMAIN is not in ${STAGE_ENV_FILE} on ${STAGE_1} — the stage ` +
        "provisioning places it there",
    );
  }
  return assertBaseDomain(baseDomain);
}

/**
 * #2985: the recorded digests of a `--local` converge, from the `images-<sha>.json` the
 * release driver received on stdin. Strict: exactly the manifest's three keys, its `sha`
 * equal to the converged one, a release ref, and every image a digest reference of its
 * own recorded name (`validateImageManifest`). Which `runtime-images.yml` run the file
 * came from — a `main`/`hotfix/*` push, never a PR build — is the CALLER's check (the
 * stage-main workflow that triggers the driver); this file carries no run to select.
 */
export function readImagesFile({ slot, sha, path, readText = (source) => readFileSync(source, "utf8") }) {
  const manifest = asSlotError(() => readImageManifestFile(path, { readText }));
  return validateImageManifest(manifest, { slot, sha });
}

/**
 * #3117: the plaintext from the box's basic-auth file — two lines, `user=stage` and
 * `password=<plaintext>` — taken exactly as the operator's `sed -n "s/^password=//p"`
 * takes it. The user is box configuration (`requiredBasicAuthUser`), so only the
 * `password=` line is read. The refusal names the file and the key, never its content.
 */
export function parseBasicAuthPass(text, source) {
  const line = text.split(/\r?\n/).find((entry) => entry.startsWith("password="));
  const pass = line?.slice("password=".length).trim();
  if (!pass) throw new SlotError(`${source} carries no non-empty password= line`);
  return pass;
}

/** #2985: the stand's basic-auth plaintext, read on the box by a `--local` converge. */
async function readBoxBasicAuthPass() {
  const text = await sshCapture(STAGE_1, `sudo cat ${STAGE_BASIC_AUTH_FILE}`);
  return parseBasicAuthPass(text, `${STAGE_BASIC_AUTH_FILE} on ${STAGE_1}`);
}

/** `resolveRecordedImages` through the operator's own `gh`, in a throwaway temp dir. */
function resolveRecordedImagesViaGh({ slot, sha }) {
  const policy = slotManifestPolicy(slot);
  return asSlotError(() => registryResolveRecordedImagesViaGh({ ...policy, sha }));
}

/** What `agent-admin-code <slot>` prints, from the root-only file of that slot's agent admin. */
export async function agentAdminCodeOutput({ slot, json }, { readFile, now }) {
  const account = stageStaffFor(slot).admin;
  const secrets = parseStageStaffSecrets(await readFile(account.secretsPath), account);
  const { username, passwordEnvVar } = account;
  // The clock is read after the box: the read itself takes a second or two.
  const { code, secondsLeft } = agentAdminCode(secrets, now ?? Date.now(), account);
  return json
    ? JSON.stringify({ username, password: secrets[passwordEnvVar], code, secondsLeft })
    : `${code}  (${username}, valid ${secondsLeft}s more)`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  // #2985: the box's own release driver — every step through the local executor.
  if (options.local) STAGE_1 = LOCAL_EXECUTOR;
  if (options.command === "agent-admin-code") {
    // Prints to THIS terminal only — never into the slot log, a PR or a comment.
    console.log(
      await agentAdminCodeOutput(options, {
        readFile: (path) => sshCapture(STAGE_1, `if sudo test -e ${path}; then sudo cat ${path}; fi`),
      }),
    );
    return;
  }
  // The recorded digests are resolved BEFORE the box is touched: a commit with no
  // recorded images stops here, with nothing changed on ds-stage-1.
  let images;
  if ((COMMANDS_WITH_SLOT_AND_REF.has(options.command) || options.command === "reset") && options.sha) {
    const resolved = options.local
      ? readImagesFile({ slot: options.slot, sha: options.sha, path: options.imagesFile })
      : await resolveRecordedImagesViaGh({ slot: options.slot, sha: options.sha });
    images = resolved.images;
    const source = !options.local
      ? resolved.run.url
      : options.imagesFile === IMAGES_FILE_STDIN
        ? "stdin"
        : options.imagesFile;
    console.log(`# recorded images for ${shortSha(options.sha)} (${resolved.ref}, ${source})`);
    for (const name of recordedImageNames(images)) console.log(`  ${name}: ${images[name]}`);
  }
  // #4259: one run owns slot `main` at a time — a converge of it (the release driver's
  // or an operator's) refuses while an operator `e2e:stage main` run holds it.
  if (
    options.slot === "main" &&
    (COMMANDS_WITH_SLOT_AND_REF.has(options.command) || options.command === "reset")
  ) {
    const hold = convergeHoldCheck({
      text: await sshCapture(STAGE_1, readHoldScript()),
      now: Date.now(),
      command: options.command,
    });
    if (hold.refusal) {
      // The release driver's unit sets the file and records the note for `status
      // stage-main`, which stage.yml's converge step prints (#4259, as prod.mjs's die()).
      if (process.env.DS_RELEASE_FAILURE_FILE) {
        writeFileSync(process.env.DS_RELEASE_FAILURE_FILE, `${JSON.stringify(hold.failureNote)}\n`);
      }
      throw Object.assign(new SlotError(hold.refusal), { exitCode: HOLD_REFUSED_EXIT });
    }
    if (hold.note) console.log(hold.note);
  }
  // #4914: `reset-identities main` stays possible under a hold, as before, but then
  // it replaces no account under the running suite.
  let mainHeld = false;
  if (options.slot === "main" && options.command === "reset-identities") {
    const text = await sshCapture(STAGE_1, readHoldScript());
    mainHeld = Boolean(convergeHoldCheck({ text, now: Date.now(), command: options.command }).refusal);
    if (mainHeld) console.log("# a suite holds slot main: accounts with a long history are kept this time");
  }
  const boxEnv = await readBoxEnvFile(STAGE_ENV_FILE);
  const liveSlots = await readLiveSlots();
  const effects = realEffects(boxEnv, {
    retryFailed: options.retryFailed === true,
    ...(options.local ? { operatorPassword: readBoxBasicAuthPass } : {}),
  });
  // `up`/`sync` run a slot whose sign-in depends on the captcha trio being coherent —
  // refuse before any image is pulled (#2207).
  if (COMMANDS_WITH_SLOT_AND_REF.has(options.command)) {
    const captcha = assertCaptchaCoherent(boxEnv);
    const testToken = (boxEnv.BOT_PROTECTION_TEST_TOKEN ?? "").trim() !== "";
    console.log(
      `# bot protection on ${STAGE_1}: ${captcha.enabled ? `ON (vendor pair${testToken ? " + test token" : ""})` : "OFF"} — coherent`,
    );
  }

  if (options.command === "status") {
    console.log(`# live slots on ${STAGE_1} (docker compose project labels)`);
    console.log(JSON.stringify(liveSlots, null, 2));
    console.log("# shared IdP redirect set — `up`/`down` converge this onto the app");
    console.log(
      JSON.stringify(
        renderIdpRedirectUris(Object.keys(liveSlots), requiredBaseDomain(boxEnv)),
        null,
        2,
      ),
    );
    return;
  }

  if (options.command === "gc") {
    const images = planUnreferencedImageGc({
      images: await readBoxImages(),
      liveSlots,
    });
    await runSlotPlan(
      { steps: [...images.commands, planFreeSpaceFloor({ refuse: false })] },
      effects,
    );
    console.log(
      `gc: ${images.remove.length} unreferenced slot image(s) removed; ` +
        `free disk floor ${GC_FREE_SPACE_FLOOR}`,
    );
    return;
  }

  console.log(
    await runSlotCommand({
      options: { ...options, actor: process.env.SUDO_USER || process.env.USER },
      images,
      liveSlots,
      baseDomain: requiredBaseDomain(boxEnv),
      effects,
      // A THUNK: `runSlotCommand` calls it only in the `up`/`sync` branch for `main`.
      databaseExists: () => boxDatabaseExists(slotDatabaseName("main")),
      // A THUNK too: asked only for slot `main` off the box (#3125).
      shaInMain: (sha) => shaInOriginMain(sha),
      mainHeld,
    }),
  );
}

// Under `node -e` / `--input-type=module`, `process.argv[1]` is the first argument
// of the snippet, not a script, and may name a file not yet written: an importer must
// never throw here (slot-verdict, #4202). An entry script always exists.
const invokedDirectly =
  process.argv[1] !== undefined &&
  existsSync(process.argv[1]) &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;

if (invokedDirectly) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = err?.exitCode ?? 1;
  });
}
