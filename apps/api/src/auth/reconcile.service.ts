import { Inject, Injectable, Logger } from "@nestjs/common";
import { isUniqueViolation } from "../database/unique-violation.js";
import {
  DOCTOR_GUEST_ROLE,
  IDP_CLIENT,
  type IdpClient,
  type IdpUser,
  type IdpUserChange,
} from "./idp/idp.types.js";
import {
  needsMirrorWrite,
  UserMirrorService,
  type MirrorIdentity,
  type MirrorUpsert,
} from "./user-mirror.service.js";
import {
  RECONCILE_STATE_STORE,
  type ReconcileStateStore,
} from "./reconcile-state.store.js";
import { describeSyncFailure } from "./sync-failure.js";
import { AUTH_AUDIT, type AuthAuditLog } from "./session/auth-audit.types.js";

/** This many users failing in a row mean the IdP or the database is down. */
const MAX_FAILED_IN_A_ROW = 5;

/** The widest change-log read: past about an hour Zitadel answers in minutes. */
const WINDOW_MS = 5 * 60_000;

/**
 * Each pass reads this far behind the bookmark again: an event is dated when its
 * transaction starts, and Zitadel's user search can trail the event log.
 */
const OVERLAP_MS = 2 * 60_000;

/**
 * The newest changes wait for the next pass, so that a registration commits its
 * own row (display name, consent) before the pass would create a bare one.
 */
const SETTLE_MS = 10_000;

/** Users compared at a time, and grant reads in flight, in the change pass. */
const USERS_PER_READ = 100;
const GRANT_READS_IN_FLIGHT = 10;

const DAY_MS = 24 * 60 * 60_000;

/** One pass over the mirror: what it compares with, and what it did. */
interface Pass {
  /** The mirror rows as read before any re-read of this pass (#4757). */
  rows: Map<string, MirrorIdentity>;
  /** Who holds the `doctor_guest` grant. */
  holders: Set<string>;
  /** Whether "no such user" at the IdP may be read as a deletion. */
  mayBeDeleted: (sub: string) => boolean;
  reconciled: number;
  deactivated: number;
  failedReads: number;
  lastFailedRead: string;
  /** Users in a row whose read or write failed. */
  failedInARow: number;
}

const newPass = (
  from: Pick<Pass, "rows" | "holders" | "mayBeDeleted">,
): Pass => ({
  ...from,
  reconciled: 0,
  deactivated: 0,
  failedReads: 0,
  lastFailedRead: "",
  failedInARow: 0,
});

/**
 * Keeps the `users` mirror in step with Zitadel (003 EARS-19, design §11
 * "Reconciliation depth"): {@link followChanges} applies what Zitadel's event
 * log names since the bookmark, {@link sweep} compares the whole directory.
 *
 * Both only pick candidates; {@link bringInStep} reads a candidate again at the
 * IdP and that answer decides the write (#4757). A user already in step gets no
 * write (#3330). `deactivated_at` is a projection flag, not an authz gate.
 */
@Injectable()
export class ReconcileService {
  private readonly logger = new Logger(ReconcileService.name);

  constructor(
    @Inject(IDP_CLIENT) private readonly idp: IdpClient,
    // Named, not inferred: tsx/esbuild mis-emits `design:paramtypes` for an
    // inferred parameter after an `@Inject` one (module README).
    @Inject(UserMirrorService) private readonly mirror: UserMirrorService,
    @Inject(AUTH_AUDIT) private readonly audit: AuthAuditLog,
    @Inject(RECONCILE_STATE_STORE) private readonly state: ReconcileStateStore,
  ) {}

  /**
   * Whether the daily full sweep is due: none has finished since the most recent
   * 03:00 Europe/Moscow, or there is no bookmark to follow changes from. Decided
   * from the stored time, so a restart neither skips nor repeats it.
   */
  async isSweepDue(): Promise<boolean> {
    const { bookmark, sweptAt } = await this.state.read();
    // Moscow is UTC+3 all year round: its 03:00 is UTC midnight.
    const lastNight = Math.floor(Date.now() / DAY_MS) * DAY_MS;
    return (
      bookmark === undefined || sweptAt === undefined || sweptAt < lastNight
    );
  }

