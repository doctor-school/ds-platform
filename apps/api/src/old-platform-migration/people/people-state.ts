import {
  doctorSpecialties,
  doctorWorkplaces,
  memberships,
  migrationCrosswalk,
  oldPlatformPeople,
  settlements,
  userContacts,
  users,
  type DrizzleHandle,
} from "@ds/db";
import { and, eq, inArray, sql, type AnyColumn } from "drizzle-orm";

import type { AuditedTransaction } from "../../audit/audit-context.tx.js";
import type { AccountState, ChangeSet } from "./people-changes.js";
import type { PersonPlan } from "./people-plan.js";

/** #4490 — the account rows the people import reads and writes. */

type Reader = DrizzleHandle["db"] | AuditedTransaction;

/** The whole-table reads of a run; the pool's own bound fits one request. */
export const BULK_STATEMENT_TIMEOUT = "120s";

/**
 * SQL over `users u` — «unclaimed»: nobody registered or signed in to this
 * account. Every registration that committed its transaction left a consent row
 * or an `auth.register` ledger row and every sign-in a ledger row, so an
 * unverified account with neither is the bare mirror of an IdP user. This
 * import leaves one when it is killed after the IdP create: the account
 * sync (003 EARS-19) or the next run writes the `users` row. What else looks
 * the same: `./README.md`, «The limit».
 *
 * Both conditions belong in a WHERE clause: there each NOT EXISTS is one anti
 * join. As a selected column it is a subquery per account: an index
 * lookup in the ledger (#4775), no longer a scan of the whole of it.
 */
export const UNCLAIMED_SQL = `(
  u.record_status = 'active' AND u.deactivated_at IS NULL
  AND NOT u.email_verified AND NOT u.phone_verified AND u.role = 'doctor_guest'
  AND NOT EXISTS (SELECT 1 FROM consent_records c WHERE c.user_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM migration_crosswalk x
                   WHERE x.target_table = 'users' AND x.target_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM audit_ledger l
                   WHERE l.subject_id = u.zitadel_sub
                     AND l.event_type LIKE 'auth.%'
                     AND l.event_type NOT LIKE 'auth.reconcile.%'))`;

/**
 * SQL over `users u` — «unfinished»: this import made the account and did not
 * reach its `Registered` row. The import stamps the crosswalk rows it writes
 * with the account itself with `first_run_at = users.created_at`
 * ({@link writeChanges}); a row traced to an account that was there before
 * carries a later time, so an account the import only filled is never one. A
 * closed account can be unfinished too: it is counted, not completed.
 */
export const UNFINISHED_SQL = `(
  EXISTS (SELECT 1 FROM migration_crosswalk x
               WHERE x.target_table = 'users' AND x.target_id = u.id
                 AND x.first_run_at = u.created_at)
  AND NOT EXISTS (SELECT 1 FROM audit_ledger l
                   WHERE l.subject_id = u.zitadel_sub
                     AND l.event_type = 'auth.register'))`;

/**
 * A registration writes the `users` row first and its consent row later, in one
 * transaction. The caller therefore holds the row's lock
 * ({@link accountStates}, `lock`) before it asks: this statement then sees
 * everything that registration committed.
 */
export async function isUnclaimed(
  tx: AuditedTransaction,
  userId: string,
): Promise<boolean> {
  const { rows } = await tx.execute(
    sql`SELECT 1 FROM users u WHERE u.id = ${userId} AND ${sql.raw(UNCLAIMED_SQL)}`,
  );
  return rows.length > 0;
}

/**
 * The accounts as stored, by id. `lock` holds each `users` and
 * `doctor_workplaces` row and the association-member rows of `memberships`
 * until the transaction ends.
 */
