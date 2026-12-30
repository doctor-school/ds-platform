import { expertDisplayName } from "@ds/schemas";

import type { AuditedTransaction } from "../audit/audit-context.tx.js";
import type { ExpertsRepository } from "../taxonomy/experts.repository.js";
import {
  allocateTaxonomySlug,
  taxonomySlugBase,
} from "../taxonomy/taxonomy-slug.js";

/** A draft expert an import makes: a name, a free address, and what the source says. */
export async function insertDraftExpert(
  experts: ExpertsRepository,
  tx: AuditedTransaction,
  draft: {
    readonly id?: string;
    readonly familyName: string;
    readonly givenName: string;
    readonly patronymic: string | null;
    readonly userId: string | null;
    readonly credentials: string | null;
    readonly createdAt: Date | null;
    readonly updatedAt: Date | null;
  },
) {
  const { createdAt, updatedAt, ...values } = draft;
  const base = taxonomySlugBase(expertDisplayName(draft)!, "expert");
  await experts.lockSlugSequence(tx, base);
  const slug = await allocateTaxonomySlug(base, "expert", (candidate) =>
    experts.slugTaken(tx, candidate),
  );
  return experts.insert(tx, {
    slug,
    ...values,
    professionalRole: null,
    affiliation: null,
    bio: null,
    photoFileId: null,
    ...(createdAt === null ? {} : { createdAt }),
    ...(updatedAt === null ? {} : { updatedAt }),
  });
}
