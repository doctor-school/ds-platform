// ADR-0016 design §2.3 (#4608) — the starting list of professional
// associations. A subpath of its own (`@ds/db/seed/associations`), like the
// FRMO loader: the old-platform cleansing reads the list, an operator loads it.
export {
  ASSOCIATIONS,
  NOT_ASSOCIATIONS,
  type AssociationEntry,
} from "./associations.data.js";
export { loadAssociations, type AssociationLoadReport } from "./load.js";
