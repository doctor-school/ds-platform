/**
 * Dedicated flat config for the `import-boundary` guard (#2002 slice C, tech
 * spec `2026-09-07-one-code-two-storefronts-plan-en.md` §3 rule 3 / §4).
 *
 * The main `eslint.config.js` registers the same two rules at `warn` (editor and
 * dev feedback, rides the `lint` job, non-blocking). THIS config is the
 * standalone, PROMOTABLE check surface the ADR-0007 §2.6 WARN→BLOCK sweep needs:
 * only these rules, at `error`, on exactly the two scopes, so
 * `pnpm lint:import-boundary` exits non-zero on a real violation. The CI step is
 * `continue-on-error` while `guard-policy.mjs` calls the guard WARN — #2074 flips
 * it to BLOCK with no rule change.
 *
 * It is consumed two ways: `tools/lint/import-boundary-lint.ts` imports this
 * array and hands it to `new ESLint({ overrideConfig })` (so the guard-tests
 * harness can point the same rules at a fixture root via `LINT_FIXTURE_ROOT`),
 * and `eslint --config eslint.import-boundary.config.mjs` works directly.
 */
import tseslint from "typescript-eslint";

// The two rules are imported DIRECTLY rather than through the
// `tools/lint/eslint-rules/index.mjs` barrel: the barrel also loads
// `glossary-canonical-ids`, which reads the glossary source at module load and
// throws when the root is a guard-test fixture tree. A promotable surface should
// load exactly the rules it enforces, and this keeps the fixture harness honest.
import packageImportBoundary from "./tools/lint/eslint-rules/package-import-boundary.mjs";
import hostConfigBoundary from "./tools/lint/eslint-rules/host-config-boundary.mjs";

/** @type {import('eslint').ESLint.Plugin} */
const localRules = {
  meta: { name: "@ds/eslint-rules-local" },
  rules: {
    "package-import-boundary": packageImportBoundary,
    "host-config-boundary": hostConfigBoundary,
  },
};

/**
 * The §4 dependency graph as DATA — the allowed-edges answer key, keyed by
 * package directory name under `packages/`, values = the packages it may import.
 *
 *   @ds/schemas, @ds/design-system      base — import no feature package
 *   @ds/room, @ds/listing               base only
 *   @ds/product-model                   base only
 *   @ds/events-storefront               base + listing; NOT room
 *   @ds/auth-flow                       base + room + events-storefront
 *   @ds/account                         all of the above + congress-submissions
 *   @ds/room-page                       base + room + events-storefront + auth-flow + storefront-shell
 *
 * Every edge is listed before the code that uses it lands, so a wave cannot
 * invent a new edge silently. A package absent from this table (db, api-client, utils, hooks, glossary,
 * legal-content, llm-utils, observability, tsconfig, eslint-config) makes no
 * direction claim — it is still forbidden to import `apps/**`.
 */
