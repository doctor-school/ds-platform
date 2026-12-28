import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { users, type DrizzleHandle } from "@ds/db";
import { eq } from "drizzle-orm";

import {
  withRequestAuditContext,
  type AuditedTransaction,
} from "../audit/audit-context.tx.js";
import { isUniqueViolation } from "../database/unique-violation.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { GENERIC_FAILURE, GENERIC_UNAVAILABLE } from "./auth.service.js";
import {
  DOCTOR_GUEST_ROLE,
  IDP_CLIENT,
  IdpInvalidArgumentError,
  IdpUnavailableError,
  type IdpClient,
} from "./idp/idp.types.js";
import { AUTH_AUDIT, type AuthAuditLog } from "./session/auth-audit.types.js";
import { describeSyncFailure } from "./sync-failure.js";

/**
 * 044 EARS-4 — what the congress intake hands
 * {@link PasswordlessAccounts.createPasswordlessAccount}.
 *
 * The names are the SUBMITTED ones (they reach the IdP profile and the `users`
 * display name), and `consent` is what the caller is about to write inside the
 * account transaction — passed in so the terminal ledger row can name it without
 * this method knowing which surface's purposes exist.
 *
 * The names are optional (043 EARS-5, 043-design §2): the old-platform import
 * creates accounts for people the export may know by e-mail only. Without BOTH
 * names the IdP gets no submitted profile, so the adapter's no-name placeholder
 * profile — the one 003 `register` uses — applies, and with neither name the
 * `users` display name stays empty (null), as after `register`. 044 always
 * passes both, so its accounts are unchanged.
 */
export interface PasswordlessAccountInput {
  email: string;
  surname?: string | undefined;
  firstName?: string | undefined;
  consent: readonly { purpose: string; version: string }[];
}

/**
 * The `users.display_name` a passwordless create writes: the submitted
 * `surname firstName` (044 EARS-4); null when no name was submitted at all.
 */
function passwordlessDisplayName(
  input: PasswordlessAccountInput,
): string | null {
  if (input.surname === undefined && input.firstName === undefined) return null;
  return `${input.surname ?? ""} ${input.firstName ?? ""}`.trim();
}

/**
 * The outcome of a passwordless create.
 *
 * `userId` is always the id of the `users` mirror row the caller's writes were
 * attached to — on BOTH paths, because the caller's callback runs on both and
 * needs an id to write against. `alreadyExisted` says only which of the two
 * happened; a caller that treats the two alike (044 EARS-7 does, deliberately)
 * never has to read it.
 */
export interface PasswordlessAccountCreation {
  sub: string;
  userId: string;
  alreadyExisted: boolean;
}

/**
 * The one path to a credential-less account: the congress sign-up (044) and the
 * old-platform people import (#4490). A service of its own because the import
 * runs outside the API process and needs these three dependencies only.
 */
@Injectable()
export class PasswordlessAccounts {
  private readonly logger = new Logger(PasswordlessAccounts.name);

  constructor(
    @Inject(IDP_CLIENT) private readonly idp: IdpClient,
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
    @Inject(AUTH_AUDIT) private readonly audit: AuthAuditLog,
  ) {}

