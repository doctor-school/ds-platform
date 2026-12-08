import { fileURLToPath } from "node:url";

// ADR-0016 design §2.15 (#4603) — the committed GAR fixture: a few regions cut
// in GAR's own XML shape. `initial` is a first load; `refresh` is a later
// archive of region 50 alone — one settlement gone, one new, one retyped — so
// the loader's update / retire paths and its region-scoped retirement are
// exercised without a network fetch. Tests only; no product path reads it.
export const GAR_FIXTURE_DIR = {
  initial: fileURLToPath(
    new URL("../../../src/seed/gar/__fixtures__/gar", import.meta.url),
  ),
  refresh: fileURLToPath(
    new URL("../../../src/seed/gar/__fixtures__/gar-refresh", import.meta.url),
  ),
} as const;
