import { Inject, Injectable } from "@nestjs/common";
import {
  DOCTOR_GUEST_ROLE,
  IDP_CLIENT,
  type IdpClient,
  type IdpUser,
} from "./idp/idp.types.js";
import {
  needsMirrorWrite,
  UserMirrorService,
  type MirrorUpsert,
} from "./user-mirror.service.js";
import { AUTH_AUDIT, type AuthAuditLog } from "./session/auth-audit.types.js";

/** This many failed re-reads in a row mean the IdP is unreachable, not a user. */
const MAX_CONSECUTIVE_FAILED_READS = 5;

/**
 * Reconciliation sweep (EARS-19). The Zitadel Action webhook is the primary,
 * authoritative sync trigger; this sweep is the eventual-consistency backstop
 * that closes a webhook-miss divergence (ADR-0001 Consequences). The periodic
 * trigger is wired (#119): `ReconcileScheduler` registers a config-driven
 * `@nestjs/schedule` interval (`RECONCILE_SWEEP_INTERVAL_MS`) that calls
 * `sweep()`; a manual ops trigger exists as `pnpm --filter @ds/api
 * reconcile:sweep`.
 *
 * The sweep reconciles the full mirror depth (#753, design §11):
 *
 * - **The list only names candidates (#4757).** Reading a large directory takes
 *   minutes, and people confirm, register and leave meanwhile. A user whom the
 *   list shows out of step with the mirror is read again at the IdP, and only
 *   that answer decides the write; everybody else gets no write and no IdP call
 *   (#3330). A user whose re-read fails is left as is, never read as deleted:
 *   the pass goes on with the others and then rejects with the count of users
 *   left. Five failed re-reads in a row stop it at once.
 * - **Upsert + grant** every active Zitadel human user, ensuring the
 *   `doctor_guest` grant (identifier-less machine/service accounts are skipped —
 *   they are not `doctor_guest` candidates and the `users_email_or_phone` CHECK
 *   would fail the sweep closed).
 * - **Conflict resolution (Zitadel-wins).** Zitadel is the identity SoT, so the
 *   upsert overwrites the mirror's identity fields; `role`/`id`/`created_at`
 *   stay mirror-owned ({@link UserMirrorService.upsert}). A row somebody else
 *   writes during the pass is left to the next one
 *   ({@link UserMirrorService.upsertIfUnchanged}). When an upsert
 *   actually changes an identity field on an existing row, the sweep appends an
 *   `auth.reconcile.divergence` audit event naming only the changed field names
 *   (never the values — PII-minimal).
 * - **Soft-delete / deactivation.** A user Zitadel reports **inactive**, or one
 *   **absent** from the enumeration entirely (hard-deleted at the IdP), has its
 *   still-active mirror row soft-deleted (`deactivated_at = now()`); a
 *   deactivated user is not re-granted. Only a row active before the enumeration
 *   started can be absent from it: a later registration is new, not deleted
 *   (#4658). The row is never hard-deleted — the audit trail and FK'd
 *   consent/registration/session rows must survive.
 * - **Reactivation.** A soft-deleted user that reappears active in Zitadel is
 *   restored (its `deactivated_at` cleared) on the next upsert — symmetric
 *   convergence in both directions.
 *
 * `deactivated_at` is a projection flag, NOT an authz gate: authz stays
 * Zitadel-token-driven, and a Zitadel-deactivated user already cannot obtain
 * tokens. Hard-purge / GDPR erasure of soft-deleted rows is out of 003 scope.
 */
@Injectable()
export class ReconcileService {
  constructor(
    @Inject(IDP_CLIENT) private readonly idp: IdpClient,
    // Explicit `@Inject(UserMirrorService)`: under tsx/esbuild (the standalone
    // application-context boot the manual reconcile CLI uses, and the
    // endpoint-authz lint gate) the emitted `design:paramtypes` for a
    // type-inferred parameter following an `@Inject` one is unreliable, so the
    // mirror is named rather than inferred (the constraint documented in the
    // module README / auth.service.ts).
    @Inject(UserMirrorService) private readonly mirror: UserMirrorService,
    // The durable audit ledger (EARS-18), shared with the session layer via the
    // `AUTH_AUDIT` binding SessionModule exports — the divergence-event sink.
    @Inject(AUTH_AUDIT) private readonly audit: AuthAuditLog,
  ) {}