  /**
   * The change pass: bring every user named by the event log since the bookmark
   * in step, window by window. The bookmark moves after each finished window; a
   * failed read, or {@link MAX_FAILED_IN_A_ROW}, rejects and leaves it. Without a
   * bookmark there is nothing to follow yet: the full sweep sets it.
   */
  async followChanges(): Promise<{ reconciled: number; deactivated: number }> {
    const total = { reconciled: 0, deactivated: 0 };
    const { bookmark } = await this.state.read();
    if (bookmark === undefined) return total;
    const end = Date.now() - SETTLE_MS;
    for (let from = bookmark - OVERLAP_MS; from < end;) {
      const until = Math.min(from + WINDOW_MS, end);
      const changes = await this.idp.listUserChanges(
        new Date(from),
        new Date(until),
      );
      for (let i = 0; i < changes.length; i += USERS_PER_READ) {
        const done = await this.applyChanges(
          changes.slice(i, i + USERS_PER_READ),
        );
        total.reconciled += done.reconciled;
        total.deactivated += done.deactivated;
      }
      await this.state.advance({ bookmark: until });
      from = until;
    }
    return total;
  }

  /** Counts only the users it had to bring in step. */
  private async applyChanges(changes: IdpUserChange[]): Promise<Pass> {
    const subs = changes.map((change) => change.sub);
    const removed = new Set(
      changes.filter((change) => change.removed).map((change) => change.sub),
    );
    const users = new Map(
      (await this.idp.listUsersBySub(subs)).map((user) => [user.sub, user]),
    );
    const holders = new Set<string>();
    const staying = subs.filter((sub) => !removed.has(sub));
    for (let i = 0; i < staying.length; i += GRANT_READS_IN_FLIGHT) {
      await Promise.all(
        staying.slice(i, i + GRANT_READS_IN_FLIGHT).map(async (sub) => {
          const roles = await this.idp.getProjectRoles(sub);
          if (roles.includes(DOCTOR_GUEST_ROLE)) holders.add(sub);
        }),
      );
    }
    const pass = newPass({
      rows: await this.mirror.listIdentities(subs),
      holders,
      // A fresh account the IdP does not show yet is not a deleted one.
      mayBeDeleted: (sub) => removed.has(sub),
    });
    for (const sub of subs) {
      const user = users.get(sub);
      const inStep = user
        ? isInStep(user, pass)
        : removed.has(sub) && isGone(pass.rows.get(sub));
      if (!inStep) await this.bringInStep(sub, pass);
    }
    assertAllRead(pass);
    return pass;
  }

  /**
   * The full sweep: compare the whole directory with the mirror. Returns how many
   * active human users it covered, written or already in step, and how many rows
   * it soft-deleted. Rejects when a user could not be read again at the IdP, after
   * the others are done; only a finished sweep is recorded. One whose write failed
   * is logged and left to the next pass.
   */
  async sweep(): Promise<{ reconciled: number; deactivated: number }> {
    const startedAt = Date.now();
    // The first sweep of an environment: changes are followed from here on, and
    // while the sweep runs.
    if ((await this.state.read()).bookmark === undefined)
      await this.state.advance({ bookmark: startedAt });
    // #4658: the absence candidates are the rows active BEFORE the enumeration
    // starts. A user exists at Zitadel before the mirror has a row, so each of
    // these was there to be enumerated. Read after the enumeration, the set also
    // holds everyone who registered during it or during the writes below (minutes
    // on a large directory), and the absent-row pass would soft-delete them.
    const activeBefore = await this.mirror.listActiveSubs();
    const idpUsers = await this.idp.listUsers();
    const pass = newPass({
      // #4439: one paged holder read per pass instead of one IdP write per user —
      // the write cost grew with the user population and kept the IdP saturated.
      // Read before any write so a failed read fails the pass, never a guess.
      holders: new Set(
        (await this.idp.listProjectGrantsWithRoles([DOCTOR_GUEST_ROLE])).map(
          (holder) => holder.sub,
        ),
      ),
      // #4757: read AFTER the list, so a confirmation that landed while the list
      // was being read is in these rows; and BEFORE the re-reads below, so a row
      // that still holds these values at its write is no newer than its re-read.
      rows: await this.mirror.listIdentities(),
      mayBeDeleted: () => true,
    });

    for (const user of idpUsers) {
      if (!isInStep(user, pass)) await this.bringInStep(user.sub, pass);
      else if (user.active && hasIdentifier(user)) pass.reconciled += 1;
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
        if (!enumeratedSubs.has(sub)) await this.bringInStep(sub, pass);
      }
    }

