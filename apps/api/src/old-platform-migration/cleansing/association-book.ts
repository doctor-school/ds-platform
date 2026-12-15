import { ASSOCIATIONS } from "@ds/db/seed/associations";

import { domainKey, type ReferenceCandidate } from "./reference-level.js";

/** An organisation of the kind «professional association», not retired. */
export interface AssociationOrganisation extends ReferenceCandidate {
  readonly slug: string;
}

/**
 * #4608 ADR-0016 design §2.20 — the association book: the organisations by the
 * key of their title and, where one is an entry of the starting list (the same
 * slug, else the same title in any case: the loader's rule), by the keys of the
 * entry's title and aliases. So the aliases still work after an editor renames
 * the organisation.
 */
export function associationsByKey(
  organisations: readonly AssociationOrganisation[],
): ReadonlyMap<string, readonly ReferenceCandidate[]> {
  const byKey = new Map<string, Map<string, ReferenceCandidate>>();
  const add = (name: string, o: ReferenceCandidate) => {
    const { key } = domainKey("association", name);
    const found = byKey.get(key) ?? new Map<string, ReferenceCandidate>();
    byKey.set(key, found.set(o.id, o));
  };
  const fold = (title: string) => title.trim().toLowerCase();
  for (const o of organisations) add(o.title, o);
  for (const { slug, title, aliases } of ASSOCIATIONS) {
    const own =
      organisations.find((o) => o.slug === slug) ??
      organisations.find((o) => fold(o.title) === fold(title));
    if (own !== undefined)
      for (const name of [title, ...aliases]) add(name, own);
  }
  return new Map([...byKey].map(([key, found]) => [key, [...found.values()]]));
}