  /**
   * Reconcile the mirror against Zitadel. Returns how many active human users
   * the pass covered, written or already in step, and how many mirror rows it
   * soft-deleted (inactive at Zitadel or gone from it). Rejects when a user could
   * not be read again at the IdP, after the others are done.
   */
  async sweep(): Promise<{ reconciled: number; deactivated: number }> {
    // #4658: the absence candidates are the rows active BEFORE the enumeration
    // starts. A user exists at Zitadel before the mirror has a row, so each of
    // these was there to be enumerated. Read after the enumeration, the set also
    // holds everyone who registered during it or during the writes below (minutes
    // on a large directory), and the absent-row pass would soft-delete them.
    const activeBefore = await this.mirror.listActiveSubs();
    const idpUsers = await this.idp.listUsers();
    // #4439: one paged holder read per pass instead of one IdP write per user —
    // the write cost grew with the user population and kept the IdP saturated.
    // Read before any write so a failed read fails the pass, never a guess.
    const holders = new Set(
      (await this.idp.listProjectGrantsWithRoles([DOCTOR_GUEST_ROLE])).map(
        (holder) => holder.sub,
      ),
    );
    // #4757: read AFTER the list, so a confirmation that landed while the list
    // was being read is in these rows; and BEFORE the re-reads below, so a row
    // that still holds these values at its write is no newer than its re-read.
    const rows = await this.mirror.listIdentities();

    let reconciled = 0;
    let deactivated = 0;
    let failedReads = 0;
    let failedInARow = 0;
    let lastFailure = "";

    /** Bring one mirror row in step with the user as the IdP holds it now. */
    const reconcileOne = async (sub: string): Promise<void> => {
      let user: IdpUser | null;
      try {
        user = await this.idp.getUserOrThrow(sub);
      } catch (err) {
        failedReads += 1;
        failedInARow += 1;
        lastFailure = err instanceof Error ? err.message : String(err);
        if (failedInARow === MAX_CONSECUTIVE_FAILED_READS) {
          throw new Error(
            `stopped after ${failedInARow} failed user reads in a row at the IdP, ${failedReads} in all; last: ${lastFailure}`,
            { cause: err },
          );
        }
        return;
      }
      failedInARow = 0;
      if (!user?.active) {
        // Deactivated or hard-deleted in Zitadel (#753): never re-authorized.
        if (await this.mirror.softDelete(sub)) deactivated += 1;
        return;
      }
      if (!user.email && !user.phone) return;
      const { changedIdentityFields } = await this.mirror.upsertIfUnchanged(
        toMirror(user),
        rows.get(sub),
      );
      // Zitadel-wins divergence (#753): if the upsert overwrote an identity
      // field on an existing row, record it — names only, never values.
      if (changedIdentityFields.length > 0) {
        await this.audit.record({
          type: "ReconcileDivergence",
          sub,
          fields: changedIdentityFields,
        });
      }
      // #157: the sweep is the eventual-consistency backstop of the grant too, so
      // a user whose register/webhook grant never landed becomes authorized here
      // (the OIDC token's project-roles claim is the authz source the guard
      // reads). Only a missing grant is written (#4439).
      if (!holders.has(sub)) {
        await this.idp.grantProjectRole(sub, DOCTOR_GUEST_ROLE);
      }
      reconciled += 1;
    };

    for (const u of idpUsers) {
      // `idp.listUsers()` enumerates EVERY Zitadel user, including machine /
      // service accounts (e.g. the BFF's own service user) that have neither
      // email nor phone. The `users` mirror models human doctor identities
      // (design §5) and the DB enforces a `users_email_or_phone` CHECK
      // constraint — a machine account is not a `doctor_guest` candidate, so the
      // identifier-less rows are skipped (#119).
      if (!u.email && !u.phone) continue;
      const row = rows.get(u.sub);
      const inStep = u.active
        ? holders.has(u.sub) && !needsMirrorWrite(row, toMirror(u))
        : !row || row.deactivatedAt !== null;
      if (!inStep) await reconcileOne(u.sub);
      else if (u.active) reconciled += 1;
    }

    // Hard-deleted in Zitadel (#753): a still-active mirror row whose sub is
    // absent from the COMPLETE enumeration, machine accounts included.
    //
    // Guard: only run the absent-row pass on a NON-EMPTY enumeration. An empty
    // `listUsers()` result almost never means "Zitadel genuinely has zero
    // users" while the mirror holds rows — it is far more likely a failed or
    // blocked enumeration (the real adapter throws on a non-2xx, but this is
    // belt-and-braces).
    if (idpUsers.length > 0) {
      const enumeratedSubs = new Set(idpUsers.map((u) => u.sub));
      for (const sub of activeBefore) {
        if (!enumeratedSubs.has(sub)) await reconcileOne(sub);
      }
    }

    if (failedReads > 0) {
      throw new Error(
        `${failedReads} user(s) left as they were, their read at the IdP failed; the others are done (reconciled ${reconciled}, deactivated ${deactivated}); last: ${lastFailure}`,
      );
    }
    return { reconciled, deactivated };
  }
}

function toMirror(user: IdpUser): MirrorUpsert {
  return {
    zitadelSub: user.sub,
    email: user.email,
    phone: user.phone,
    emailVerified: user.emailVerified,
    phoneVerified: user.phoneVerified,
  };
}