export const PACKAGE_GRAPH = {
  schemas: [],
  "design-system": ["schemas"],
  room: ["schemas", "design-system"],
  // The list module (050 D1): it needs the router, which `design-system` may not
  // take, and it stands under every capability that shows a list.
  listing: ["schemas", "design-system"],
  // The 3D model page (053): it stands alone, with its own text and scene.
  "product-model": ["schemas", "design-system"],
  "events-storefront": ["schemas", "design-system", "listing"],
  // The one event page (#2072, wave-3 gate D1): it composes the recording
  // player, which needs `@ds/room/embed`, beside the event reads — so it sits
  // beside `auth-flow`, and never imports it.
  "event-page": ["schemas", "design-system", "room", "events-storefront"],
  // The learning path (024): the doctor screens play a video step through the
  // one recording player (`event-page`) and read the provider clock from the
  // shared player signals (`room`); the model and server halves need no node.
  // The events of a lesson (024 EARS-59, EARS-60) are the events feed's own card
  // and projection (`events-storefront`, already below `event-page`), which
  // never imports `learning`.
  learning: [
    "schemas",
    "design-system",
    "listing",
    "room",
    "event-page",
    "events-storefront",
  ],
  // The congress-submissions section (046): primitives, the shared schemas and
  // the auth-flow server helpers its route mount decides a guest with.
  "congress-submissions": ["schemas", "design-system", "auth-flow"],
  // The shared storefront chrome (#2180): primitives only — it must never
  // reach for a sibling capability package, or the two storefronts would inherit
  // that dependency through their shell.
  "storefront-shell": ["schemas", "design-system"],
  "auth-flow": ["schemas", "design-system", "room", "events-storefront"],
  // The one account cabinet (#2073, wave-4 gate D1): it sits above both
  // `auth-flow` and `congress-submissions`, whose section read the doctor's
  // «Мои заявки на Конгресс» row makes (046 EARS-4) — inside `auth-flow` the
  // cabinet would close a cycle. Nothing imports `account`.
  account: [
    "schemas",
    "design-system",
    "room",
    "events-storefront",
    "auth-flow",
    "congress-submissions",
  ],
  // The one live-room route mount (#2073, wave-4 gate D9): the server page
  // reads the session shape and the event context from `events-storefront`,
  // the api base from `auth-flow`, and seats the shell's `HeaderUserCluster` —
  // edges `@ds/room` itself may never take (it stays `next`-free and imports
  // only the base). So the mount sits above `auth-flow`; nothing imports
  // `room-page`.
  "room-page": [
    "schemas",
    "design-system",
    "room",
    "events-storefront",
    "auth-flow",
    "storefront-shell",
  ],
};

/**
 * The CLOSED host-config adapter list. Deliberately EMPTY: `HostConfig` and the
 * adapters it admits are #2027 work — until then a host config is data only, and
 * any function-valued field is a finding.
 */
export const ALLOWED_ADAPTERS = [];

/** Scope 1 — every package source, minus build output and tests. */
export const PACKAGE_FILES = [
  "packages/**/*.ts",
  "packages/**/*.tsx",
  "packages/**/*.mts",
  "packages/**/*.cts",
];

/**
 * Scope 2 — the host-config FILE CONVENTION on the two storefronts, plus the
 * storefront host configs `@ds/auth-flow` keeps because two apps mount them (a
 * storefront and the sign-in host, #3170). Slice C fixes the convention; #2027
 * lands the first real config and the `HostConfig` type it satisfies.
 */
export const HOST_CONFIG_FILES = [
  "apps/portal/**/host-config.ts",
  "apps/portal/**/host-config.tsx",
  "apps/portal/**/*.host-config.ts",
  "apps/portal/**/*.host-config.tsx",
  "apps/doctor/**/host-config.ts",
  "apps/doctor/**/host-config.tsx",
  "apps/doctor/**/*.host-config.ts",
  "apps/doctor/**/*.host-config.tsx",
  "packages/auth-flow/src/hosts/*.host-config.ts",
  "packages/auth-flow/src/hosts/*.host-config.tsx",
];

const languageOptions = {
  parser: tseslint.parser,
  parserOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
    ecmaFeatures: { jsx: true },
  },
};

// `@typescript-eslint` is registered (rules left OFF) only so foreign
// `eslint-disable @typescript-eslint/*` directives in scope resolve to a known
// rule; this config enforces exactly the two `local/*` boundary rules.
const plugins = { local: localRules, "@typescript-eslint": tseslint.plugin };

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/.turbo/**",
      "**/coverage/**",
      "**/out/**",
      "**/generated/**",
      "**/*.test.ts",
      "**/*.test.tsx",
      "**/*.spec.ts",
      "**/*.spec.tsx",
      "**/__tests__/**",
    ],
  },
  {
    files: PACKAGE_FILES,
    linterOptions: { reportUnusedDisableDirectives: "off" },
    languageOptions,
    plugins,
    rules: {
      "local/package-import-boundary": ["error", { graph: PACKAGE_GRAPH }],
    },
  },
  {
    files: HOST_CONFIG_FILES,
    linterOptions: { reportUnusedDisableDirectives: "off" },
    languageOptions,
    plugins,
    rules: {
      "local/host-config-boundary": [
        "error",
        { allowedAdapters: ALLOWED_ADAPTERS },
      ],
    },
  },
];