export async function accountStates(
  db: Reader,
  ids: readonly string[],
  options: { readonly lock?: boolean } = {},
): Promise<Map<string, AccountState>> {
  if (ids.length === 0) return new Map();
  // One array parameter: a full second run reads more ids than a statement has parameters.
  const among = (column: AnyColumn) =>
    sql`${column} = ANY(${sql.param([...ids])}::uuid[])`;
  const query = db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      surname: users.surname,
      firstName: users.firstName,
      patronymic: users.patronymic,
      birthDate: users.birthDate,
      gender: users.gender,
      settlementId: users.settlementId,
      settlementSourceText: users.settlementSourceText,
      settlementRegionId: settlements.regionId,
      socialLinks: users.socialLinks,
      recordStatus: users.recordStatus,
      deactivatedAt: users.deactivatedAt,
    })
    .from(users)
    .leftJoin(settlements, eq(settlements.id, users.settlementId))
    .where(among(users.id));
  const rows = await (options.lock === true
    ? query.for("update", { of: users })
    : query);
  const contacts = await db
    .select({
      userId: userContacts.userId,
      kind: userContacts.kind,
      value: userContacts.value,
      isPrimary: userContacts.isPrimary,
    })
    .from(userContacts)
    .where(among(userContacts.userId));
  const specialties = await db
    .select({
      userId: doctorSpecialties.doctorId,
      specialtyId: doctorSpecialties.specialtyId,
      role: doctorSpecialties.role,
    })
    .from(doctorSpecialties)
    .where(among(doctorSpecialties.doctorId));
  const held = db
    .select({
      userId: doctorWorkplaces.doctorId,
      id: doctorWorkplaces.id,
      medOrganisationId: doctorWorkplaces.medOrganisationId,
      sourceText: doctorWorkplaces.sourceText,
      source: doctorWorkplaces.source,
      status: doctorWorkplaces.status,
    })
    .from(doctorWorkplaces)
    .where(among(doctorWorkplaces.doctorId));
  const workplaces = (
    await (options.lock === true ? held.for("update") : held)
  ).map(({ status, ...w }) => ({ ...w, active: status === "active" }));
  const marks = db
    .select({
      userId: memberships.personId,
      id: memberships.id,
      organisationId: memberships.organisationId,
      sourceText: memberships.sourceText,
      source: memberships.source,
      revokedAt: memberships.revokedAt,
    })
    .from(memberships)
    .where(
      and(
        among(memberships.personId),
        eq(memberships.roleInOrganisation, "association-member"),
      ),
    );
  const associations = (
    await (options.lock === true ? marks.for("update") : marks)
  ).map(({ revokedAt, ...m }) => ({ ...m, active: revokedAt === null }));
  const moved = await db
    .select({
      userId: oldPlatformPeople.userId,
      registeredAt: oldPlatformPeople.oldRegisteredAt,
    })
    .from(oldPlatformPeople)
    .where(among(oldPlatformPeople.userId));
  const contactsOf = byUser(contacts);
  const specialtiesOf = byUser(specialties);
  const workplacesOf = byUser(workplaces);
  const associationsOf = byUser(associations);
  const movedOf = new Map(moved.map((m) => [m.userId, m]));
  return new Map(
    rows.map(({ recordStatus, deactivatedAt, ...row }) => [
      row.id,
      {
        ...row,
        closed: recordStatus === "retired" || deactivatedAt !== null,
        contacts: contactsOf.get(row.id) ?? [],
        specialties: specialtiesOf.get(row.id) ?? [],
        workplaces: workplacesOf.get(row.id) ?? [],
        associations: associationsOf.get(row.id) ?? [],
        moved: movedOf.get(row.id) ?? null,
      },
    ]),
  );
}

function byUser<T extends { readonly userId: string }>(rows: readonly T[]) {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const list = out.get(r.userId);
    if (list === undefined) out.set(r.userId, [r]);
    else list.push(r);
  }
  return out;
}

/**
 * Write one change set in the account's transaction. `made`: this import made
 * the account — its crosswalk rows take the account's own creation time, the
 * mark {@link UNFINISHED_SQL} reads.
 */
