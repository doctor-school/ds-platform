import { Inject, Injectable } from "@nestjs/common";
import {
  applications,
  consentRecords,
  type DrizzleHandle,
  specialtiesMinzdrav,
} from "@ds/db";
import {
  ApplicationProblemCodes,
  type ClinicalCaseIntake,
  type ClinicalCasePayload,
} from "@ds/schemas";
import { and, eq, sql } from "drizzle-orm";

import type { AuditedTransaction } from "../audit/audit-context.tx.js";
import { PasswordlessAccounts } from "../auth/passwordless-accounts.js";
import { withoutQueryData } from "../database/database-failure.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { canonicalJson } from "../taxonomy/idempotency.service.js";
import { resolveApplicationConsentVersion } from "./applications-consent.js";
import { ApplicationNotices } from "./application-notices.js";
import { APPLICATION_KIND_TABLE } from "./applications.kinds.js";
import { defined, refusal } from "./applications.service.js";
import {
  APPLICATIONS_CLOCK,
  type ApplicationsClock,
} from "./applications.tokens.js";

type Db = DrizzleHandle["db"];

interface StoredClinicalCase {
  id: string;
  accountId: string;
}

/**
 * 033 EARS-26…EARS-29 — the intake of the `clinical_case` kind: one public
 * form that both files the application and creates the account behind it
 * (033-design «The clinical-case intake»).
 *
 * The account is `PasswordlessAccounts`' business, as for the 044 congress
 * sign-up: this service writes its consent and application rows inside that
 * account transaction, through one callback for a new and an existing account,
 * so nothing the caller can observe differs between the two (EARS-27). The
 * typed contacts are stored with the application only (EARS-28).
 */
@Injectable()
export class ApplicationsClinicalCaseService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(APPLICATIONS_CLOCK) private readonly clock: ApplicationsClock,
    @Inject(ApplicationNotices) private readonly notices: ApplicationNotices,
    @Inject(PasswordlessAccounts)
    private readonly accounts: PasswordlessAccounts,
  ) {}

  /**
   * Every refusal that can be decided without the account is decided before the
   * IdP is asked to create one, so a refused form leaves nothing behind.
   * Returns the account the sign-in hand-off is minted for.
   *
   * A failed query holds the case text and the contacts in its message and
   * cause, and the global filter logs and reports what it is given, so every
   * database failure of this intake leaves here without them (EARS-30).
   */
  async submit(
    idempotencyKey: string,
    body: ClinicalCaseIntake,
  ): Promise<{ accountId: string }> {
    try {
      return await this.accept(idempotencyKey, body);
    } catch (err) {
      throw withoutQueryData(err);
    }
  }

  private async accept(
    idempotencyKey: string,
    body: ClinicalCaseIntake,
  ): Promise<{ accountId: string }> {
    const kind = APPLICATION_KIND_TABLE.clinical_case;
    const {
      personalDataConsent: _consent,
      captchaToken: _token,
      ...rest
    } = body;
    const payload = defined(kind.payloadSchema.parse(defined(rest)));

    const replay = await this.stored(this.db, idempotencyKey, payload);
    if (replay) return { accountId: replay.accountId };

    const consent = resolveApplicationConsentVersion(kind.consentDocumentSlug);
    if (!consent.ok)
      throw refusal(503, ApplicationProblemCodes.consentUnavailable);
    if (payload.specialtyCode !== undefined)
      await this.assertSpecialty(payload.specialtyCode);

    const submittedAt = this.clock();
    let createdId: string | undefined;
    let accountId: string;
    try {
      const account = await this.accounts.createPasswordlessAccount(
        {
          email: payload.email,
          surname: payload.surname,
          firstName: payload.firstName,
          consent: [{ purpose: kind.consentPurpose, version: consent.version }],
        },
        async (tx, userId) => {
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`applications:clinical_case:${idempotencyKey}`}, 0))`,
          );
          if (await this.stored(tx, idempotencyKey, payload)) return;
          const [consentRow] = await tx
            .insert(consentRecords)
            .values({
              userId,
              purpose: kind.consentPurpose,
              version: consent.version,
              capturedAt: submittedAt,
            })
            .returning({ id: consentRecords.id });
          const [created] = await tx
            .insert(applications)
            .values({
              kind: "clinical_case",
              applicantUserId: userId,
              payload,
              subjectLine: kind.subjectLine(payload),
              consentRecordId: consentRow!.id,
              consentPurpose: kind.consentPurpose,
              consentVersionTag: consent.version,
              idempotencyKey,
              submittedAt,
            })
            .returning({ id: applications.id });
          createdId = created!.id;
        },
      );
      accountId = account.userId;
    } catch (err) {
      // Two outcomes hide behind a failure here. A double click on a new
      // address: the twin request committed the account first, this one lost the
      // race for the mirror row, and the stored application is its answer too.
      // Or this request committed and the role grant after the commit failed:
      // the application is real, so its letters go out, while the caller still
      // learns that the account is not complete.
      const stored = await this.stored(this.db, idempotencyKey, payload);
      if (!stored) throw err;
      if (stored.id !== createdId) return { accountId: stored.accountId };
      this.notify(stored.id, submittedAt, stored.accountId);
      throw err;
    }
    if (createdId !== undefined) this.notify(createdId, submittedAt, accountId);
    return { accountId };
  }

  /** EARS-11, EARS-12 — once per committed row; a replay never reaches it. */
  private notify(id: string, submittedAt: Date, accountId: string): void {
    this.notices.afterCommit({
      id,
      kind: "clinical_case",
      submittedAt,
      applicantUserId: accountId,
      contact: null,
    });
  }

  /**
   * The application already stored under the key, or `null`. The same key with
   * another body — or with an application erased since — is
   * `422 IDEMPOTENCY_KEY_REUSED`.
   */
  private async stored(
    q: Db | AuditedTransaction,
    idempotencyKey: string,
    payload: ClinicalCasePayload,
  ): Promise<StoredClinicalCase | null> {
    const [row] = await q
      .select({
        id: applications.id,
        applicantUserId: applications.applicantUserId,
        payload: applications.payload,
      })
      .from(applications)
      .where(
        and(
          eq(applications.kind, "clinical_case"),
          eq(applications.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);
    if (!row) return null;
    if (
      row.applicantUserId === null ||
      canonicalJson(row.payload) !== canonicalJson(payload)
    )
      throw refusal(422, ApplicationProblemCodes.idempotencyKeyReused);
    return { id: row.id, accountId: row.applicantUserId };
  }

  /** The public specialty list, its «Другое» row aside (that is free text). */
  private async assertSpecialty(code: string): Promise<void> {
    const [specialty] = await this.db
      .select({ id: specialtiesMinzdrav.id })
      .from(specialtiesMinzdrav)
      .where(
        and(
          eq(specialtiesMinzdrav.code, code),
          eq(specialtiesMinzdrav.isOther, false),
        ),
      )
      .limit(1);
    if (!specialty)
      throw refusal(
        400,
        ApplicationProblemCodes.specialtyUnknown,
        "specialtyCode",
      );
  }
}
