import type { Organisation } from "@ds/db";

import type { AuditedTransaction } from "../audit/audit-context.tx.js";
import type { OrganisationsRepository } from "./organisations.repository.js";
import { TaxonomyError } from "./taxonomy.errors.js";

// 032 EARS-6 — the one rule by which an organisation is published: the admin
// command (`organisations.service.ts`) and `old-platform:publish` both go
// through it.

/** The one publish requirement: an active role among the ones it holds. */
export const holdsActiveRole = (
  roles: readonly { readonly status: "active" | "retired" }[],
): boolean => roles.some((role) => role.status === "active");

/**
 * A published organisation holds at least one active role: `roleIds` when the
 * edit replaces the set, the roles it holds otherwise. `locked` reads them FOR
 * SHARE, so none is retired under this transaction.
 */
export async function assertHoldsActiveRole(
  repo: OrganisationsRepository,
  tx: Parameters<OrganisationsRepository["lockRoles"]>[0],
  organisationId: string,
  roleIds: readonly string[] | undefined,
  locked = false,
): Promise<void> {
  const ids = roleIds ?? (await repo.heldRoleIds(tx, organisationId));
  const roles = locked
    ? await repo.lockRoles(tx, ids)
    : await repo.readRoles(tx, ids);
  if (holdsActiveRole(roles)) return;
  throw new TaxonomyError(
    "PUBLISH_REQUIREMENTS_NOT_MET",
    "a published organisation requires an active role",
    [
      {
        path: "roleIds",
        message: "a published organisation requires an active role",
      },
    ],
  );
}

/**
 * `draft → published`, with `first_published_at` stamped ONCE (LD-3).
 *
 * The one requirement is an active role: `title` is NOT NULL, and §5.2 declares
 * both `logoUrl` and `websiteUrl` nullable, so nothing else makes the public
 * projection incomplete.
 *
 * Lock order (032-design «Data model»): the organisation row, then the roles
 * it holds, FOR SHARE. A role retire takes the role row and then looks for
 * holders, so the two never leave a published organisation with only retired
 * roles.
 */
export async function publishOrganisation(
  repo: OrganisationsRepository,
  tx: AuditedTransaction,
  input: {
    readonly id: string;
    readonly expectedVersion: number;
    /** The first publication date of an organisation that has none; now when left out. */
    readonly at?: Date;
  },
): Promise<Organisation> {
  const locked = await repo.lockById(tx, input.id);
  if (!locked) throw new TaxonomyError("RESOURCE_NOT_FOUND");
  if (locked.version !== input.expectedVersion) {
    throw new TaxonomyError(
      "PRECONDITION_FAILED",
      "the organisation changed since it was read; reload and retry",
    );
  }
  if (locked.status !== "draft") {
    throw new TaxonomyError(
      "INVALID_TRANSITION",
      locked.status === "published"
        ? "this partner is already published"
        : "this partner is retired; restore it before publishing it again",
    );
  }
  await assertHoldsActiveRole(repo, tx, input.id, undefined, true);

  const moved = await repo.transitionVersioned(
    tx,
    input.id,
    input.expectedVersion,
    {
      status: "published",
      deletedAt: null,
      // Set ONCE and never re-stamped: a republished partner keeps the date
      // it first became public, which is what pins its slug (LD-3).
      ...(locked.firstPublishedAt
        ? {}
        : { firstPublishedAt: input.at ?? new Date() }),
    },
  );
  if (!moved) {
    throw new TaxonomyError(
      "PRECONDITION_FAILED",
      "the organisation changed since it was read; reload and retry",
    );
  }
  return moved;
}