export async function writeChanges(
  tx: AuditedTransaction,
  userId: string,
  person: PersonPlan,
  c: ChangeSet,
  made: boolean,
): Promise<void> {
  // The create path gives a new account this display name, but not when the IdP
  // webhook wrote the `users` row first.
  const display = [person.name?.surname, person.name?.given]
    .filter((v) => v !== undefined && v !== "")
    .join(" ");
  if (Object.keys(c.profile).length > 0)
    await tx
      .update(users)
      .set({
        ...c.profile,
        ...(made && display !== ""
          ? { displayName: sql`coalesce(${users.displayName}, ${display})` }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  if (c.contacts.length > 0)
    await tx
      .insert(userContacts)
      .values(
        c.contacts.map((x) => ({ ...x, userId, source: "migration" as const })),
      );
  if (c.specialties.length > 0)
    await tx
      .insert(doctorSpecialties)
      .values(c.specialties.map((x) => ({ ...x, doctorId: userId })));
  const linkTo = (medOrganisationId: string | null) => ({
    medOrganisationId,
    matchStatus:
      medOrganisationId === null
        ? ("unmatched" as const)
        : ("matched" as const),
  });
  if (c.workplaces.length > 0)
    await tx.insert(doctorWorkplaces).values(
      c.workplaces.map(({ medOrganisationId, ...w }) => ({
        ...w,
        ...linkTo(medOrganisationId),
        doctorId: userId,
        source: "migration" as const,
      })),
    );
  for (const { row, medOrganisationId } of c.workplaceLinks)
    await tx
      .update(doctorWorkplaces)
      .set({
        ...linkTo(medOrganisationId),
        version: sql`${doctorWorkplaces.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(doctorWorkplaces.id, row.id));
  if (c.associations.length > 0)
    await tx.insert(memberships).values(
      c.associations.map((m) => ({
        ...m,
        personId: userId,
        roleInOrganisation: "association-member" as const,
        source: "migration" as const,
      })),
    );
  // Two rows may exchange organisations, and the unique index is checked row by
  // row: every link that goes is cleared before one is set.
  const leaving = c.associationLinks.filter(
    (l) => l.row.organisationId !== null,
  );
  if (leaving.length > 0)
    await tx
      .update(memberships)
      .set({
        organisationId: null,
        version: sql`${memberships.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        inArray(
          memberships.id,
          leaving.map((l) => l.row.id),
        ),
      );
  for (const { row, organisationId } of c.associationLinks)
    if (organisationId !== null)
      await tx
        .update(memberships)
        .set({
          organisationId,
          // A row cleared above has its new version already.
          ...(row.organisationId === null
            ? { version: sql`${memberships.version} + 1` }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(memberships.id, row.id));
  if (c.moved === "insert")
    await tx.insert(oldPlatformPeople).values({
      userId,
      consentSource: person.consentSource,
      oldRegisteredAt: person.registeredAt,
    });
  else if (c.moved === "date")
    await tx
      .update(oldPlatformPeople)
      .set({ oldRegisteredAt: person.registeredAt })
      .where(eq(oldPlatformPeople.userId, userId));
  if (c.tracesAdded.length > 0)
    await tx.insert(migrationCrosswalk).values(
      c.tracesAdded.map((r) => ({
        sourceSystem: r.system,
        sourceEntity: sourceEntity(r.entity),
        sourceId: r.sourceId,
        targetTable: "users",
        targetId: userId,
        sourceModifiedAt: r.modifiedAt,
        firstRunAt: made
          ? sql`(SELECT created_at FROM users WHERE id = ${userId})`
          : sql`now()`,
        lastRunAt: sql`now()`,
      })),
    );
  for (const r of c.tracesUpdated)
    await tx
      .update(migrationCrosswalk)
      .set({ sourceModifiedAt: r.modifiedAt, lastRunAt: sql`now()` })
      .where(
        and(
          eq(migrationCrosswalk.sourceSystem, r.system),
          eq(migrationCrosswalk.sourceEntity, sourceEntity(r.entity)),
          eq(migrationCrosswalk.sourceId, r.sourceId),
        ),
      );
}

/** `bubble:users` → `users`: the raw table's name, as the crosswalk keys it. */
const sourceEntity = (entity: string) => entity.slice(entity.indexOf(":") + 1);
