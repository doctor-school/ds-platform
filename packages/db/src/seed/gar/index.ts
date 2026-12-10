// ADR-0016 design §2.15 (#4603) — the GAR loader of the region and settlement
// reference book. A subpath of its own (`@ds/db/seed/gar`), not the `@ds/db`
// barrel: the loader is an operator tool and its file reader stays out of the
// api's module graph.
export {
  GAR_REGION_LEVEL,
  GAR_SETTLEMENT_LEVELS,
  garRegionTitle,
  garShortType,
  readGarRegions,
  scanGarObjects,
  type GarRegion,
  type GarRegionBatch,
  type GarRegionFolder,
  type GarSkippedRegionFolder,
  type GarSettlement,
} from "./gar-addr-obj.js";
export { GAR_FIXTURE_DIR } from "./fixture.js";
export {
  loadGarArchive,
  loadGarBatches,
  type GarLoadCounts,
  type GarLoadReport,
} from "./load.js";
