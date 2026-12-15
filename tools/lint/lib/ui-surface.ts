/** Render-capable path semantics shared by UI evidence guards. */
const RENDERED_APP_ROOT_RE =
  /^apps\/(?:admin|cms|docs|doctor|login|mobile|portal|promo|showcase)\//;
const RENDER_SOURCE_EXT_RE = /\.(?:[jt]sx|css)$/;
const USER_MESSAGE_RE =
  /^apps\/(?:admin|cms|docs|doctor|login|mobile|portal|promo|showcase)\/messages\/[^/]+\.json$/;
const DS_RENDER_SOURCE_RE =
  /^packages\/design-system\/src\/.*\.(?:[jt]sx?|css)$/;
/**
 * Shared-package UI is declared by CONVENTION, not by package name (#1907).
 * A package publishes its render-capable surface under `src/ui/` — everything
 * there participates in canvas parity, including the `index.ts` barrel that
 * shapes what hosts can mount. The pre-#1907 rule was a `packages/room/` NAME
 * match, so it both missed every other shared-UI package and pulled that one
 * package's model/server/transport modules into UI evidence.
 */
const PACKAGE_UI_DIR_RE = /^packages\/[^/]+\/src\/ui\/.*\.(?:[jt]sx?|css)$/;
/**
 * Authored JSX / CSS anywhere under a package's `src/` is render-capable on its
 * own merits — a component file is UI wherever it sits (`packages/room/src/
 * room-shell.tsx`, the composed room screen, #1722 D11). Plain `.ts`/`.js` is
 * deliberately excluded here: that is the model/server half the convention
 * above exists to keep out.
 */
const PACKAGE_RENDER_SOURCE_RE = /^packages\/[^/]+\/src\/.*\.(?:[jt]sx|css)$/;
/**
 * App-owned runtime TypeScript participates when its filename explicitly owns
 * visual theme, copy/message, or render/view-state semantics. This naming
 * contract stays extensible without treating arbitrary server/data modules as UI.
 */
const APP_RENDER_RUNTIME_TS_RE =
  /^apps\/(?:admin|cms|docs|doctor|login|mobile|portal|promo|showcase)\/(?:.*\/)?(?:theme|[^/]+-(?:theme|copy|message|view-state|render-state))\.ts$/;
const DS_TOKEN_SOURCE_RE =
  /^packages\/design-system\/(?:tokens\/(?:primitive|semantic|semantic\.dark|component)\.json|src\/styles\/tokens\.css)$/;
const NON_RENDER_SOURCE_RE =
  /(\.d\.[cm]?[tj]s$|\.test\.[tj]sx?$|\.spec\.[tj]sx?$|\/__tests__\/|(^|\/)e2e\/|\.config\.[mc]?[tj]s$|\.setup\.[mc]?[tj]sx?$)/;

/** Type declarations, tests, tool configs and test setup: never shipped to a browser. */
export function isNonRenderSourcePath(path: string): boolean {
  return NON_RENDER_SOURCE_RE.test(path);
}

export type UiEvidenceProfile = "native-mobile" | "responsive-web";

export function isUiSourcePath(path: string): boolean {
  if (NON_RENDER_SOURCE_RE.test(path)) return false;
  if (PACKAGE_UI_DIR_RE.test(path)) return true;
  if (PACKAGE_RENDER_SOURCE_RE.test(path)) return true;
  if (DS_TOKEN_SOURCE_RE.test(path)) return true;
  if (USER_MESSAGE_RE.test(path)) return true;
  if (DS_RENDER_SOURCE_RE.test(path)) return true;
  if (APP_RENDER_RUNTIME_TS_RE.test(path)) return true;
  return RENDERED_APP_ROOT_RE.test(path) && RENDER_SOURCE_EXT_RE.test(path);
}

export function evidenceProfilesForPaths(paths: string[]): UiEvidenceProfile[] {
  const profiles = new Set<UiEvidenceProfile>();
  for (const path of paths.filter(isUiSourcePath)) {
    profiles.add(
      path.startsWith("apps/mobile/") ? "native-mobile" : "responsive-web",
    );
  }
  return [...profiles].sort();
}

/** A vendored Claude Design canvas or `*.js` canvas module, archive included (#2389, #2076). */
const VENDORED_CANVAS_RE = /^design-source\/(?:.+\/)?[^/]+\.(?:dc\.html|js)$/;

export function isVendoredCanvasPath(path: string): boolean {
  return VENDORED_CANVAS_RE.test(path);
}

/**
 * Split a PR's changed paths into its vendored canvases and its render-capable
 * UI (#2389). Both halves non-empty = a canvas co-edit: the PR would set its own
 * parity reference, so the ui-parity guard BLOCKs it — canvas changes land only
 * through a design-source-only vendoring PR.
 */
export function classifyCanvasCoEdit(paths: string[]): {
  canvases: string[];
  ui: string[];
} {
  return {
    canvases: paths.filter(isVendoredCanvasPath),
    ui: paths.filter(isUiSourcePath),
  };
}
