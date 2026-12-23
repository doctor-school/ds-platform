/**
 * Change tiers (#2584): risk-proportional procedure per PR.
 *
 *   ship — small reversible presentational change (allowlisted UI / copy /
 *          email / product-doc paths only): no Mode (a) reviewer, no
 *          ui-parity evidence, Stage-B = the owner's head-pinned chat
 *          decision (no live URL). A PR that changes only tests (#2807) is
 *          the test-only sub-case of ship: same declaration, no Mode (a).
 *   show — Mode (a) review and ui-parity as for every PR; a Stage-B GO may
 *          cite a PR evidence capture instead of a live staging URL.
 *   ask  — the full procedure, unchanged.
 *
 * The PR body DECLARES a tier (`Change-tier: ship|show|ask — <reason>`); the
 * changed-file set DETERMINES the minimum tier. A declaration below the
 * minimum is refused. Absent or malformed declarations are `ask`, so every PR
 * that does not opt in keeps today's behaviour byte-for-byte.
 *
 * Pure on purpose: `tools/gh/merge-gate.mjs` loads this file through Node's
 * native type stripping, the lint guards through tsx — one rule for every
 * gate. Its only import (`ui-surface.ts`, itself import-free) carries the
 * explicit `.ts` extension native type stripping needs.
 */

import {
  isNonRenderSourcePath,
  isUiSourcePath,
  isVendoredCanvasPath,
} from "./ui-surface.ts";

export type ChangeTier = "ship" | "show" | "ask";

/** One changed file, normalised from `gh pr view --json files` or the REST
 * `pulls/<n>/files` listing. */
export interface ChangeTierFile {
  path: string;
  /** `modified` | `added` | `removed` | `renamed` | … (lower-case). */
  status: string;
  additions: number;
  deletions: number;
  /** Rename source, when the listing reports one. */
  previousPath?: string;
  /** Unified-diff hunks (REST `pulls/<n>/files`): proves a spec `.feature`
   * edit left the scenario text alone (#2807). */
  patch?: string;
}

export interface ChangeTierClassification {
  minimum: ChangeTier;
  reasons: string[];
  /** #2807: every changed file is a test — ship without Mode (a). */
  testOnly?: boolean;
}

export interface ResolvedTier {
  declared: ChangeTier;
  minimum: ChangeTier;
  /** `declared` when it is at or above `minimum`; `null` = BLOCK. */
  effective: ChangeTier | null;
  reasons: string[];
  /** #2807: the test-only sub-case of ship. */
  testOnly?: boolean;
}

const ORDER: Record<ChangeTier, number> = { ship: 0, show: 1, ask: 2 };

export const SHIP_LINE_CAP = 80;

/**
 * Email copy/template files under `apps/api` whose edits are wording, not
 * behaviour: the auth code mails (003 EARS-29), the notice mails incl. the
 * congress 044 confirmation / 046 receipt letters, and the e2e subject mirror
 * that `code-emails.ts` requires to change in the same PR.
 */
export const API_COPY_ALLOWLIST: readonly string[] = [
  "apps/api/src/mailer/code-emails.ts",
  "apps/api/src/mailer/notice-emails.ts",
  "apps/api/test/support/notification-subjects.ts",
];

/** The portal/admin auth pages (`app/{login,register,verify,reset,mfa}/`):
 * an Ask path (#2808) and environment-sensitive (#2699). */
const AUTH_PAGE_RE =
  /(?:^|\/)app\/(?:.*\/)?(?:login|register|verify|reset|mfa)\//;
/** `lib` auth modules (`lib/**auth*`) and session modules (`*session*` under `lib`). */
const LIB_AUTH_RE = /(?:^|\/)lib\/(?:.*\/)?[^/]*auth/i;
const LIB_SESSION_RE =
  /(?:^|\/)lib\/(?:.*\/)?[^/]*session[^/]*\.[cm]?[jt]sx?$/i;
/** The request middleware in front of every page. */
const MIDDLEWARE_RE = /(?:^|\/)(?:middleware|proxy)\.[^/]+$/;
const MAILER_RE = /^apps\/api\/src\/mailer\//;
const BOT_PROTECTION_RE = /^apps\/api\/src\/bot-protection\//;
const IDP_CAPTCHA_RE = /(?:^|[/._-])(?:idp|zitadel|captcha)/i;

