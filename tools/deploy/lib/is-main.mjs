// tools/deploy/lib/is-main.mjs — the one "am I the script node was started with" check
// of the tools/deploy entry scripts (#4723).
//
// Node resolves the main module's `import.meta.url` through symlinks and leaves
// `process.argv[1]` as given. On ds-api-prod the tree is a symlink to `trees/<sha>`, so
// comparing the two unresolved skips main() and exits 0 having done nothing (#4721).

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * True when the module of `moduleUrl` is the one node was started with.
 *
 * @param {string} moduleUrl the caller's `import.meta.url`
 * @returns {boolean}
 */
export function isMain(moduleUrl) {
  const self = realpathSync(fileURLToPath(moduleUrl));
  try {
    return realpathSync(process.argv[1] ?? "") === self;
  } catch {
    // `node -e` / stdin: argv[1] is absent or an argument that names no file.
    return false;
  }
}
