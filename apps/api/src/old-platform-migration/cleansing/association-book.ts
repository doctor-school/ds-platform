import { ASSOCIATIONS } from "@ds/db/seed/associations";

import { domainKey, type ReferenceCandidate } from "./reference-level.js";

/** An organisation of the kind «professional association», not retired. */
export interface AssociationOrganisation extends ReferenceCandidate {
  readonly slug: string;
}

/**
 * #4608 ADR-0016 design §2.20 — the association book: the organisations by the
 * key of their title and, where one is an entry of the starting list (the same
 * slug or a title of the same key), by the keys of the
 * entry's title and aliases. So the aliases still work after an editor renames
 * the organisation. Organisations that share the title share its aliases, so
 * all of those names are ambiguous.
 */
export function associationsByKey(
  organisations: readonly AssociationOrganisation[],
): ReadonlyMap<string, readonly ReferenceCandidate[]> {
  const byKey = new Map<string, Map<string, ReferenceCandidate>>();
  const keyOf = (name: string) => domainKey("association", name).key;
  const add = (name: string, o: ReferenceCandidate) => {
    const key = keyOf(name);
    const found = byKey.get(key) ?? new Map<string, ReferenceCandidate>();
    byKey.set(key, found.set(o.id, o));
  };
  const titled = organisations.map((o) => ({ o, titleKey: keyOf(o.title) }));
  for (const { o } of titled) add(o.title, o);
  for (const { slug, title, aliases } of ASSOCIATIONS) {
    const entryKey = keyOf(title);
    for (const { o, titleKey } of titled)
      if (o.slug === slug || titleKey === entryKey)
        for (const name of [title, ...aliases]) add(name, o);
  }
  return new Map([...byKey].map(([key, found]) => [key, [...found.values()]]));
}
