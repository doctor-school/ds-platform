import type { LifecycleImpactRowKind } from "@ds/schemas";

/**
 * The RU catalogue key of each affected-row `kind` of the §3.1 lifecycle-impact
 * preview. The wire kind (`project↔partner`, `event-kind`, …) is a contract
 * token, never operator copy: the dialog renders the label this key names, in
 * the nouns the admin already uses for those sections and panels.
 *
 * A `Record` over the closed union, so a kind added to the contract without a
 * label here fails the typecheck rather than reaching the screen raw.
 */
const KIND_KEYS: Record<LifecycleImpactRowKind, string> = {
  event: "event",
  project: "project",
  expert: "expert",
  direction: "direction",
  partner: "partner",
  "event↔project": "eventProject",
  "event↔expert": "eventExpert",
  "event↔direction": "eventDirection",
  "project↔expert": "projectExpert",
  "project↔partner": "projectPartner",
  "event↔partner": "eventPartner",
  "direction↔specialty": "directionSpecialty",
  "direction↔direction": "directionAdjacency",
  "event-kind": "eventKind",
  school: "school",
  material: "material",
  lesson: "lesson",
  course: "course",
};

/** `lifecycleImpact.kinds.<key>` — shared by every screen that mounts the dialog. */
export function lifecycleImpactKindKey(kind: LifecycleImpactRowKind): string {
  return `lifecycleImpact.kinds.${KIND_KEYS[kind]}`;
}