  /**
   * 044 EARS-4 — create a CREDENTIAL-LESS account for a surface that collected a
   * name and a consent but never a password: the public congress sign-up.
   *
   * A sibling of `AuthService.register`, not a flag on it. The two share four
   * mechanisms (the IdP create with its error mapping, the audited mirror
   * transaction, the project-role grant, the terminal ledger row) but differ in
   * three ways that are each a product decision rather than a branch condition:
   *
   *  • **no credential** — the participant never chose one, so the IdP user is
   *    created with `credential: "none"` and the account signs in through the
   *    code-based flows only. Generating a password nobody knows would be a
   *    credential in the ledger's eyes and a support burden in the user's.
   *  • **no verification mail** — the congress surface owns its own
   *    confirmation (slice 4, #2304–#2306); sending 003's «verify your email»
   *    code to someone who registered for a congress is a message about a
   *    platform they did not knowingly join.
   *  • **no platform consents** — the medical-worker declaration is neither
   *    recorded nor demanded here (EARS-10). The ONLY consent is the one the
   *    caller passes, and the caller writes it itself, inside this method's
   *    transaction.
   *
   * `writeWithinAccountTransaction` is the seam that keeps 044's cascade atomic:
   * the caller's registration and consent rows are written against the SAME
   * transaction as the `users` mirror, so a mid-write failure leaves no account
   * without its registration and no registration without its consent. A caller
   * that wrote them afterwards would have two transactions and a window in which
   * a PD-bearing row exists with no consent beside it.
   *
   * 044 EARS-6 — when the IdP already knows the address, the account is
   * FOUND rather than created and the callback runs against it just the same,
   * inside the same audited transaction. What is deliberately NOT done on that
   * path is any write to the existing profile: no display name, no phone, no
   * role, not even an `updated_at` touch. A congress form is a submission about
   * an event, not a correction of the doctor's platform identity, and a surname
   * typed by whoever filled the form must never silently overwrite the one the
   * account already carries.
   *
   * The found path is IdP-FIRST, exactly like the created one: the create call
   * is what reports the address as known, so the two paths share one lookup and
   * there is no second, differently-keyed «does this email exist?» read to drift
   * from it. The mirror is then resolved by `zitadel_sub` — the IdP's identity,
   * not the submitted email — and INSERTED when it is missing, which is the
   * IdP↔mirror divergence the EARS-19 sweep also heals; without that insert a
   * diverged account could never sign up at all.
   *
   * Neither the project-role grant nor the terminal ledger row runs on the found
   * path: the account already holds its roles, and nothing was registered, so a
   * second `Registered` entry would make the ledger's «accounts created» answer
   * wrong. The latency difference that leaves between the two paths is closed by
   * the caller's route-specific timing floor (044 EARS-7), not by doing
   * pointless work here.
   */
  async createPasswordlessAccount(
    input: PasswordlessAccountInput,
    // The third argument is the account path this call took, handed to the
    // callback because it is a fact the caller may need to STORE and not merely
    // react to: 044 records it on the registration row so a later resubmission
    // still knows which confirmation paragraph this participant is owed (044
    // EARS-12). It is additive — a callback that ignores it is unchanged.
    writeWithinAccountTransaction: (
      tx: AuditedTransaction,
      userId: string,
      alreadyExisted: boolean,
    ) => Promise<void>,
  ): Promise<PasswordlessAccountCreation> {
    let created;
    try {
      created = await this.idp.createUser({
        email: input.email,
        credential: "none",
        // Both names or none: the IdP requires a non-empty given AND family
        // name, so a half-known name falls back to the placeholder profile.
        ...(input.firstName && input.surname
          ? {
              profile: {
                givenName: input.firstName,
                familyName: input.surname,
              },
            }
          : {}),
      });
    } catch (err) {
      // Same mapping as `register` (#202): a deterministic IdP 4xx is a generic
      // 4xx, never a bare 500 and never an existence oracle; a 5xx/network fault
      // is an honest 503. `IdpPasswordPolicyError` is unreachable on this path —
      // there is no password to reject — so it is deliberately not mapped here.
      // The cause (an HTTP status, no submitted value) is for the people import;
      // it is never part of a response. Without `description` the options object
      // would drop `error` from the body.
      if (err instanceof IdpInvalidArgumentError) {
        throw new BadRequestException(GENERIC_FAILURE, {
          cause: err,
          description: "Bad Request",
        });
      }
      if (err instanceof IdpUnavailableError) {
        throw new ServiceUnavailableException(GENERIC_UNAVAILABLE);
      }
      throw err;
    }

    if (created.alreadyExisted) {
      // The IdP knows the address but could not say WHICH subject holds it
      // ({@link CreatedUser.sub} is empty only in that fail-closed case). There
      // is nothing to attach to: a mirror lookup keyed on "" finds nothing and
      // an insert keyed on "" would mint a phantom account. Answer the SAME
      // generic 503 the unreachable-IdP path answers, so the status stays
      // symmetric with the created path and never becomes the "does this
      // address exist?" oracle 044 EARS-7 closes.
      if (created.sub === "") {
        this.logger.error(
          "idp reported an existing identifier without a resolvable subject",
        );
        throw new ServiceUnavailableException(GENERIC_UNAVAILABLE);
      }
      const userId = await this.attachToExistingAccount(
        created.sub,
        input,
        writeWithinAccountTransaction,
      );
      return { sub: created.sub, userId, alreadyExisted: true };
    }

    let userId: string;
    try {
      userId = await withRequestAuditContext(this.db, async (tx) => {
        const [row] = await tx
          .insert(users)
          .values({
            zitadelSub: created.sub,
            email: input.email,
            // The default platform role, exactly as `register` writes it: a
            // congress participant is a guest until a doctor flow says otherwise.
            role: "doctor_guest",
            // 044 EARS-4 — the display name from the SUBMITTED surname and first
            // name, which is the only truthful display value this surface holds.
            // `users.phone` is deliberately NOT written: the contact phone is an
            // answer to the congress form, not a platform identifier, and writing
            // it would claim a verified secondary identifier nobody verified.
            displayName: passwordlessDisplayName(input),
          })
          .onConflictDoUpdate({
            target: users.zitadelSub,
            set: { updatedAt: new Date() },
          })
          .returning({ id: users.id });

        if (!row) throw new Error("mirror upsert returned no row");

        await writeWithinAccountTransaction(tx, row.id, false);
        return row.id;
      });
    } catch (err) {
      // Mirror↔IdP divergence, mapped exactly as `register` maps it: the
      // conflict target is `zitadel_sub`, so an email collision under a
      // different sub is not absorbed and must not surface as a distinguishable
      // 500. The EARS-19 account sync does not heal an email collision.
      if (isUniqueViolation(err)) {
        throw new BadRequestException(GENERIC_FAILURE);
      }
      throw err;
    }

    await this.completePasswordlessAccount(created.sub, input.consent);

    return { sub: created.sub, userId, alreadyExisted: false };
  }