    assertAllRead(pass);
    await this.state.advance({ bookmark: startedAt, sweptAt: Date.now() });
    return { reconciled: pass.reconciled, deactivated: pass.deactivated };
  }

  /**
   * Bring one mirror row in step with the user as the IdP holds it now. A failed
   * read is counted and fails the pass at its end; a failed write is logged and
   * does not, so one user cannot hold up the bookmark for everybody.
   */
  private async bringInStep(sub: string, pass: Pass): Promise<void> {
    let user: IdpUser | null;
    try {
      user = await this.idp.getUserOrThrow(sub);
    } catch (err) {
      pass.failedReads += 1;
      pass.lastFailedRead = describeSyncFailure(err);
      countFailure(pass, `read at the IdP: ${pass.lastFailedRead}`);
      return;
    }
    try {
      await this.writeAnswer(sub, user, pass);
    } catch (err) {
      const failure = describeSyncFailure(err);
      this.logger.error(`user ${sub} not brought in step: ${failure}`);
      countFailure(pass, `write: ${failure}`);
      return;
    }
    pass.failedInARow = 0;
  }

  private async writeAnswer(
    sub: string,
    user: IdpUser | null,
    pass: Pass,
  ): Promise<void> {
    if (!user && !pass.mayBeDeleted(sub)) return;
    if (!user?.active) {
      // Deactivated or hard-deleted in Zitadel (#753): never re-authorized.
      if (await this.mirror.softDelete(sub)) pass.deactivated += 1;
      return;
    }
    if (!hasIdentifier(user)) return;
    const row = pass.rows.get(sub);
    let changedIdentityFields: string[];
    try {
      ({ changedIdentityFields } = await this.mirror.upsertIfUnchanged(
        toMirror(user, row),
        row,
      ));
    } catch (err) {
      // `users.email` is unique and Zitadel's is not: no retry can mirror a
      // second account on one address, so it must not hold up everyone after it.
      if (!isUniqueViolation(err)) throw err;
      this.logger.warn(
        `user ${sub} left as is: another mirror row holds its email`,
      );
      return;
    }
    // Zitadel-wins divergence (#753): if the upsert overwrote an identity
    // field on an existing row, record it — names only, never values.
    if (changedIdentityFields.length > 0) {
      await this.audit.record({
        type: "ReconcileDivergence",
        sub,
        fields: changedIdentityFields,
      });
    }
    // #157: the token's project-roles claim is the authz source, so a user whose
    // register-time grant never landed is authorized here. Only a missing grant is
    // written (#4439).
    if (!pass.holders.has(sub)) {
      await this.idp.grantProjectRole(sub, DOCTOR_GUEST_ROLE);
    }
    pass.reconciled += 1;
  }
}

/**
 * A machine / service account has neither email nor phone: it is no
 * `doctor_guest`, and the `users_email_or_phone` CHECK would refuse its row (#119).
 */
function hasIdentifier(user: IdpUser): boolean {
  return Boolean(user.email || user.phone);
}

function isGone(row: MirrorIdentity | undefined): boolean {
  return !row || row.deactivatedAt !== null;
}

function isInStep(user: IdpUser, { rows, holders }: Pass): boolean {
  if (!hasIdentifier(user)) return true;
  const row = rows.get(user.sub);
  return user.active
    ? holders.has(user.sub) && !needsMirrorWrite(row, toMirror(user, row))
    : isGone(row);
}

/** Told as text, without a `cause`: a database error carries the parameters. */
function countFailure(pass: Pass, failure: string): void {
  pass.failedInARow += 1;
  if (pass.failedInARow < MAX_FAILED_IN_A_ROW) return;
  throw new Error(
    `stopped after ${pass.failedInARow} users in a row failed; last ${failure}`,
  );
}

function assertAllRead(pass: Pass): void {
  if (pass.failedReads === 0) return;
  throw new Error(
    `${pass.failedReads} user(s) left as they were, their read at the IdP failed; the others are done (reconciled ${pass.reconciled}, deactivated ${pass.deactivated}); last: ${pass.lastFailedRead}`,
  );
}

/**
 * What the sync writes of an IdP user onto its `row`. An existing row whose
 * e-mail is not confirmed gets no confirmation from the sync: the sign-in step
 * that confirms the e-mail writes it once the earlier sessions are ended and the
 * phone is decided on (003 EARS-35/41), and the row says until then that the
 * step is owed. Nor does it get a phone the IdP holds confirmed.
 */
function toMirror(
  user: IdpUser,
  row: MirrorIdentity | undefined,
): MirrorUpsert {
  const unconfirmed = row !== undefined && !row.emailVerified;
  if (unconfirmed && user.phoneVerified)
    return { zitadelSub: user.sub, email: user.email };
  return {
    zitadelSub: user.sub,
    email: user.email,
    phone: user.phone,
    ...(unconfirmed ? {} : { emailVerified: user.emailVerified }),
    phoneVerified: user.phoneVerified,
  };
}