/** Ask areas: runtime code under these is ask; a test in them, or a
 * modified doc that follows the code, is not (#2807). */
const AREA_ASK_PATH_RES: readonly RegExp[] = [
  /^packages\/(?:db|schemas|api-client)\//,
  /^apps\/api\//,
  /^apps\/docs\/content\/(?:specs|adr|skills)\//,
  // #2808: auth, server endpoints and server actions — a verified Show merges
  // before its review, so these must never reach Show. Plain UI route files
  // (page/layout/loading/error) stay Show.
  /^packages\/auth-flow\//,
  LIB_AUTH_RE,
  /(?:^|\/)app\/(?:.*\/)?\(auth\)\//,
  AUTH_PAGE_RE,
  /(?:^|\/)providers\/[^/]*auth/i,
  LIB_SESSION_RE,
  /(?:^|\/)app\/(?:.*\/)?api\//,
  /(?:^|\/)route\.[cm]?[jt]sx?$/,
  /(?:^|\/)actions\//,
  // `*action*` sources as a word (`register-action.ts`, `actions.ts`,
  // `submitAction.tsx`), not `interaction` / `transaction`.
  /(?:^|\/)(?:[^/]*[._-])?actions?[._-][^/]*$/i,
  /(?:^|\/)[^/]*[a-z]Actions?(?:[A-Z._-][^/]*)?$/,
];

/** Ask whatever the file is — CI, tooling, instructions, dependencies,
 * config: no test or doc exemption lowers these (#2807). */
const STRUCTURAL_ASK_PATH_RES: readonly RegExp[] = [
  /^(?:infra|tools|\.github|\.claude|\.codex|scripts)\//,
  /(?:^|\/)design-source\//,
  /^(?:AGENTS|CLAUDE)\.md$/,
  /(?:^|\/)package\.json$/,
  /^(?:pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json)$/,
  /(?:^|\/)[^/]*\.config\.[^/]+$/,
  /(?:^|\/)Dockerfile[^/]*$/,
  /(?:^|\/)docker-compose[^/]*$/,
  /(?:^|\/)\.env[^/]*$/,
  /(?:^|\/)(?:middleware|proxy)\.[^/]+$/,
  /(?:^|\/)migrations\//,
  /^apps\/docs\/content\/agent-discipline\.md$/,
];

/**
 * Ship is an ALLOWLIST: every changed non-test file must be presentational —
 * UI source, a copy module, an allowlisted email file or a plain product doc.
 * Anything else floors at show.
 */
const COPY_MODULE_RE =
  /^packages\/[^/]+\/src\/(?:.*\/)?(?:copy\.ts|[^/]+-copy\.ts|copy\/.+)$/;
const PRODUCT_DOC_RE = /^apps\/docs\/content\/.+\.mdx?$/;
const PROCEDURE_DOC_RE =
  /^apps\/docs\/content\/(?:(?:specs|adr|skills)\/|agent-discipline\.md$)/;
/** #2807: the debt ledger and package / module READMEs are plain docs. */
const PLAIN_REPO_DOC_RE =
  /^(?:DEBT\.md|(?:apps|packages)\/(?!docs\/content\/)(?:[^/]+\/)+README\.md)$/;

function isPlainRepoDoc(path: string): boolean {
  return PLAIN_REPO_DOC_RE.test(path) && !/(?:^|\/)design-source\//.test(path);
}

/** #2807: a spec doc that, when modified, follows the code. ADRs and skills
 * are decisions / procedures: they keep forcing ask. */
function isSpecDoc(path: string): boolean {
  return /^apps\/docs\/content\/specs\/.+\.mdx?$/.test(path);
}

function isSpecFeature(path: string): boolean {
  return /^apps\/docs\/content\/specs\/.+\.feature$/.test(path);
}