  /**
   * The last two steps of a passwordless create, after the mirror transaction:
   * the project-role grant and the one `Registered` ledger row. Separate
   * because a process killed between the two commits leaves an account without
   * them, and the old-platform import (#4490) completes such an account on its
   * next run. The grant is idempotent; the ledger row is not, so the caller
   * completes only an account that has no `auth.register` row.
   */
  async completePasswordlessAccount(
    sub: string,
    consent: PasswordlessAccountInput["consent"],
  ): Promise<void> {
    // #157, as `register`: the OIDC project-roles claim is the authz authority,
    // and the `users.role` mirror is only its projection. Awaited and not
    // swallowed — without the grant the account is 403 on every protected route.
    await this.idp.grantProjectRole(sub, DOCTOR_GUEST_ROLE);

    // One terminal ledger row for the created account, reusing 003's `Registered`
    // event rather than minting a 044-specific type: what happened IS a
    // registration of an account, and a parallel event type would split the
    // "accounts created" ledger question in two. The consent versions the caller
    // captured ride in the metadata, the same way `register` carries its own.
    await this.audit.record({
      type: "Registered",
      sub,
      channel: "email",
      consent: consent.map((c) => ({
        purpose: c.purpose,
        version: c.version,
      })),
    });
  }

  /**
   * 044 EARS-6 — run the caller's writes against an account the IdP already has.
   *
   * The mirror row is READ, never updated: the whole point of EARS-6 is that
   * every profile field is byte-identical before and after, so this method holds
   * no `onConflictDoUpdate`, no `updatedAt` touch and no field assignment on an
   * existing row. The only INSERT it may do is the missing mirror of a diverged
   * account, and that row is written exactly as the created path writes it —
   * with the submitted display name, because for a row that does not exist yet
   * the submitted names are the only truthful value there is.
   *
   * The unique-violation mapping is the created path's, for the same reason: the
   * mirror insert conflicts on `zitadel_sub`, so an email collision under a
   * different sub is not absorbed and must not surface as a distinguishable 500.
   */
  private async attachToExistingAccount(
    sub: string,
    input: PasswordlessAccountInput,
    writeWithinAccountTransaction: (
      tx: AuditedTransaction,
      userId: string,
      alreadyExisted: boolean,
    ) => Promise<void>,
  ): Promise<string> {
    try {
      return await withRequestAuditContext(this.db, async (tx) => {
        const [mirror] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.zitadelSub, sub))
          .limit(1);

        if (mirror) {
          await writeWithinAccountTransaction(tx, mirror.id, true);
          return mirror.id;
        }

        // IdP↔mirror divergence: the IdP knows the address, the mirror does not.
        // Insert the missing row rather than refuse — refusing would make the
        // congress intake permanently unavailable to exactly the accounts the
        // EARS-19 reconciliation sweep exists to heal. The row says whether the
        // e-mail is confirmed as the sweep's row would: the sync never writes a
        // confirmation on a row that exists (003 EARS-41).
        const emailVerified = await this.emailStateAtIdp(sub);
        const [row] = await tx
          .insert(users)
          .values({
            zitadelSub: sub,
            email: input.email,
            emailVerified,
            role: "doctor_guest",
            displayName: passwordlessDisplayName(input),
          })
          .returning({ id: users.id });

        if (!row) throw new Error("mirror insert returned no row");

        // `true`: the IdP already held this address, so the intake did NOT
        // create the account. The mirror row being missing is a 003 divergence
        // this method heals in passing, not a fresh account.
        await writeWithinAccountTransaction(tx, row.id, true);
        return row.id;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new BadRequestException(GENERIC_FAILURE);
      }
      throw err;
    }
  }

  /**
   * Whether the IdP holds the e-mail of `sub` confirmed. A state that cannot be
   * read is the 503 of an unreachable IdP: the row is written once and the sync
   * would not correct a guess (003 EARS-19).
   */
  private async emailStateAtIdp(sub: string): Promise<boolean> {
    let failure = "no such user";
    try {
      const user = await this.idp.getUserOrThrow(sub);
      if (user) return user.emailVerified;
    } catch (err) {
      failure = describeSyncFailure(err);
    }
    this.logger.error(
      `003 EARS-19: the e-mail state of Zitadel user ${sub} could not be read; no row was written: ${failure}`,
    );
    throw new ServiceUnavailableException(GENERIC_UNAVAILABLE);
  }
}
