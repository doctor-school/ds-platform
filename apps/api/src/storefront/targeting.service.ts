import { Inject, Injectable } from "@nestjs/common";
import type { TargetingSet } from "@ds/schemas";
import { TARGETING_GENERAL_FALLBACK_STATEMENT_RU } from "@ds/schemas";
import { SpecialtiesService } from "./specialties.service.js";
import {
  TargetingRepository,
  type TargetingLinkedSpecialtyRow,
} from "./targeting.repository.js";

/**
 * Resolve EARS-8's `TargetingSet` from a chosen closed-book specialty. Choice
 * ownership stays with `SpecialtyChoiceService`; callers hand this resolver the
 * remembered reference, and it resolves membership plus the current managed
 * traversal on every read.
 */
@Injectable()
export class TargetingService {
  constructor(
    @Inject(SpecialtiesService)
    private readonly specialties: SpecialtiesService,
    @Inject(TargetingRepository)
    private readonly targeting: TargetingRepository,
  ) {}

  /**
   * 018 EARS-8 — the specialties adjacent to a resolved one: those the managed
   * links tie to its adjacent directions, itself and «Другое» left out. One row
   * per link, so a caller can still tell through which direction. The adjacent
   * areas of a feed and the «Моя и смежные» scope (019 EARS-3) both ask here.
   */
  async adjacentSpecialties(
    set: TargetingSet,
  ): Promise<TargetingLinkedSpecialtyRow[]> {
    const rows = await this.targeting.findLinkedSpecialties(
      set.adjacentDirections.map((direction) => direction.id),
    );
    return rows.filter((row) => row.id !== set.primary.id && !row.isOther);
  }

  async resolve(specialtyReference: string): Promise<TargetingSet> {
    const primary = await this.specialties.resolveMember(specialtyReference);

    if (primary.isOther) {
      return {
        primary,
        mode: "general",
        statement: TARGETING_GENERAL_FALLBACK_STATEMENT_RU,
        directions: [],
        adjacentDirections: [],
      };
    }

    const ownRows = await this.targeting.findOwnDirections(primary.id);
    const ownIds = new Set(ownRows.map((row) => row.id));
    const adjacentRows = await this.targeting.findAdjacentDirections([
      ...ownIds,
    ]);

    const adjacentDirections: TargetingSet["adjacentDirections"] = [];
    const admittedAdjacentIds = new Set<string>();
    for (const row of adjacentRows) {
      if (ownIds.has(row.id) || admittedAdjacentIds.has(row.id)) continue;
      admittedAdjacentIds.add(row.id);
      adjacentDirections.push({
        id: row.id,
        slug: row.slug,
        title: row.title,
        role: "adjacent",
        kind: row.kind,
        weight: row.weight,
      });
    }

    return {
      primary,
      mode: "targeted",
      statement: null,
      directions: ownRows.map((row) => ({ ...row, role: "own" as const })),
      adjacentDirections,
    };
  }
}
