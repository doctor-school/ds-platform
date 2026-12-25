import { Inject, Injectable, Logger } from "@nestjs/common";
import { IDP_CLIENT, type IdpClient } from "../idp/idp.types.js";
import { AUTH_AUDIT, type AuthAuditLog } from "../session/auth-audit.types.js";
import { attemptAll } from "../session/subject-revocation.js";
import {
  PHONE_MIRROR,
  type PhoneAccount,
  type PhoneMirror,
} from "./phone-mirror.js";

/** 003 EARS-41: how often the IdP removal is tried before the step fails. */
const REMOVAL_ATTEMPTS = 2;

/**
 * Taking a sign-in phone off an account: at the IdP and in the `users` mirror.
 * The one owner of that displacement, for a number changed or requested from
 * `/account` (003 EARS-47/49/51, {@link PhoneConfirmationService}) and for the
 * first confirmation of an e-mail (003 EARS-35/41). Contact phones
 * (`user_contacts`) and registration answers are not sign-in phones and are
 * never touched here.
 */
@Injectable()
export class SignInPhone {
  private readonly logger = new Logger(SignInPhone.name);

  constructor(
    @Inject(IDP_CLIENT) private readonly idp: IdpClient,
    @Inject(PHONE_MIRROR) private readonly mirror: PhoneMirror,
    @Inject(AUTH_AUDIT) private readonly audit: AuthAuditLog,
  ) {}

  /** EARS-47/49/51: the mirror stops holding a displaced confirmed phone. */
  async displaceConfirmed(sub: string, account: PhoneAccount): Promise<void> {
    if (account.phoneVerified && account.phone !== null) {
      await this.mirror.clearConfirmedPhone(sub);
      await this.audit.record({ type: "PhoneChanged", sub });
    }
  }

  /**
   * 003 EARS-35/41: the account keeps no sign-in phone, confirmed or awaiting
   * its code. The IdP first: the account sync copies its number into the
   * mirror, so clearing the mirror alone would not last. Both are attempted.
   * Fails closed: a removal the IdP refuses twice is logged, naming the subject
   * only, and thrown, so the caller hands out no session.
   */
  async remove(sub: string): Promise<void> {
    await attemptAll([
      () => this.removeAtIdp(sub),
      async () => {
        const account = await this.mirror.account(sub);
        if (account) await this.displaceConfirmed(sub, account);
        // An inactive row is cleared too; without a row this writes nothing.
        else await this.mirror.clearConfirmedPhone(sub);
      },
    ]);
  }

  /**
   * 003 EARS-35/41: whether the first confirmation of this account's e-mail is
   * still to be finished, whatever the IdP holds. `users.email_verified` is
   * written only once every step of it is done, and the account sync never
   * writes it on an existing row. An account without an active row has nothing
   * that says it was finished, so it was not.
   */
  async confirmationUnfinished(sub: string): Promise<boolean> {
    return (await this.mirror.account(sub))?.emailVerified !== true;
  }

  /**
   * Whether a phone the IdP holds confirmed was already taken off the account:
   * {@link remove} clears the mirror even when the IdP refuses, and the sync
   * gives an account with an unconfirmed e-mail no phone back.
   */
  async alreadyTakenOff(sub: string): Promise<boolean> {
    return (await this.mirror.account(sub))?.phoneVerified === false;
  }

  private async removeAtIdp(sub: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        // An account without a phone is a success: nothing to remove.
        return await this.idp.removePhone(sub);
      } catch (err) {
        if (attempt < REMOVAL_ATTEMPTS) continue;
        this.logger.error(
          `003 EARS-41: the sign-in phone of Zitadel user ${sub} could not be removed at its first e-mail confirmation; no session was issued — remove the phone of this account at the IdP`,
        );
        throw err;
      }
    }
  }
}
