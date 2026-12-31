import type { Expert } from "@ds/db";
import type { UpdateExpertRequest } from "@ds/schemas";

import type { AuditedTransaction } from "../audit/audit-context.tx.js";
import type {
  ExpertEventSlot,
  ExpertsRepository,
} from "./experts.repository.js";
import { TaxonomyError } from "./taxonomy.errors.js";

// 012 EARS-5 — the one rule by which an expert is published: the admin command
// (`experts.service.ts`) and `old-platform:publish` both go through it.

/** The fields the publish matrix asks for. */
export type ExpertPublishFields = Pick<
  Expert,
  "familyName" | "givenName" | "professionalRole" | "credentials"
>;

/**
 * What a published expert would still lack after the patch (EARS-5, the §2.2
 * publish matrix): a family name, a given name, and at least one of the
 * professional role and the credentials. Affiliation, bio and photo are
 * optional. The either-or requirement is ONE gap, so it is one blocker, at
 * `professionalRole` — the first of the two fields on the form. Publish and
 * the PATCH of a published expert share this rule.
 *
 * An empty value is null here: the request schemas trim and refuse a blank
 * string. The column CHECKs refuse only the zero-length string, so text of
 * spaces can come from direct SQL alone, and this rule would count it as filled.
 */
export function publishRequirementBlockers(
  current: ExpertPublishFields,
  patch: UpdateExpertRequest = {},
): { path: keyof ExpertPublishFields; message: string }[] {
  const filled = (field: keyof ExpertPublishFields) =>
    (patch[field] === undefined ? current[field] : patch[field]) != null;
  const blockers: { path: keyof ExpertPublishFields; message: string }[] = [];
  if (!filled("familyName")) {
    blockers.push({
      path: "familyName",
      message: "a published expert requires a family name",
    });
  }
  if (!filled("givenName")) {
    blockers.push({
      path: "givenName",
      message: "a published expert requires a given name",
    });
  }
  if (!filled("professionalRole") && !filled("credentials")) {
    blockers.push({
      path: "professionalRole",
      message: "a published expert requires a professional role or credentials",
    });
  }
  return blockers;
}

/**
 * `draft → published`, which is a change to the SPEAKER PROJECTION of every
 * event this expert is linked to (012-design §4), not just to one row.
 *
 * An active `event_experts` link is invisible while its expert is a draft:
 * `eligibleExpertLinks` filters on `experts.status = 'published'`. Publishing
 * therefore makes every one of this expert's slots appear at once. Since the
 * EARS-24 cutover (#1607) `event_experts` is the ONLY speaker source, and two
 * active links can never share a position (the partial unique index
 * `event_experts_event_position_active_uniq` forbids it regardless of anyone's
 * publication state), so publication itself can no longer double-book a
 * position.
 *
 * Lock order is the §3.1 one: the expert, then its events by ascending id —
 * the order every `event_experts` write takes, so the two queue instead of
 * deadlocking (#4737). A link set that moved between the discovery and the
 * locks is a 412, never a late event lock.
 */
export async function publishExpert(
  repo: ExpertsRepository,
  tx: AuditedTransaction,
  input: {
    readonly id: string;
    readonly expectedVersion: number;
    /** The first publication date of an expert that has none; now when left out. */
    readonly at?: Date;
  },
): Promise<Expert> {
  // 1. Discover the affected events BEFORE any lock.
  const discovered = await repo.activeEventSlots(tx, input.id);
  // 2. Lock the expert.
  const locked = await repo.lockById(tx, input.id);
  if (!locked) throw new TaxonomyError("RESOURCE_NOT_FOUND");
  // 3. Then the events, ascending stable id (the repository owns the ordering).
  await repo.lockEvents(
    tx,
    discovered.map((slot) => slot.eventId),
  );
  if (locked.version !== input.expectedVersion) {
    throw new TaxonomyError(
      "PRECONDITION_FAILED",
      "the expert changed since it was read; reload and retry",
    );
  }
  // §2.4: a person who asked to be taken off the site is never republished —
  // checked before the transition rule, because "removed" is the stronger
  // statement and must not be reported as a mere lifecycle mismatch.
  if (locked.contentRemovedAt !== null) {
    throw new TaxonomyError(
      "CONTENT_REMOVED",
      "this expert record was editorially removed and cannot be published",
    );
  }
  if (locked.status !== "draft") {
    throw new TaxonomyError(
      "INVALID_TRANSITION",
      locked.status === "published"
        ? "this expert is already published"
        : "this expert is retired; restore it before publishing it again",
    );
  }

  // 4. Re-run the discovery under the locks: a link added, retired or
  //    re-positioned since step 1 means this publish was decided against a
  //    projection the operator never saw.
  const confirmed = await repo.activeEventSlots(tx, input.id);
  if (!sameSlotSet(discovered, confirmed)) {
    throw new TaxonomyError(
      "PRECONDITION_FAILED",
      "this expert's event links changed while the publish was being decided; reload and retry",
    );
  }

  const blockers = publishRequirementBlockers(locked);
  if (blockers.length > 0) {
    throw new TaxonomyError(
      "PUBLISH_REQUIREMENTS_NOT_MET",
      "this expert is not complete enough to publish",
      blockers,
    );
  }

  const moved = await repo.transitionVersioned(
    tx,
    input.id,
    input.expectedVersion,
    {
      status: "published",
      deletedAt: null,
      // Set ONCE and never re-stamped: a republished expert keeps the date
      // it first became public, which is what pins its slug (LD-3).
      ...(locked.firstPublishedAt
        ? {}
        : { firstPublishedAt: input.at ?? new Date() }),
    },
  );
  if (!moved) {
    throw new TaxonomyError(
      "PRECONDITION_FAILED",
      "the expert changed since it was read; reload and retry",
    );
  }
  return moved;
}

/** Two slot sets are the same when every (link, event, position) triple matches. */
function sameSlotSet(
  a: readonly ExpertEventSlot[],
  b: readonly ExpertEventSlot[],
): boolean {
  if (a.length !== b.length) return false;
  // Both reads come back in the SAME repository-fixed order, so a positional
  // comparison is exact — no re-sorting that could hide a reordering.
  return a.every((slot, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      slot.linkId === other.linkId &&
      slot.eventId === other.eventId &&
      slot.position === other.position
    );
  });
}
