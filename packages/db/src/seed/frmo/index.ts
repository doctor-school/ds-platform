// ADR-0016 design §2.16 (#4605) — the FRMO loader of the medical organisation
// reference book. A subpath of its own (`@ds/db/seed/frmo`), like the GAR
// loader: an operator tool stays out of the api's module graph.
export { FRMO_COLUMNS } from "./frmo-rows.js";
export { loadFrmoFile, type FrmoLoadReport } from "./load.js";