const DOC_STRING_RE = /^(?:"""|```)/;
const STEP_RE = /^(?:Given|When|Then|And|But|\*)(?:\s|$)/;

/**
 * Whether a hunk starts inside a Gherkin doc string: its first visible
 * delimiter opens one when the line before it is a step; `null` = cannot tell
 * (the delimiter is the hunk's first non-blank line).
 */
function hunkStartsInDocString(hunk: string[]): boolean | null {
  const texts = hunk.map((line) => line.slice(1).trim());
  const first = texts.findIndex((text) => DOC_STRING_RE.test(text));
  if (first === -1) return false;
  const before = texts.slice(0, first).filter((text) => text !== "");
  if (!before.length) return null;
  return !STEP_RE.test(before[before.length - 1]);
}

function hostTags(line: string): string {
  return (line.slice(1).match(/@host:\S+/g) ?? []).sort().join(" ");
}

/**
 * A run of removed then added lines (one change block) keeps `@host:` only
 * when its tag lines pair up in order with the same host set per line; a
 * host tag moved to another scenario lands in another block and fails here.
 */
function hostTagsChanged(lines: string[]): boolean {
  const isTagLine = (line: string) =>
    /^(?:@\S+\s*)+$/.test(line.slice(1).trim());
  let removed: string[] = [];
  let added: string[] = [];
  const blockChanged = () => {
    const a = removed.filter(isTagLine).map(hostTags);
    const b = added.filter(isTagLine).map(hostTags);
    removed = [];
    added = [];
    if (a.length !== b.length) return [...a, ...b].some((tags) => tags !== "");
    return a.some((tags, i) => tags !== b[i]);
  };
  for (const line of lines) {
    if (line.startsWith("-")) {
      if (added.length && blockChanged()) return true;
      removed.push(line);
    } else if (line.startsWith("+")) added.push(line);
    else if (blockChanged()) return true;
  }
  return blockChanged();
}

/**
 * #2807: a spec `.feature` hunk binds steps (tags, comments, blank lines) or
 * changes the spec (Feature / Scenario / step / table / doc-string text, the
 * `# language:` header, or an `@host:` tag, which selects the CI projects).
 * No patch = the text is unproven = a spec change.
 */
export function featurePatchChangesScenarioText(patch?: string): boolean {
  if (typeof patch !== "string" || !patch.length) return true;
  // REST patches carry hunks only, no `---`/`+++` file headers.
  const lines = patch.split(/\r?\n/);
  if (hostTagsChanged(lines)) return true;
  const hunks: string[][] = [];
  for (const line of lines)
    if (line.startsWith("@@")) hunks.push([]);
    else if (hunks.length) hunks[hunks.length - 1].push(line);
  if (!hunks.length) return true;
  return hunks.some((hunk) => {
    let inside = hunkStartsInDocString(hunk);
    for (const line of hunk) {
      const text = line.slice(1).trim();
      const changed = /^[+-]/.test(line);
      if (changed) {
        if (inside !== false) return true;
        const binding =
          text === "" ||
          (text.startsWith("#") && !/^#\s*language\s*:/i.test(text)) ||
          /^(?:@\S+\s*)+$/.test(text);
        if (!binding) return true;
      }
      if (DOC_STRING_RE.test(text) && inside !== null) inside = !inside;
    }
    return false;
  });
}

/**
 * UI-shaped files that still carry server, routing or auth behaviour: never
 * ship, whatever their extension says.
 */
const SERVER_ROUTE_RES: readonly RegExp[] = [
  /(?:^|\/)server\//,
  /(?:^|\/)actions\//,
  /(?:^|\/)[^/]*action[^/]*\.[cm]?[jt]sx?$/i,
  /(?:^|\/)app\/(?:.*\/)?(?:page|layout|route|template|default|loading|error|not-found|global-error)\.(?:ts|tsx|js|jsx)$/,
  /(?:^|\/)lib\/(?:.*\/)?[^/]*auth/i,
  /(?:^|\/)(?:proxy|middleware|instrumentation)\.[^/]+$/,
];

function isCopyModule(path: string): boolean {
  return COPY_MODULE_RE.test(path);
}

function isServerOrRoutePath(path: string): boolean {
  if (SERVER_ROUTE_RES.some((re) => re.test(path))) return true;
  const authSegment = path.split("/").some((segment) => /auth/i.test(segment));
  return authSegment && !/\/src\/ui\//.test(path) && !isCopyModule(path);
}

/** A non-test, non-changeset path that may change under ship. */
export function isShipPath(path: string): boolean {
  if (API_COPY_ALLOWLIST.includes(path)) return true;
  if (isPlainRepoDoc(path)) return true;
  if (PRODUCT_DOC_RE.test(path)) return !PROCEDURE_DOC_RE.test(path);
  if (isServerOrRoutePath(path)) return false;
  return isCopyModule(path) || isUiSourcePath(path);
}

/**
 * #2819: a runner script under an `e2e/` dir — basename `run-*` or a `bin/`
 * segment (`apps/doctor/e2e/run-ci-tiers.mjs` picks the CI tiers,
 * `packages/e2e/bin/check-host-tags.ts` gates bddgen) — decides what CI runs,
 * so it is not a test source.
 */
function isE2eRunnerScript(path: string): boolean {
  return /(?:^|\/)e2e\/(?:.*\/)?(?:bin\/.+|run-[^/]+|tsconfig[^/]*\.json)$/.test(
    path,
  );
}

/**
 * #2985: e2e modules Playwright loads by PATH STRING, not by `import` — the
 * public-log console reporter (`SUMMARY_REPORTER` in `lib/reporters.ts`, and the
 * axe legs' `--reporter=` in `tools/staging/e2e-stage.mjs`). It decides what
 * reaches the public Actions log, so it is not a test source; an import walk
 * cannot find it, so it is named here and pinned by `change-tier.spec.ts`.
 */
export const E2E_PATH_LOADED_MODULES: readonly string[] = [
  "packages/e2e/reporters/summary.ts",
];

/**
 * #2819: run-selection modules — the `e2e/` files that
 * `packages/e2e/playwright.config.ts` and `packages/e2e/bin/*` import at
 * runtime: the Playwright projects (`hosts.ts`), the per-project tag
 * expression + bddgen host-tag gate (`lib/host-tags.ts`), default auth-limit
 * contour (`lib/default-auth-limits.ts`) and the reporter
 * selection (`lib/reporters.ts`, #2985) — plus the path-loaded modules above.
 * They choose what CI runs and what its public log prints, so they are not
 * test sources. The tier sees paths only, so the set is named here and pinned
 * to the real import graph by `change-tier.spec.ts`.
 */
export const E2E_RUN_SELECTION_MODULES: readonly string[] = [
  "packages/e2e/hosts.ts",
  "packages/e2e/lib/default-auth-limits.ts",
  "packages/e2e/lib/host-tags.ts",
  "packages/e2e/lib/reporters.ts",
  ...E2E_PATH_LOADED_MODULES,
];

/**
 * Execution controls remain tier-bearing CI/tooling files, not test sources.
 * Stage checks and environment-sensitive projections concern shipping runtime;
 * an auth-named test selector is not an authentication implementation.
 */
function isE2eExecutionControl(path: string): boolean {
  return isE2eRunnerScript(path) || E2E_RUN_SELECTION_MODULES.includes(path);
}

/** Test sources: excluded from the ship size cap and may be added. */
export function isTestPath(path: string): boolean {
  if (/\.(?:test|spec|e2e-spec)\.[cm]?[jt]sx?$|(?:^|\/)__tests__\//.test(path))
    return true;
  return /(?:^|\/)e2e\//.test(path) && !isE2eExecutionControl(path);
}

function isChangesetPath(path: string): boolean {
  return /^\.changeset\/[^/]+\.md$/.test(path);
}

/** #2699: PR evidence captures are evidence, not CI config — exempt like tests. */
function isUiEvidencePath(path: string): boolean {
  return /^\.github\/ui-evidence\//.test(path);
}

/**
 * #2699: files that change nothing a user runs — tests, changesets, evidence
 * captures, docs content (specs / ADRs / skills / product docs), `.feature`
 * files and vendored Claude Design canvases (`*.dc.html` / `*.js` anywhere
 * under `design-source/`, as `isVendoredCanvasPath` matches — the parity
 * reference, never built or deployed, #3249). The Stage-B guard routes on the
 * remaining (runtime) files and carries a recorded GO over a delta made only
 * of these.
 */
export function isNonRuntimePath(path: string): boolean {
  return (
    isTestPath(path) ||
    isChangesetPath(path) ||
    isUiEvidencePath(path) ||
    isVendoredCanvasPath(path) ||
    /^apps\/docs\/content\/.+\.(?:mdx?|feature)$/.test(path) ||
    /\.feature$/.test(path)
  );
}

/** Files of a storefront app that are not its runtime: docs, manifests, build. */
const APP_NON_RUNTIME_RE =
  /\.md$|(?:^|\/)(?:package\.json|tsconfig[^/]*\.json|Dockerfile|\.env[^/]*|\.gitkeep)$/;
/** Packages with no UI of their own (contracts, data, tooling); any other one,
 * a new one included, counts. `change-tier.spec.ts` pins this to the manifests. */
const NON_UI_PACKAGE_RE =
  /^packages\/(?:api-client|capabilities|db|e2e|eslint-config|glossary|hooks|legal-content|llm-utils|observability|schemas|tsconfig|utils)\//;
/** Parts of a UI package no storefront user sees: admin, server, test helpers,
 * docs and generated data. */
const PACKAGE_UNSEEN_RE =
  /^packages\/[^/]+\/src\/(?:(?:admin|server|test-support)\/|.+\.(?:md|json)$)/;
/** Texts a user receives or reads outside UI source: e-mails and their layout,
 * the SMS code text (written to the IdP by `provision.sh`), legal documents. */
const USER_TEXT_RES: readonly RegExp[] = [
  /^apps\/api\/src\/mailer\/[^/]*(?:-emails?|email-layout)\.ts$/,
  /^infra\/dev-stand\/idp\/provision\.sh$/,
  /^packages\/legal-content\/documents\/.+\.md$/,
];

/**
 * #4802: a runtime file a storefront user can see or receive — the apps
 * `doctor` / `portal` / `login`, every runtime source of a shared UI package
 * (its copy sits in host configs and models too), e-mail and SMS texts. The `product-note` guard asks such a PR for a public note or a reason.
 */
export function isStorefrontVisiblePath(path: string): boolean {
  if (isNonRuntimePath(path) || isNonRenderSourcePath(path)) return false;
  if (USER_TEXT_RES.some((re) => re.test(path))) return true;
  if (/^apps\/(?:doctor|portal|login)\//.test(path))
    return !APP_NON_RUNTIME_RE.test(path);
  if (NON_UI_PACKAGE_RE.test(path) || PACKAGE_UNSEEN_RE.test(path))
    return false;
  return (
    /^packages\/[^/]+\/src\//.test(path) ||
    /^packages\/design-system\/tokens\//.test(path)
  );
}

/**
 * #2699: paths whose behaviour depends on the live environment (identity,
 * mail, schema, infrastructure, captcha), so a lead certification for them
 * keeps the live slot harness report. Derived from the repo layout:
 *   auth    — every path the ship rules read as auth (`lib/**auth*`, an `auth`
 *             segment: `apps/api/src/{auth,authz}`, `packages/auth-flow`,
 *             `packages/schemas/src/auth`, the doctor `(auth)` route group),
 *             the portal/admin auth pages (`app/{login,register,verify,reset,
 *             mfa}/`) and the request middleware in front of every page
 *             (`apps/portal/middleware.ts`, `apps/doctor/proxy.ts`);
 *   schema  — the Drizzle migrations `apps/api/drizzle/**` (incl. `meta/`)
 *             and the schema they are generated from `packages/db/src/schema/`;
 *   infra   — `infra/**`;
 *   mail    — `apps/api/src/mailer/**`;
 *   IdP / captcha — any `idp` / `zitadel` / `captcha` path
 *             (`tools/staging/idp.mjs`, `tools/deploy/idp-policy.mjs`) and the
 *             captcha enforcement `apps/api/src/bot-protection/**`.
 * The auth rules skip workstation / CI tooling (`isRuntimeAuthPath`): under
 * `tools/**` outside `tools/{staging,deploy}/**` the members are the `idp` /
 * `zitadel` / `captcha` paths alone.
 */
const ENVIRONMENT_SENSITIVE_AUTH_RES: readonly RegExp[] = [
  LIB_AUTH_RE,
  AUTH_PAGE_RE,
  MIDDLEWARE_RE,
];
const ENVIRONMENT_SENSITIVE_RES: readonly RegExp[] = [
  /^apps\/api\/drizzle\//,
  /^packages\/db\/src\/schema\//,
  /^infra\//,
  MAILER_RE,
  BOT_PROTECTION_RE,
  IDP_CAPTCHA_RE,
];

/** #4304: `tools/staging/**` runs on the stage box and `tools/deploy/**` on
 * the prod box (`tools/deploy/prod.mjs` ships the committed tree and runs the
 * release driver from it there), so the runtime-app auth rules (an `auth`
 * segment, the `lib` auth / session modules, the auth pages, `middleware.*` /
 * `proxy.*`) read them. Every other `tools/**` path is operator / CI tooling
 * run from a workstation or a CI runner (lint, loadtest, ops, gh, dev,
 * hooks, …), whose class members are named by the explicit `IDP_CAPTCHA_RE` /
 * `sms` rules alone. */
const WORKSTATION_TOOLING_RE = /^tools\/(?!staging\/|deploy\/)/;

function isRuntimeAuthPath(path: string, authRes: readonly RegExp[]): boolean {
  if (WORKSTATION_TOOLING_RE.test(path)) return false;
  return (
    path.split("/").some((segment) => /auth/i.test(segment)) ||
    authRes.some((re) => re.test(path))
  );
}

export function isEnvironmentSensitivePath(path: string): boolean {
  if (isNonRuntimePath(path) || isE2eExecutionControl(path)) return false;
  return (
    isRuntimeAuthPath(path, ENVIRONMENT_SENSITIVE_AUTH_RES) ||
    ENVIRONMENT_SENSITIVE_RES.some((re) => re.test(path))
  );
}

/**
 * #3205: the owner-consented classes whose runtime change, with no render
 * surface, needs the agent's recorded PR-slot check (`change-tiers.md` →
 * Stage-B and stands, item 2): auth / login / registration / reset / session,
 * IdP (`idp` / `zitadel`, incl. `infra/dev-stand/idp/**` and
 * `tools/staging/idp*.mjs`), email / SMS code delivery and captcha. Docs and
 * templates (`*.md(x)`, `*.example`) and the rest of `infra/**` (terraform,
 * release driver, non-IdP dev stand) and migrations are not in them.
 * The auth / session rules skip workstation / CI tooling (`isRuntimeAuthPath`):
 * under `tools/**` outside `tools/{staging,deploy}/**` the members are the
 * `idp` / `zitadel` / `captcha` / `sms` paths alone.
 */
const STAGE_CHECK_AUTH_RES: readonly RegExp[] = [
  LIB_AUTH_RE,
  LIB_SESSION_RE,
  AUTH_PAGE_RE,
  MIDDLEWARE_RE,
];
const STAGE_CHECK_RES: readonly RegExp[] = [
  MAILER_RE,
  /(?:^|[/._-])sms(?:[/._-]|$)/i,
  BOT_PROTECTION_RE,
  IDP_CAPTCHA_RE,
];

export function requiresStageCheck(path: string): boolean {
  if (
    isNonRuntimePath(path) ||
    isE2eExecutionControl(path) ||
    /\.(?:mdx?|example)$/i.test(path)
  )
    return false;
  return (
    isRuntimeAuthPath(path, STAGE_CHECK_AUTH_RES) ||
    STAGE_CHECK_RES.some((re) => re.test(path))
  );
}

function isStructuralAskPath(path: string): boolean {
  if (isUiEvidencePath(path)) return false;
  return STRUCTURAL_ASK_PATH_RES.some((re) => re.test(path));
}

export function isAskPath(path: string): boolean {
  if (API_COPY_ALLOWLIST.includes(path)) return false;
  if (isPlainRepoDoc(path)) return false;
  if (isStructuralAskPath(path)) return true;
  return AREA_ASK_PATH_RES.some((re) => re.test(path));
}

/** #2807: test sources for the tier — `isTestPath` plus the API e2e tree
 * (`apps/api/test/**` support files). Stage-B routing keeps `isTestPath`. */
function isTierTestPath(path: string): boolean {
  return isTestPath(path) || /^apps\/api\/test\//.test(path);
}

export function classifyChangeTier(
  files: ChangeTierFile[],
  expectedCount?: number,
): ChangeTierClassification {
  if (!files.length)
    return { minimum: "ask", reasons: ["no changed-file set to classify"] };
  if (expectedCount !== undefined && files.length !== expectedCount)
    return {
      minimum: "ask",
      reasons: [
        `incomplete changed-file set (${files.length} of ${expectedCount})`,
      ],
    };
  const ask: string[] = [];
  const show: string[] = [];
  const docs: string[] = [];
  let code = 0;
  let lines = 0;
  for (const file of files) {
    const paths = [file.path, file.previousPath].filter(
      (p): p is string => typeof p === "string" && p.length > 0,
    );
    const structural = paths.filter(isStructuralAskPath);
    for (const path of structural) ask.push(`ask path: ${path}`);
    // #2807: a spec `.feature` is a test while its scenario text is unchanged.
    if (paths.some(isSpecFeature)) {
      if (file.status !== "modified" || file.previousPath)
        ask.push(
          `${file.status || "unknown-status"} spec scenario file: ${file.path}`,
        );
      else if (featurePatchChangesScenarioText(file.patch))
        ask.push(
          `spec scenario text changed (or no patch to prove it unchanged): ${file.path}`,
        );
      continue;
    }
    const exempt = paths.every(
      (p) => isTierTestPath(p) || isChangesetPath(p) || isUiEvidencePath(p),
    );
    if (exempt) {
      if (file.status !== "modified" && file.status !== "added")
        show.push(`${file.status || "unknown-status"} file: ${file.path}`);
      continue;
    }
    // #2807: a modified spec doc follows the code's tier.
    if (
      file.status === "modified" &&
      !file.previousPath &&
      isSpecDoc(file.path)
    ) {
      docs.push(file.path);
      continue;
    }
    code += 1;
    for (const path of paths)
      if (!structural.includes(path) && isAskPath(path))
        ask.push(`ask path: ${path}`);
    if (file.status !== "modified")
      show.push(`${file.status || "unknown-status"} file: ${file.path}`);
    if (!isShipPath(file.path))
      show.push(`not a ship path (UI/copy/email/product doc): ${file.path}`);
    lines += (file.additions || 0) + (file.deletions || 0);
  }
  if (lines > SHIP_LINE_CAP)
    show.push(
      `${lines} changed lines in non-test files (ship cap ${SHIP_LINE_CAP})`,
    );
  if (docs.length && !code)
    ask.push(`spec change with no code to follow: ${docs.join(", ")}`);
  if (ask.length) return { minimum: "ask", reasons: ask };
  if (show.length) return { minimum: "show", reasons: show };
  if (!code && !docs.length)
    return {
      minimum: "ship",
      testOnly: true,
      reasons: [`test-only: ${files.length} test file(s)`],
    };
  return {
    minimum: "ship",
    reasons: [`${files.length} modified file(s), ${lines} line(s)`],
  };
}

/** A written reason: not empty, not `none` / `n/a` / `tbd`, not a placeholder. */
export function isRealReason(reason: string | undefined): boolean {
  const text = (reason ?? "").trim();
  return text !== "" && !/^(?:n\/a|none|tbd|todo|<.*>)$/i.test(text);
}

/** `Change-tier: ship|show|ask — <reason>`; anything else ⇒ `ask`. */
export function parseDeclaredTier(body: string): ChangeTier {
  const lines = [...(body ?? "").matchAll(/^[ \t]*Change-tier:[ \t]*(.*)$/gim)];
  if (lines.length !== 1) return "ask";
  const match = /^(ship|show|ask)\b[ \t]*(?:[-–—:][ \t]*(.*))?$/i.exec(
    lines[0][1].trim(),
  );
  if (!match) return "ask";
  const tier = match[1].toLowerCase() as ChangeTier;
  if (tier === "ask") return "ask";
  if (!isRealReason(match[2])) return "ask";
  return tier;
}

export function resolveTier(
  prBody: string,
  files: ChangeTierFile[],
  expectedCount?: number,
): ResolvedTier {
  const declared = parseDeclaredTier(prBody);
  const { minimum, reasons, testOnly } = classifyChangeTier(
    files,
    expectedCount,
  );
  return {
    declared,
    minimum,
    effective: ORDER[declared] >= ORDER[minimum] ? declared : null,
    reasons,
    ...(testOnly ? { testOnly } : {}),
  };
}

/** Accepts the `gh pr view --json files` shape (`path`, `changeType`) or the
 * REST shape (`filename`, `status`, `previous_filename`). */
export function normalizeTierFiles(
  raw: ReadonlyArray<Record<string, unknown>>,
): ChangeTierFile[] {
  return raw.map((file) => {
    const path = String(file.path ?? file.filename ?? "");
    const status = String(file.status ?? file.changeType ?? "").toLowerCase();
    const previous = file.previous_filename ?? file.previousPath;
    return {
      path,
      status,
      additions: Number(file.additions) || 0,
      deletions: Number(file.deletions) || 0,
      ...(typeof previous === "string" && previous
        ? { previousPath: previous }
        : {}),
      ...(typeof file.patch === "string" ? { patch: file.patch } : {}),
    };
  });
}
