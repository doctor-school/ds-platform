import {
  slugifyTaxonomyTitle,
  SlugSchema,
  TAXONOMY_SLUG_ATTEMPT_LIMIT,
  taxonomySlugCandidate,
} from "@ds/schemas";
import { TaxonomyError } from "./taxonomy.errors.js";

export type TaxonomySlugKind =
  | "direction"
  | "project"
  | "partner"
  | "expert"
  | "event-kind"
  | "organisation-role"
  | "project-output-kind";

/**
 * 030-design §«Endpoints» — literal route segments beside a kind's
 * `/:idOrSlug` (`GET /v1/public/projects/scale`, `/v1/admin/projects/order`).
 * A base equal to one of them takes the kind prefix, so no row can own it.
 */
const RESERVED_SLUGS: Partial<Record<TaxonomySlugKind, readonly string[]>> = {
  project: ["scale", "order"],
  // `GET /v1/public/organisations/count` (032-design slice 2 «Addresses»).
  partner: ["count"],
};

/** Derive a valid base while keeping even non-transliterable input authorable. */
export function taxonomySlugBase(
  authoredIdentity: string,
  kind: TaxonomySlugKind,
): string {
  const generated = slugifyTaxonomyTitle(authoredIdentity);
  if (!generated) return kind;
  if (RESERVED_SLUGS[kind]?.includes(generated)) return `${kind}-${generated}`;
  if (SlugSchema.safeParse(generated).success) return generated;

  // Slugification already guarantees grammar and length, so only the UUID
  // namespace can fail. The kind prefix makes route resolution unambiguous;
  // slugifying again preserves the shared 80-character ceiling.
  return SlugSchema.parse(slugifyTaxonomyTitle(`${kind}-${generated}`));
}

/** Allocate the first retained-row-safe candidate in `base`, `base-2`, ... order. */
export async function allocateTaxonomySlug(
  base: string,
  kind: TaxonomySlugKind,
  isTaken: (candidate: string) => Promise<boolean>,
): Promise<string> {
  for (let attempt = 1; attempt <= TAXONOMY_SLUG_ATTEMPT_LIMIT; attempt += 1) {
    const candidate = taxonomySlugCandidate(base, attempt);
    if (!(await isTaken(candidate))) return candidate;
  }
  throw new TaxonomyError(
    "SLUG_CONFLICT",
    `the system could not allocate a ${kind} page address from the retained collision sequence`,
  );
}
