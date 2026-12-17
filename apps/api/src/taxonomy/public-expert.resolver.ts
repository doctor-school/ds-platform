import { Inject, Injectable } from "@nestjs/common";
import type { Expert } from "@ds/db";
import { CANONICAL_UUID_REGEX } from "@ds/schemas";
import { ExpertsRepository } from "./experts.repository.js";
import { TaxonomyError } from "./taxonomy.errors.js";

/**
 * 031 EARS-1 — the ONE eligibility check in front of every public read of one
 * expert (`/v1/public/experts/{slug}`, its broadcasts and its projects). Every
 * refusal is the same `RESOURCE_NOT_FOUND`, so no read tells a hidden person
 * from one who never existed. Exported to the events module, which owns the
 * broadcasts read.
 */
@Injectable()
export class PublicExpertResolver {
  constructor(
    // Explicit @Inject token — the root-level authz gate boots this graph under
    // `tsx`, which emits no `design:paramtypes`.
    @Inject(ExpertsRepository) private readonly experts: ExpertsRepository,
  ) {}

  /** The expert behind a §5.2 public key: a canonical UUID is an id, anything else a slug. */
  async resolve(idOrSlug: string): Promise<Expert> {
    const expert = await this.experts.findPublic(
      CANONICAL_UUID_REGEX.test(idOrSlug)
        ? { id: idOrSlug }
        : { slug: idOrSlug },
    );
    if (!expert) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    return expert;
  }
}
