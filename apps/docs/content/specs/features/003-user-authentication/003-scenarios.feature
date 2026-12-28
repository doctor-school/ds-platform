# 003 — User authentication scenarios
# Gherkin for the net-new web auth vertical (doctor_guest over Zitadel).
# Happy paths + failure branches. Selected journeys are translated to Playwright
# via playwright-bdd as their executable steps are backfilled.
# Tags map scenarios to EARS handlers in 003-requirements-en.md.

@host:academy
Feature: Net-new web authentication producing a doctor_guest identity

  # Environment assumptions for these journeys: Zitadel is reachable and seeded
  # with doctor_guest; the portal serves inline auth forms on its configured
  # origin; rate-limit, captcha, and sms-budget guards are active. Individual
  # executable scenarios assert their own concrete prerequisites and outcomes.

  # Production amendment 2026-10-12 (#2449): confirmed phone in /account and SMS
  # reset. SMS is read from the dev-stand sms-sink by recipient phone; both
  # storefronts run the same scenarios (EARS-59, host-config diff only).

  @EARS-47 @EARS-48 @EARS-57 @EARS-59 @happy @phone-confirmation @journey
  Scenario: A signed-in user confirms a phone from the profile
    Given a signed-in user whose account has no phone
    When the user opens "/account", enters "+7 999 123-45-67" and asks for a code
    Then one SMS with a six-digit code is delivered to that number
    And users.phone and users.phone_verified are still unchanged
    When the user enters the code from the SMS
    Then the profile shows the phone as confirmed
    And users.phone holds the number and phone_verified is true
    And a notice email without code, link or number is sent to the account email
    And one "auth.phone.confirmed" audit row is appended

  # Actual delivered notice projection (#3027); broader native case stays above.
  # Native IdP, mirror and audit: apps/api/test/me/phone.e2e-spec.ts EARS-48/52.
  @EARS-47 @EARS-48 @EARS-52 @happy @phone-confirmation-notice @journey
  Scenario: Academy receives one safe phone-confirmation notice for the same verified account
    Given an owned verified Academy account is ready to confirm one fresh phone for its security notice
    When that account confirms the fresh phone through its profile with the actual addressed SMS
    Then exactly one addressed phone-success notice over twenty seconds has truthful time and recovery advice without a code phone or link

  @EARS-48 @EARS-16 @failure @phone-confirmation @rule
  Scenario: A wrong, expired or reused phone code confirms nothing
    Given a signed-in user who requested a phone code
    When the user enters a wrong, an expired or an already-used code
    Then the same generic failure is shown each time
    And users.phone and phone_verified are unchanged and no notice email is sent

  # Actual resend Academy projection (#3035); retain broader declarations.
  # Only the browser UI cooldown clock advances; no IdP expiry claim.
  @EARS-47 @EARS-48 @EARS-42 @happy @phone-code-resend @rule
  Scenario: Academy resends the actual phone SMS and confirms the same owner with its newest delivery
    Given an owned verified Academy account receives its initial actual phone SMS and has disabled resend
    When only the browser's thirty-second resend cooldown is advanced and the owner clicks the actual resend control
    Then the newest actual resend SMS confirms that same Academy phone with the original secure owner session

  # Wrong-code Academy projection only (#3007); retain the broader case above.
  # Native reuse, audit and counters: apps/api/test/me/phone.e2e-spec.ts EARS-48.
  # This native file makes no phone-code expiry proof claim.
  # Generic refusal UI: packages/design-system/src/blocks/account-profile-card.test.tsx EARS-48.
  @EARS-48 @EARS-16 @EARS-52 @failure @phone-code-refusal @journey
  Scenario: Academy refuses a wrong phone code and accepts the retained real code
    Given an owned verified Academy account requests a fresh phone code and receives its actual SMS
    When the owner submits a different six-digit phone code through the Academy code field
    Then Academy shows the generic phone-code refusal and the same owner stays unconfirmed with no addressed mail for 15 seconds
    And the retained real SMS code confirms that phone on the same Academy account

  # Live cross-account phone-code projection (#3163); broader native EARS-48/52
  # write/audit and delivery-horizon exclusions remain in phone.e2e-spec.ts.
  # Mail evidence here is an immediate post-refusal snapshot, not a window claim.
  @EARS-16 @EARS-47 @EARS-48 @EARS-52 @failure @phone-code-isolation @rule
  Scenario: Academy binds each live phone confirmation code to its signed-in doctor
    Given two owned signed-in Academy doctors retain their distinct actual pending phone confirmation codes
    When the second doctor submits the first doctor's live phone code and observes generic refusal with unchanged profiles and mailbox snapshot
    Then both retained rightful phone codes confirm only their owners and both profiles survive reload before logout

  # Consumed-code Academy projection (#3025); retain the broader case above.
  # Native consumed refusal: apps/api/test/me/phone.e2e-spec.ts:127;
  # native write/audit/notice exclusions remain there. No expiry claim here.
  @EARS-48 @EARS-16 @failure @phone-code-reuse @rule
  Scenario: Academy refuses the consumed phone code without changing its verified owner
    Given an owned Academy account has actually consumed its only phone SMS code through the profile UI
    When that authenticated Academy browser replays exactly the consumed phone code without requesting another challenge
    Then the same verified Academy phone profile and secure session persist with no second addressed notice for 20 seconds

  @EARS-50 @happy @phone-confirmation @rule
  Scenario: A congress participant sees the form's number prefilled
    Given a signed-in user whose latest congress registration answers hold the contact phone "8 (999) 123-45-67"
    When the user opens "/account"
    Then the phone field is prefilled with "8 (999) 123-45-67" and is editable
    And no SMS is sent and users.phone is still empty until the code is confirmed

  # Academy API/UI projection only; the broader declaration above is retained.
  # Native latest-answer, mirror/no-write proof: apps/api/test/me/profile.e2e-spec.ts EARS-50.
  # Existing formatting/mask proof: packages/design-system/src/blocks/account-profile-card.test.tsx EARS-50/47.
  @EARS-50 @happy @congress-phone-prefill @rule
  Scenario: Academy prefills the congress contact phone without confirming it or sending SMS
    Given a fresh Academy congress intake holds the raw contact phone and the participant signs in with the ordinary emailed code
    Then Academy's profile API returns the exact raw congress suggestion with an empty unconfirmed phone and its existing row displays the formatted number
    When the participant opens the suggested phone editor, changes its masked value and cancels without requesting a code
    Then editing and canceling makes no fetch or phone request and neither number receives SMS throughout the full delivery horizon while the API suggestion remains unchanged

  @EARS-49 @EARS-47 @EARS-52 @EARS-57 @happy @phone-confirmation @rule
  Scenario: Changing a confirmed phone leaves no confirmed phone until the new one is confirmed
    Given a signed-in user with the confirmed phone "+79991234567"
    When the user enters "+79997654321" and asks for a code
    Then users.phone and phone_verified are cleared and one "auth.phone.changed" audit row is appended
    And SMS sign-in and SMS reset by "+79991234567" and by "+79997654321" find no account
    And email sign-in still works
    When the user enters the code sent to "+79997654321"
    Then users.phone is "+79997654321" and phone_verified is true
    And one "auth.phone.confirmed" audit row and one notice email are produced

  # Narrow live profile/session projection; retain the broader native case above.
  # Lookup refusal, abandonment, audit and notice content remain in the native
  # apps/api/test/me/phone.e2e-spec.ts and account-profile-card.test.tsx contracts.
  @EARS-49 @EARS-47 @EARS-48 @happy @phone-change @rule
  Scenario: Academy clears the old confirmed phone while confirming its replacement
    Given an owned verified Academy account has confirmed its original phone through an actual SMS
    When that Academy account requests a code for a different fresh phone through its phone row
    Then the phone awaits confirmation and the same Academy profile immediately has no confirmed phone
    When the account enters the actual confirmation SMS delivered to its replacement phone
    Then reloading Academy retains only the verified replacement phone on that same account and session

  @EARS-49 @EARS-58 @failure @phone-confirmation @rule
  Scenario: An abandoned change leaves the account with no confirmed phone
    Given a signed-in user with the confirmed phone "+79991234567" who requested a code for "+79997654321" and never entered it
    When the user signs in again by email
    Then the profile shows the phone as awaiting confirmation and no account resolves from either number
    And the user can request a code again, which restarts the flow

  # Academy projection (#3016); the broader abandonment declaration stays above.
  # No pending-phone persistence claim: the BFF holds no pending-phone record.
  # Native displacement/password lookup/audit: apps/api/test/me/phone.e2e-spec.ts EARS-49.
  # Generic reset equality: same file EARS-51; unconfirmed reset/no-SMS/no-email:
  # apps/api/test/auth/password-reset.e2e-spec.ts EARS-53/16.
  @EARS-49 @EARS-58 @failure @phone-abandoned @rule
  Scenario: Academy abandons phone replacement without restoring either phone as an SMS identifier
    Given an owned Academy account confirms phone A and receives but never enters a replacement phone B code
    When the owner abandons replacement and signs into Academy again by email and password
    Then the same reloaded Academy identity has no confirmed phone and neither A nor B can request an SMS sign-in code
    And the email owner can return to the profile and request a fresh actual confirmation SMS for B

  @EARS-47 @happy @phone-confirmation @rule
  Scenario: Requesting a code for the already-confirmed number is a no-op
    Given a signed-in user with the confirmed phone "+79991234567"
    When the user asks for a code for "+79991234567"
    Then no SMS is sent and the confirmed phone is not displaced

  @EARS-47 @EARS-51 @happy @confirmed-phone-noop @rule
  Scenario: Academy keeps the owned confirmed phone when its confirmation is requested again
    Given a uniquely owned Academy account confirmed a fresh phone with its delivered SMS
    When the account requests confirmation of that same owned number through the Academy phone row
    Then the exact already_confirmed reply leaves the confirmed row without a code step or new SMS over the full delivery horizon
    And reloading Academy retains that same confirmed phone and secure private identity session
    # Narrow Academy projection with a fresh owned number, not the fixed-number
    # broader case above. confirmed-phone-noop.steps.ts uses the real SMS sink.
    # Retain apps/api/test/me/phone.e2e-spec.ts EARS-47 native no-op coverage,
    # and account-profile-card.test.tsx EARS-51 already_confirmed component case.

  @EARS-51 @failure @phone-confirmation @rule
  Scenario: A number confirmed on another account gets the ordinary answer and no SMS
    Given another account holds "+79990001122" as its confirmed phone
    When a signed-in user asks for a code for "+79990001122"
    Then the response is the same as for a number confirmed nowhere
    And no SMS is sent and the number is written to neither the requesting account nor its IdP user
    And a confirmed phone the requesting account held is displaced exactly as for a free number
    And a code submitted next fails with the generic wrong-code message

  # Narrow Academy projection (#3017); retain the broader EARS-51 case above.
  # Native IdP no-write, timing, limits and audit: apps/api/test/me/phone.e2e-spec.ts.
  @EARS-51 @EARS-49 @EARS-48 @EARS-16 @failure @phone-collision @rule
  Scenario: Academy neutrally accepts another owned account's confirmed phone without sending SMS
    Given two uniquely owned verified Academy accounts have confirmed distinct fresh phones with their actual SMS codes
    When the second Academy account requests the first account's confirmed phone through its real phone row
    Then Academy shows the ordinary pending code state, clears only the requester's confirmed phone and sends no SMS to the holder for twenty seconds
    When the displaced requester submits six digits for that unavailable phone confirmation
    Then Academy refuses that code generically while both owned profiles retain their post-request phone states

  @EARS-53 @EARS-12 @EARS-35 @happy @sms-reset @door:reset @host:login @stage-only:login(sms) @journey
  Scenario: Password reset by a confirmed phone delivers the code by SMS
    Given an account with a unique confirmed phone and a verified email
    When a visitor requests a password reset with that confirmed phone as the identifier
    Then one SMS with a six-digit code is delivered to that phone and no email is sent
    When the visitor enters the code and a policy-conforming new password
    Then the password is set, all earlier sessions are revoked and the visitor is signed in
    And the account's email verification state is unchanged

  # Academy projection of existing identifier-bound reset checks (#3139).
  # App-local test: none -> 003 EARS-12/16/41/53 -> dedicated shared steps;
  # deleted duplicate: none. Actual delivered codes remain live for both owners.
  @EARS-12 @EARS-16 @EARS-41 @EARS-53 @failure @sms-reset-account-isolation @door:reset @host:login @stage-only:login(sms) @rule
  Scenario: Academy rejects another doctor's live SMS reset code and preserves both rightful reset challenges
    Given two owned Academy doctors retain distinct live SMS password reset codes for their confirmed phones
    When the second doctor's reset form submits the first doctor's retained SMS code with a different password
    Then both original SMS reset owners keep their identities and the second doctor's password is unchanged
    When each SMS reset owner submits their own same retained code and a new password without requesting another challenge
    Then both new passwords sign in only their original phone-confirmed doctors before all owned SMS isolation sessions are logged out

  @EARS-53 @EARS-16 @EARS-56 @failure @sms-reset @door:reset @quarantine:login(#3771) @rule
  Scenario: Reset by an unconfirmed or unknown phone is indistinguishable and sends nothing
    Given a phone that is unknown, a phone only typed in a congress form, and a phone awaiting confirmation on the IdP
    When a visitor requests a password reset with each
    Then each response is identical to the confirmed-phone case in status, body and timing within 50 ms
    And no SMS and no email is sent
    And the unconfirmed-phone counter for flow "reset" increases once per request and no audit ledger row is written

  # Academy delivery/UI projection only (#3018); retain the native case above.
  # Native status/body/timing against confirmed phones, counter and absent audit:
  # apps/api/test/auth/password-reset.e2e-spec.ts EARS-53/16/56.
  @EARS-53 @EARS-16 @failure @reset-unconfirmed-phones @door:reset @host:login @stage-only:login(sms) @rule
  Scenario: Academy silently accepts reset for unknown, congress-contact and pending phones
    Given Academy owns distinct unknown, congress-contact and pending-confirmation phones for reset
    When independent Academy guests request password reset through the actual form for all three phones
    Then all three Academy reset guests remain private-session-free and receive no addressed delivery throughout twenty seconds

  @EARS-53 @EARS-58 @failure @sms-reset @door:reset @quarantine:login(#3771) @rule
  Scenario: A mirror that still confirms a number the IdP no longer holds verified sends nothing
    Given the mirror holds "+79991234567" as a confirmed phone of an account
    And the IdP user of that account holds a different, unverified phone
    When a visitor requests a password reset with "+79991234567"
    Then the response is identical to the unknown-phone case in status, body and timing within 50 ms
    And no SMS and no email is sent
    When the mirror is next reconciled from the IdP
    Then the account holds no confirmed phone in the mirror

  @EARS-53 @happy @sms-reset @door:reset @quarantine:login(#3771) @rule
  Scenario: Reset by email is unchanged for an account that also has a confirmed phone
    Given an account with a confirmed phone and the email "owner@example.org"
    When a visitor requests a password reset with "owner@example.org"
    Then the code is mailed and no SMS is sent

  # Academy projection of the preceding EARS-53 delivery clause (#2962).
  # The fixed-identity native case above and full reset completion stay retained.
  @EARS-53 @happy @email-reset-with-phone @door:reset @host:login @stage-only:login(sms) @rule
  Scenario: Academy keeps email reset delivery when the account also confirms a phone
    Given a uniquely owned verified Academy account has confirmed a fresh phone in its profile
    When an independent guest requests reset using that Academy account's email
    Then Academy delivers one fresh six-digit email reset code, shows the email step and sends no SMS for twenty seconds

  @EARS-54 @EARS-55 @happy @hint @door:reset @quarantine:login(#3771) @rule
  Scenario: The reset step and the hint tell the truth about the SMS
    When a visitor types a phone into the identifier field of "/reset"
    Then the static hint «SMS-код приходит только на номер, подтверждённый в профиле; иначе используйте почту» is shown
    When the visitor asks for the code
    Then the next step says that an SMS was sent only if the number is confirmed in the profile and offers the email way out
    And typing an email into the field shows no hint

  # Academy projection of EARS-54/55 above (#2989); native declaration retained.
  # No-email/timing/counter/audit: apps/api/test/auth/password-reset.e2e-spec.ts EARS-53/56.
  # Confirmed-phone delivery/completion: packages/e2e/steps/password-reset-sms.steps.ts.
  @EARS-54 @EARS-55 @happy @reset-sms-hint @door:reset @host:login @stage-only:login(sms) @rule
  Scenario: Academy reset explains SMS eligibility and returns to email without claiming delivery
    Given an Academy guest opens reset with a fresh unknown phone and a readable SMS sink
    When the Academy guest types that unknown phone in the real reset identifier field
    Then the reset field exposes the approved static SMS eligibility hint accessibly without an auth command
    When the Academy guest requests a reset code for that unknown phone
    Then Academy shows the conditional SMS code step and email way out while no addressed SMS arrives for twenty seconds
    When the Academy guest uses start over and types the owned email instead
    Then the reset email field has no SMS hint and the transition grants no private access or extra auth command

  @EARS-55 @EARS-56 @happy @hint @door:login @quarantine:login(#3771) @rule
  Scenario: Sign-in under the SMS switch shows the hint and counts a request for an unconfirmed number
    Given the visitor opens "/login" with the "По коду" method and selects «SMS»
    Then the same static hint is shown, for every visitor alike
    When the visitor requests an SMS code for a number that is not a confirmed account phone
    Then the response is the usual enumeration-safe one and no SMS is sent
    And the unconfirmed-phone counter for flow "signin" increases once

  # Academy browser projection of the sign-in hint/no-send clause (#2990).
  # Native counter/audit/timing: apps/api/test/auth/login-otp.e2e-spec.ts EARS-56/16.
  # Shared hint: packages/auth-flow/src/login/login-door.channels.test.tsx EARS-55.
  # EARS-55 is under the channel switch; the EARS-42 code step is unchanged.
  @EARS-55 @EARS-56 @EARS-16 @happy @signin-sms-hint @door:login @host:login @stage-only:login(sms) @rule
  Scenario: Academy shows the static SMS sign-in hint and neutrally accepts an unconfirmed phone
    Given a fresh Academy guest opens login by code with a unique unconfirmed phone
    When the Academy guest selects the real SMS sign-in channel
    Then Academy shows the exact static SMS eligibility hint associated with the channel switch
    When the Academy guest requests an SMS sign-in code for that phone
    Then Academy offers the unchanged SMS code step without a private session or addressed SMS for twenty seconds

  @EARS-1 @EARS-20 @EARS-19 @happy @registration-before-confirmation @door:register @host:login @stage-only:login(mail) @journey
  Scenario: Register with email and password
    Given an Academy visitor with a unique never-registered email
    When the visitor submits the Academy registration form with a policy-conforming password and accepted consent versions
    Then registration acknowledges pending verification with the configured per-purpose consent versions
    And the Academy code step has a fresh delivered confirmation code that remains unconsumed
    And registration exposes no password or tokens and grants no private session or profile access
    # Internal identity/default doctor_guest mirror/persisted consent evidence:
    # apps/api/test/auth/register.e2e-spec.ts EARS-1; consent refusal: EARS-20.
    # That API suite also retains EARS-16 duplicate-response/no-duplicate proof.
    # Old browser mapping: apps/portal/e2e/auth-journeys.e2e.spec.ts
    # "003 EARS-1/41/10" registration/verify arrival/mail -> registration.steps.ts.
    # Keep that full test: its confirmation/session/logout assertions are distinct.

  @EARS-20 @failure @consent-refusal @door:register @host:login @stage-only:login(live-idp) @rule
  Scenario: Registration is refused without consent
    Given an Academy visitor with unique owned credentials for the consent-refusal request
    When that browser sends a real Academy BFF registration request without any accepted consent version
    Then the consent-free registration request receives the generic validation failure
    And no PD-bearing UserMirror row exists for that exact owned registration address
    And the refused registrant has no private session, profile access, password or token exposure
    # Academy's form records tos/2026-01 from its read-only statement (no checkbox).
    # This request-level omission probe does not claim a form-level refusal.
    # Retained internal mapping: apps/api/test/auth/register.e2e-spec.ts EARS-20
    # -> consent-refusal.steps.ts: real BFF refusal + exact owned mirror count.
    # Keep broader portal registration/confirmation journeys and the API test.

  @EARS-1 @EARS-16 @failure @door:register @quarantine:login(#3771) @rule
  Scenario: Registration with an already-registered email is enumeration-resistant
    Given an email that is already registered
    When a visitor submits the registration form with that email
    Then the response is indistinguishable in status, body, and timing from the never-registered case
    And no duplicate account is created

  @EARS-23 @EARS-16 @happy @door:register @quarantine:login(#3771) @rule
  Scenario: Already-registered email receives a code mail and nothing is written before the code
    # Production amendment 2026-10-02 (#2553): the owner receives a code, never a
    # dead-end notice; the API response is identical to the never-registered case.
    Given an email that is already registered
    When a visitor submits the registration form with that email
    Then a code-only mail with no link is sent to that address, saying the address is already registered
    And no account, consent, or audit_ledger row is written before a code is accepted
    And the API response is indistinguishable in status, body, and timing from the never-registered case

  @EARS-23 @EARS-41 @happy @registration-verified-reregister @door:register @host:login @stage-only:login(mail) @journey
  Scenario: A verified password holder who re-registers is signed in by the code and keeps the password
    Given a verified account with a password for "owner@example.org"
    When a visitor submits the registration form for "owner@example.org" with a different password
    Then the mail says the address is already registered and «Ваш пароль не изменился»
    When the visitor enters the code from that mail on the code step
    Then a BFF session is established and the return target is honoured
    And the original password still signs in and the submitted one does not
    # #3771: bound in registration-verified-password.steps.ts; each run owns
    # a unique address of the quoted one's form. The Academy form has no
    # display-name field, so the profile-fill clause is the rule below.

  @EARS-23 @happy @rule
  Scenario: A display name submitted with a re-registration is written only when the account has none
    Given a verified account with a password
    When a visitor re-registers that address with a display name and enters the code from the mail
    Then the display name is written only if the account had none
    # A server fact: no storefront form that reaches it from the Academy sends
    # a display name. Unproven until an API test owns it (#3771).

  @EARS-23 @EARS-41 @happy @registration-verified-password @door:register @host:login @stage-only:login(mail) @journey
  Scenario: Academy verified re-registration preserves the original password and display name
    Given a uniquely owned verified Academy password holder has saved an original display name and logged out
    When an independent Academy guest re-registers that verified address with a distinct password and the account return target
    Then fresh addressed mail says already registered and password unchanged in both complete bodies with an unconsumed six-digit code
    When that guest enters the delivered verified re-registration code once in its requesting Academy tab
    Then that code opens the same verified account and original name with a fresh secure session at the account return target without password replay
    And independent guests sign into that same named account with the original password while the submitted replacement gets only generic refusal and no private access
    # Academy projection: registration-verified-password.steps.ts; its form has
    # no registration display-name field; this case proves saved-name preservation.
    # Retain the broader scenario above, auth.service.spec.ts EARS-23 verified-
    # credential preservation proof, and app-local auth journeys.

  @EARS-23 @EARS-41 @happy @registration-abandoned @door:register @host:login @stage-only:login(mail) @rule
  Scenario: An abandoned registrant who registers again gets the new password, not the abandoned one
    Given a uniquely owned Academy account remains unverified after registration with an abandoned password
    When the abandoned registrant submits the real Academy registration form again for the same address with a distinct new password
    Then the fresh addressed re-registration mail says the entered password will be saved after the code and never says it is unchanged
    When the abandoned registrant enters that delivered re-registration code once in the requesting Academy tab
    Then that code opens the same email-verified Academy account with a secure BFF session and the account return target
    And independent guest browsers can sign into that same account with the new password but receive only the generic refusal for the abandoned password
    # NEW browser credential-replacement proof: registration-abandoned.steps.ts.
    # Retain apps/api/src/auth/auth.service.spec.ts EARS-23/41 and the IdP
    # password-replacement tests; broader registration/confirmation journeys stay.

  @EARS-41 @failure @door:register @quarantine:login(#3771) @rule
  Scenario: A password set before verification does not survive the owner's first code
    # Lead security decision 2026-10-02: a squatter who registered the owner's address
    # with their own password loses it at the owner's first accepted code.
    Given an unverified account for "victim@example.org" whose password was set by someone else
    When the mailbox owner requests a sign-in code and enters it
    Then email_verified becomes true and the owner is signed in
    And the pre-verification password no longer signs in
    And every session the account held before the code is revoked

  @EARS-41 @failure @signin-first-code @door:register @host:login @stage-only:login(mail) @rule
  Scenario: Academy refuses the preverification password after the owner's first sign-in code
    Given a uniquely owned Academy account has its original registration password and an unconsumed verification code
    When the mailbox owner requests a fresh sign-in code through the ordinary Academy email method
    Then the first-code request acknowledges only otp_sent and grants no private session or profile access
    And the first-code sign-in mail delivers fresh addressed six digits without a link
    When the mailbox owner enters that fresh sign-in code once on Academy
    Then Academy opens the first-code owner's same verified account with a secure host-only session and no readable auth tokens
    When an independent Academy guest submits the password set before the owner's first sign-in code
    Then the preverification password receives only the generic refusal and grants no guest session or profile access
    # Academy projection of the preceding broader EARS-41 scenario; retain it.
    # Native apps/api/test/auth/zitadel-email-verify.e2e-spec.ts:272 retains
    # the real IdP first-sign-in-code/password invalidation round trip.
    # Native apps/api/src/auth/auth.service.spec.ts:1402 owns revoke-all sessions.
    # This browser case establishes no pre-code session and claims no revoke-all proof.

  @EARS-23 @EARS-41 @happy @congress-registration @door:register @host:login @stage-only:login(mail) @rule
  Scenario: A password-less congress account that registers gets the entered password after the code
    Given a uniquely owned passwordless unverified congress signup has its original profile and congress consent observed
    When that congress account registers through Academy with a new policy-conforming password and the accepted platform terms
    Then a different congress registration code is refused without changing the profile, intake or consent and the submitted password still has no private access
    When that congress registrant enters its delivered code once in the requesting Academy tab
    Then the accepted congress registration code opens the same verified profile and a secure BFF session at the account return target
    And the original congress profile, intake and consent survive and exactly one new platform consent is recorded after that code
    And after an explicit logout the congress registrant signs into that same named account with the submitted password
    # NEW live passwordless congress registration: congress-registration.steps.ts.
    # Retain auth.service.spec.ts EARS-23 password installation and missing-
    # consent unit proofs; the native portal EARS-44 congress hand-off journey
    # remains distinct. Academy records platform terms from its read-only statement.

  @EARS-23 @EARS-41 @happy @registration-consent-preservation @door:register @host:login @stage-only:login(mail) @rule
  Scenario: Re-registration never overwrites an existing platform consent
    Given a uniquely owned verified Academy account is logged out with its existing platform consent observed
    When that verified account re-registers through Academy with its mixed-case email, a different password and the read-only accepted terms
    Then fresh addressed re-registration mail is delivered while the original consent and private-access refusal remain unchanged
    When that registrant enters the delivered re-registration code once in the requesting Academy tab
    Then that one code opens the same verified profile and secure session at the account return target without password replay
    And the owned consent row ID, count, version and exact captured timestamp and relevant user mirrors are still identical
    # NEW real read-only persistence proof: registration-consent-preservation.steps.ts.
    # Retain auth.service.spec.ts EARS-23/41 recordMissingConsent proof and the
    # broader app-local registration/mail/accepted-code/session journeys.

  @EARS-23 @failure @registration-duplicate-mail @door:register @host:login @stage-only:login(mail) @rule
  Scenario: Repeated duplicate registrations do not flood the inbox
    Given an Academy email registered by this scenario with a never-registered response observed
    And a fresh re-registration code mail was delivered for the first duplicate Academy submission
    When the visitor submits the Academy registration form for that email again within the real throttle window
    Then no second addressed code mail is sent over the full delivery horizon inside that throttle window
    And the duplicate registration API responses remain indistinguishable from the observed never-registered response
    # NEW browser suppression proof: registration-duplicate-mail.steps.ts.
    # Retain apps/api/src/auth/auth.service.spec.ts EARS-23 suppression and
    # apps/api/test/auth/register.e2e-spec.ts / email-timing.e2e-spec.ts
    # native enumeration/timing proof; the browser changes no throttle lifetime.

  @EARS-24 @EARS-42 @EARS-16 @happy @registration-code-screen @door:register @host:login @stage-only:login(mail) @rule
  Scenario: The post-registration screen is the one code step for new and existing visitors
    Given a new Academy visitor and an already-verified owned visitor with fresh guest browsers
    When both owned visitors submit the Academy registration form and reach its code step
    Then both code screens show check your email, the exact typed address, six cells and disabled resend cooldown
    And each actual Change email control returns to registration with its entered fields and consent state kept
    And neither owned code screen offers a separate Sign in or Reset password block
    And the owned code screens never branch on whether the email was already registered
    # NEW browser Back/draft preservation: registration-code-screen.steps.ts.
    # Retain auth-flow register-door.test.tsx draft/consent contract and API
    # registration privacy proof. The broader app-local re-registration/mail/
    # accepted-code/session journey in auth-journeys.e2e.spec.ts remains intact.

  @EARS-25 @EARS-16 @happy @door:register @quarantine:login(#3771) @rule
  Scenario: Resending a code is enumeration-resistant and fits the account state
    # Production amendment 2026-10-02 (#2553): a resend from any code step re-issues
    # the code that fits the account state for any existing account.
    Given a visitor on a code step requests the code be re-sent
    When the request reaches the BFF for any identifier
    Then the response is indistinguishable in status, body, and timing across unknown, verified and unverified identifiers
    And an unverified account receives a fresh verification code and a verified account a fresh login code
    And an unknown identifier receives nothing
    And an otp.sent audit_ledger row is appended only when a code is actually issued
    And the resend is subject to the EARS-13 rate limits and writes no users or consent row

  @EARS-25 @EARS-16 @happy @verification-resend @door:register @host:login @stage-only:login(mail) @journey
  Scenario: Academy resend delivers the code fitting each account state without a private session
    Given three guest Academy code screens for unique unknown, unverified and verified owned addresses
    When each guest waits for the real cooldown and clicks the actual Academy verification resend control
    Then all three resends return the identical neutral acknowledgement and keep the six-digit guest code screen
    And fresh verification and login mail reach only the respective owned accounts while the unknown mailbox stays silent for 15 seconds
    And all three resend browsers retain no private session or profile access without consuming their reissued codes
    # Narrow Academy delivery/UI projection: verification-resend.steps.ts (#2988).
    # Keep the broader native declaration above. apps/api/test/auth/verify.e2e-spec.ts
    # EARS-25/16 retains timing, issued-only otp.sent audit and no users/consent
    # writes; API abuse tests retain EARS-13 counters/rate limits.
    # packages/auth-flow/src/verify/verify-door.test.tsx retains native resend
    # control/cooldown contracts; accepted-code/session journeys remain distinct.

  @EARS-2 @EARS-16 @failure @phone-only-registration @door:register @host:login @stage-only:login(live-idp) @rule
  Scenario: Phone-only registration is not offered and never 500s
    # Zitadel cannot create a login-capable human without an email (GH #202);
    # email is the primary registration identifier, phone is a post-registration
    # secondary identifier. A phone-only register attempt is rejected as a
    # handled, enumeration-safe failure — never an opaque 500.
    Given an Academy visitor sees email-only registration and owns two phone-only request identifiers
    When the visitor sends both phone-without-email payloads to the real Academy registration BFF
    Then both phone-only requests receive the same generic enumeration-safe failure without identifiers or credentials
    And neither phone-only response is a 500 server error and the visitor still has no private session
    And neither owned submitted phone identifier has an account mirror and the isolated local users total remains unchanged when applicable
    When the same visitor submits the real Academy registration form with a unique valid email as a control
    Then the valid email control reaches its delivered-code step without pre-code private access or any phone registration route
    # NEW browser UI/request-level refusal: phone-only-registration.steps.ts.
    # The email-only form is not forced to submit a phone payload. Real mirror
    # absence is scoped to both submitted phones on local and canonical Stage;
    # the isolated local contour additionally requires unchanged total users.
    # Retain packages/schemas/src/auth/auth.schema.ts RegisterRequestSchema and
    # apps/api/test/auth/register.e2e-spec.ts EARS-2 actual-phone SELECT absence
    # plus DTO/IdP robustness. These native proofs own upstream IdP behavior.

  @EARS-3 @EARS-41 @happy @email-confirmation @door:verify @host:login @stage-only:login(mail) @journey
  Scenario: Verify email with the OTP code
    Given an Academy visitor with a unique never-registered email
    When the visitor submits the Academy registration form with a policy-conforming password and accepted consent versions
    Then the Academy code step has a fresh delivered confirmation code that remains unconsumed
    When the registrant enters the delivered confirmation code once in the original Academy tab
    Then Academy automatically submits that code once and acknowledges verified without exposing credentials
    And confirmation opens webinars and the same email-verified account with a secure host-only session
    # Accepted EARS-41 selects the unverified-account Zitadel verification check.
    # Internal mirror proof: apps/api/test/auth/verify.e2e-spec.ts EARS-3.
    # Exactly one auth.account.verified row, same subject, channel=email, masked:
    # apps/api/test/auth/audit-ledger.e2e-spec.ts EARS-18. No browser ledger reads.
    # Old browser mapping: apps/portal/e2e/auth-journeys.e2e.spec.ts
    # "003 EARS-1/41/10" code/auto-session assertions -> registration.steps.ts.
    # Keep that broader registration/confirmation/logout test intact.

  # EARS-3 / EARS-13 expired email verification code: proven at the API layer,
  # not in this browser suite — apps/api/test/auth/zitadel-email-code-expiry.e2e-spec.ts
  # (CI api-e2e). The registration code the real Zitadel generator issued and the
  # BFF mailer delivered is aged through that generator's live lifetime, read back
  # from the IdP (the CI IdP carries a short lifetime; staging/production keep 3600s),
  # then submitted unchanged: the same generic 400 as a wrong code, no session,
  # exactly one masked auth.account.verify_failed row (0 -> 1), account unverified.
  # A wrong code never stands in for the expired one; a sibling account's fresh
  # code verifies as the control. The browser refusal UI for a refused code is the
  # wrong-code scenario below. OTP attempt-limit accounting stays separate HTTP
  # boundary evidence: apps/api/test/auth/abuse-limits.e2e-spec.ts EARS-13.

  @EARS-5 @EARS-8 @happy @door:login @host:login @stage-only:login(live-idp) @journey
  Scenario: Log in with password and establish a BFF session
    Given the golden doctor "verified-cardiologist" is available for password sign-in
    When that doctor signs in through the Academy password form
    Then the Academy opens the authenticated webinar listing
    And the doctor's own profile is readable through the BFF
    And the browser holds a host-only __Host-ds_session cookie with HttpOnly, Secure, and SameSite=Lax
    And neither the login response nor JavaScript-readable browser stores expose access or refresh tokens
    # API EARS-5/EARS-8 tests own IdP password-check and Redis refresh-token proof.

  # Fingerprint-bound Academy projection (#3060); native binding remains in
  # apps/api/test/auth/session.e2e-spec.ts EARS-8 and design section 3.
  @EARS-8 @failure @session-fingerprint @rule
  Scenario: Academy refuses a copied session cookie from a different browser fingerprint while its owner stays signed in
    Given an owned verified Academy account has its original fingerprint-bound private session
    Then a fresh browser sending that copied cookie with a different user agent receives only generic private-read refusals
    And the original Academy browser still reads the same owner and profile with its unchanged secure session

  @EARS-5 @EARS-16 @failure @door:login @host:login @stage-only:login(live-idp) @journey
  Scenario: Wrong password returns a generic error without a private session
    Given the golden doctor "verified-cardiologist" is available for password sign-in
    When that doctor submits a wrong password through the Academy password form
    Then the Academy shows the generic password sign-in error
    And the refused login sets no BFF session cookie
    And the doctor's private profile is not readable through the BFF
    # API EARS-5 test owns the IdP failed-attempt increment assertion. The browser
    # verifies the live refusal without claiming to read Zitadel's native counter.

  @EARS-5 @EARS-8 @EARS-16 @failure @password-owner-preservation @door:login @host:login @stage-only:login(live-idp) @rule
  Scenario: Academy refuses a wrong password without disturbing the independently authenticated owner
    Given a uniquely owned verified Academy password account keeps its original private session
    When an independent Academy guest submits one wrong password while that owner remains signed in
    Then the correct owned password still signs in that guest as the same Academy doctor
    # Retain the generic wrong-password declaration and native EARS-5/8/16 contracts.
    # This browser projection asserts owner continuity, not provider counters.

  @EARS-8 @EARS-43 @happy @login-unsafe-return @door:login @host:login @stage-only:login(live-idp) @rule
  Scenario: Academy discards an external return target after successful owned-account password login
    Given a uniquely owned verified Academy account has logged out before the unsafe-return login
    When that owner signs in through the actual Academy password form carrying an external HTTPS return target
    Then Academy uses its current local default landing with the same private owner and attempts no external target request
    # 014 EARS-6 platform return-target boundary; Academy projection (#3061).
    # Retain packages/auth-flow/src/login/login-door.test.tsx unsafe-target test
    # and packages/auth-flow/src/verify/verify-door.test.tsx return-target tests.
    # They own parser/door branches; this real browser proves the shipped path.

  @EARS-6 @EARS-8 @EARS-41 @happy @door:login @host:login @stage-only:login(mail) @journey
  Scenario: Passwordless login with an email OTP code
    Given the golden doctor "verified-cardiologist" has a verified email for code sign-in
    When that doctor requests an email login code and submits the delivered code through Academy
    Then the email-code login succeeds and opens the authenticated webinar listing
    And the browser holds a host-only __Host-ds_session cookie with HttpOnly, Secure, and SameSite=Lax
    And the doctor's own profile is readable through the BFF
    And neither the login response nor JavaScript-readable browser stores expose access or refresh tokens

  @EARS-34 @EARS-41 @EARS-16 @happy @login-email-unverified @door:login @host:login @stage-only:login(mail) @rule
  Scenario: An unverified account signs in with the code from the sign-in mail
    # Production amendment 2026-10-02 (#2553): Zitadel cannot arm otp_email for an
    # unverified address, so the verification code travels in the same sign-in mail
    # and entering it verifies the address and signs the user in.
    Given a uniquely owned Academy doctor_guest account awaits email verification with its registration code unconsumed
    When that unverified account requests an email sign-in code through the ordinary Academy code method
    Then that unverified code request acknowledges only otp_sent and grants no private session or profile access
    And fresh addressed code-only sign-in mail delivers six digits for that unverified account without a link
    When that unverified account enters the fresh sign-in mail's six digits once on Academy's code step
    Then Academy opens that same email-verified doctor_guest account with a secure host-only session and no readable auth tokens
    # Retained native challenge proof: apps/api/src/auth/idp/zitadel.idp.spec.ts
    # EARS-34 unverified branch arms no otp_email session-create challenge.
    # apps/api/src/auth/auth.service.spec.ts requestLoginOtp EARS-34 owns
    # issued-code-only OtpSent audit and no users/consent DB write (explodingDb).
    # Its EARS-41 "an unverified account signs in with the code from the sign-in
    # mail" owns exactly one IdentifierVerified/auth.account.verified event.
    # apps/api/test/auth/login-otp.e2e-spec.ts EARS-34/16 owns byte-identical
    # status/body and interleaved triad median timing within 50 ms (30 ms floor).
    # Keep the distinct verified golden EARS-6 browser journey above intact.

  @EARS-5 @EARS-16 @EARS-41 @EARS-42 @happy @login-password-unconfirmed @door:login @host:login @stage-only:login(mail) @rule
  Scenario: A correct password on an unconfirmed address continues on the code step
    Given a uniquely owned Academy registrant left before entering the registration code
    When that registrant returns in another browser and submits the registration password
    Then Academy opens its code step for that address, sends a fresh code and grants no private access
    When that registrant enters a different six-digit code on that step
    Then the step stays with its generic refusal and empty cells and grants no private access
    When that registrant enters the delivered code on that step
    Then Academy opens that registrant's own account with its e-mail confirmed
    And after signing out the same password signs that registrant in without a code
    # A session needs a confirmed e-mail (EARS-5 amended): the password step
    # answers otp_sent with the account's address, never a redirect.

  @EARS-34 @EARS-16 @EARS-41 @EARS-8 @EARS-22 @happy @verified-login-email-code @door:login @host:login @stage-only:login(mail) @rule
  Scenario: A login-email-code request for a verified account arms the challenge unchanged
    Given a uniquely registered and verified Academy doctor_guest account is logged out for an email-code request
    When the owned verified account requests its email login code through the Academy form
    Then the verified-account request shows the neutral six-cell code step without a private session
    And an incomplete four-digit sign-in code is refused in the browser without a login request
    And fresh addressed sign-in mail is delivered for the verified account without verification mail
    When the owned verified account submits that delivered sign-in code
    Then the accepted login code restores a secure private session for the same verified identity
    # Retained native challenge proof: apps/api/src/auth/idp/zitadel.idp.spec.ts
    # EARS-34 verified branch arms the otp_email session-create challenge.
    # apps/api/test/auth/login-otp.e2e-spec.ts EARS-34/16 owns byte-identical
    # status/body and interleaved triad median timing within 50 ms (30 ms floor).
    # The browser projects the verified branch's actual acknowledgement, fresh
    # login mail, absent verification mail and acceptance, not native IdP reads
    # or statistical timing. Keep the golden verified EARS-6 journey distinct.

  @EARS-6 @EARS-17 @EARS-34 @EARS-41 @EARS-42 @happy @login-email-resend @door:login @host:login @stage-only:login(mail) @journey
  Scenario: Academy resends the email login code and accepts the newest delivery for the same owner
    Given a uniquely registered and verified Academy doctor_guest account is logged out for an email-code resend
    When the resend owner requests an initial real Academy email login code with its resend button disabled
    When only that browser's thirty-second login cooldown advances before the actual email resend click
    Then the newest actual email delivery authenticates the same Academy owner through reload and exact logout
    # Actual recipient-bound mail IDs project EARS-6/17; only browser cooldown
    # time advances. No server/provider clock, quota or old-code expiry claim.

  @EARS-6 @EARS-41 @EARS-16 @failure @login-email-code-reuse @door:login @host:login @stage-only:login(mail) @rule
  Scenario: Academy refuses a consumed email login code without disturbing its original session
    Given a uniquely registered and verified Academy doctor_guest account is logged out for an email-code request for consumed-code replay
    When the owned verified account requests its email login code through the Academy form for consumed-code replay
    Then the verified-account request shows the neutral six-cell code step without a private session for consumed-code replay
    And fresh addressed sign-in mail is delivered for the consumed-code owner
    When the owned verified account submits that delivered sign-in code for consumed-code replay
    Then the accepted login code restores a secure private session for the same verified identity for consumed-code replay
    And an independent Academy guest cannot reuse that consumed email code and the original owner survives reload
    # Actual provider single-use projection (#3069), no expiry/window wait.
    # Retain zitadel.idp.spec.ts EARS-6 consumed-challenge native proof and
    # the broader wrong-code/timing and verified-account request journeys.

  @host:academy @EARS-6 @EARS-8 @EARS-16 @EARS-41 @failure @login-email-code-isolation @door:login @host:login @stage-only:login(mail) @rule
  Scenario: Academy isolates two live email login codes by their rightful accounts
    Given two owned Academy doctors verify fresh registrations for email login isolation
    When both owned doctors retain distinct actual email login codes requested through Academy
    And doctor B submits doctor A's live email login code and receives a generic refusal without a session
    Then both retained email login codes still authenticate their rightful owners and preserve their identities through reload

  @EARS-34 @EARS-16 @failure @login-email-nonexistent @door:login @host:login @stage-only:login(mail) @rule
  Scenario: A login-email-code request for a nonexistent identifier is a silent no-op
    Given a unique unknown Academy address and owned unverified and verified login-code observations
    When the fresh Academy visitor requests an email login code for the unique unknown address
    Then the unknown request matches both owned account states in neutral status, body, and six-digit code-entry controls
    And no mail reaches the unique unknown address throughout the full 15-second delivery window
    And the unknown code request grants no private browser session or profile access
    # Retained native no-challenge/no-mail proof: apps/api/src/auth/idp/zitadel.idp.spec.ts
    # EARS-34 unknown branch. apps/api/src/auth/auth.service.spec.ts requestLoginOtp
    # EARS-34 owns no OtpSent audit and no users/consent DB write (explodingDb).
    # apps/api/test/auth/login-otp.e2e-spec.ts EARS-34/16 owns byte-identical
    # status/body and interleaved triad median timing within 50 ms (30 ms floor).
    # The browser binds each real request to its intended email/channel and proves
    # public UI, absent addressed mail and private access, without native reads or
    # statistical timing probes. Keep the golden verified EARS-6 journey intact.

  @EARS-7 @EARS-14 @happy @login-sms-budget @door:login @host:login @stage-only:login(sms) @journey
  Scenario: Login with an SMS OTP code within the toll-fraud budget
    Given a verified doctor_guest user whose phone is under all SMS thresholds
    When the user requests an SMS login code and submits the correct code
    Then a BFF session is established
    # #3771: bound in login-sms-confirmed.steps.ts. Which IdP check verified
    # the code is not visible to a browser: the rule below.

  @EARS-7 @happy @rule @proof:unit @proof:api
  Scenario: An SMS login code is verified through Zitadel's otp_sms check
    Given a verified doctor_guest user whose phone is under all SMS thresholds
    When the user requests an SMS login code and submits the correct code
    Then Zitadel otp_sms verifies it
    # apps/api/src/auth/idp/zitadel.idp.spec.ts EARS-7 «loginWithSmsOtp happy
    # path verifies with the otpSms check»; apps/api/test/auth/login-otp.e2e-spec.ts
    # EARS-7 (the SMS code request and sign-in through the sign-in host).

  @host:academy @EARS-7 @EARS-8 @EARS-16 @EARS-41 @failure @login-sms-code-reuse @door:login @host:login @stage-only:login(sms) @rule
  Scenario: Academy refuses a consumed SMS login code without disturbing its confirmed-phone owner
    Given an owned Academy consumed-code doctor verifies email and confirms a fresh phone through the account UI
    When that consumed-code doctor logs out and requests one delivered SMS login code as an Academy guest
    And the consumed-code guest enters the actual six-digit SMS login code and it auto-submits
    Then an independent Academy guest cannot reuse the consumed SMS login code and its confirmed-phone owner survives reload

  @EARS-7 @EARS-8 @happy @login-sms-confirmed @door:login @host:login @stage-only:login(sms) @journey
  Scenario: Academy signs in the same owned doctor with the confirmed phone SMS code
    Given an owned Academy doctor verifies email and confirms a fresh phone through the real account UI
    When that doctor logs out and requests an SMS sign-in code as a genuine Academy guest
    And the guest enters the actual six-digit SMS login code and it auto-submits
    Then the SMS session belongs to that same confirmed-phone Academy doctor and logout removes private access
    # Narrow browser projection: real registration, phone confirmation, addressed
    # session.otp.sms.challenged delivery, code acceptance and same-identity session.
    # Native apps/api/test/auth/login-otp.e2e-spec.ts owns IdP check delegation
    # and the global budget breaker; apps/api/src/auth/sms-budget/
    # sms-budget.service.spec.ts owns EARS-14 per-phone, IP and ASN thresholds.
    # This journey neither exhausts nor claims to inspect fraud-budget counters.

  @host:academy @EARS-7 @EARS-8 @EARS-16 @EARS-41 @EARS-58 @failure @login-sms-code-isolation @door:login @host:login @stage-only:login(sms) @rule
  Scenario: Academy refuses another doctor's live SMS login code and preserves both rightful codes
    Given two owned Academy doctors verify email and confirm distinct phones for SMS login isolation
    When both owned doctors retain distinct actual SMS login codes requested through Academy
    And doctor B submits doctor A's live SMS login code and receives a generic refusal without a session
    Then both retained SMS login codes still authenticate their rightful owners and preserve their identities through reload

  @EARS-7 @EARS-8 @EARS-41 @EARS-16 @failure @login-sms-code-refusal @door:login @host:login @stage-only:login(sms) @rule
  Scenario: Academy refuses a wrong SMS login code and accepts the retained real code for the same owner
    Given an owned Academy SMS-code refusal doctor verifies email and confirms a fresh phone
    When that owned refusal doctor logs out and retains the newly delivered SMS login code
    And the SMS login guest submits a different valid six-digit code and receives the generic refusal
    And the refused SMS login guest enters the retained actual code without requesting another
    Then the recovered SMS login session persists for the same confirmed-phone doctor through reload
    # Narrow browser projection: delivered login challenge, generic wrong-code refusal,
    # cleared/refocused code field, retained-code recovery and same-owner session.
    # Native apps/api/test/auth/login-otp.e2e-spec.ts owns IdP delegation and timing;
    # sms-budget.service.spec.ts owns EARS-14 thresholds. No exhaustion or expiry claim.

  @EARS-14 @failure @door:login @quarantine:login(#3771) @rule
  Scenario: SMS send refused when the daily budget circuit-breaker is open
    Given the global daily SMS budget has been exhausted
    When a user requests an SMS login code
    Then no SMS is sent to the provider
    And a generic "try again later" response is returned

  @EARS-17 @happy @implemented @captcha-on-demand @door:login @host:login @stage-only:login(captcha) @rule
  Scenario: A protected auth send executes an invisible challenge only on demand
    Given no permanent CAPTCHA checkbox is rendered in the auth form
    When a visitor submits registration, requests an initial login or reset code, or clicks any code resend
    Then the portal executes a fresh provider-native invisible SmartCaptcha check
    And provider challenge UI appears only if Yandex requires interaction
    And the first success callback resumes that pending action exactly once with the fresh token
    And duplicate callbacks or a previously used token cannot replay the action
    # Browser policy projection: observed supported captcha.js adapter; real send doors.
    # BOTOFF proves distinct probe-token bytes; BOTON retains the accepted test token
    # and proves fresh per-send execution/instance. Synthetic provider interaction
    # proves frontend orchestration, not Yandex challenge UI or token freshness.

  @EARS-17 @happy @implemented @captcha-threshold @default-auth-limits @door:login @quarantine:login(#3780) @rule
  Scenario: Password login challenges only after the backend threshold
    Given a visitor has entered an identifier and password
    When the visitor submits password login before the failed-login threshold
    Then the portal sends the login request without requesting CAPTCHA
    When the backend returns BOT_PROTECTION_REQUIRED after the threshold
    Then the portal executes a fresh invisible challenge
    And a successful solve retries the captured original login values exactly once

  @EARS-17 @happy
  @implemented @captcha-confirmation @door:login @host:login @stage-only:login(captcha) @rule
  Scenario: Proving a code or completing reset is not challenged again
    Given a visitor already requested a verification, login, or reset code through a protected action
    When the visitor submits that verification code or login OTP, or completes password reset
    Then the portal sends the confirmation without requesting CAPTCHA
    When the visitor explicitly asks to resend a code
    Then the portal executes a new invisible check and uses a fresh token for that resend

  @EARS-17 @failure @captcha-failure @default-auth-limits @door:login @quarantine:login(#3780) @rule
  # S067: deterministic provider lifecycle; application requests stay real.
  Scenario: CAPTCHA failure is truthful, terminal, theme-aware, and non-destructive
    Given the invisible widget uses the portal's resolved light or dark theme and follows a live theme change
    When its token expires, Yandex rejects it, its script or network fails, or an incomplete challenge closes
    Then the pending action is not sent or replayed
    And the widget and one-time token are reset for a fresh attempt
    And the portal preserves entered form values and shows localized CAPTCHA-specific feedback
    And a later successful solve clears only the CAPTCHA-specific feedback

  @EARS-8 @EARS-9 @happy @session-explicit-refresh @rule
  Scenario: Academy explicitly refreshes the same private session through its real provider
    Given a uniquely owned verified Academy account has a real private session for explicit refresh
    When that Academy browser explicitly refreshes its actual provider-backed session
    Then a cookie-free Academy browser cannot refresh while the original refreshed owner remains signed in
    # Native refresh/logout and session-service tests retain token-chain and expiry invariants.
  @EARS-9 @happy @rule
  Scenario: Refresh rotation issues a new access token
    Given an authenticated session whose access token has expired
    When the client makes a request with the valid session cookie
    Then the refresh token is rotated single-use
    And a new access token is issued

  @EARS-9 @failure @rule
  Scenario: Replaying a consumed refresh token invalidates the chain
    Given a refresh token that has already been rotated once
    When that consumed refresh token is presented again
    Then the entire refresh chain is invalidated
    And the session is revoked
    And a RefreshReuseDetected event is appended to audit_ledger

  @EARS-10 @happy @journey
  Scenario: Logout revokes the session
    Given the golden doctor "verified-cardiologist" is signed in
    And the doctor has an active Academy profile and session cookie
    When the doctor logs out from the Academy account
    Then the Academy returns to its home page
    And the logout response clears the __Host-ds_session cookie
    And the old session cookie cannot read the doctor's private profile

  @EARS-10 @happy @logout-session-isolation @rule
  Scenario: Academy logout revokes only its requested independently established session
    Given a uniquely owned verified Academy account has two independently password-authenticated browser sessions
    When the first Academy session logs out and its retained cookie is replayed from that same browser
    Then only that first session is revoked while the second unchanged Academy session and private account survive reload
    # Amendment 2026-10-21 (#3006, EARS-10): still holds under one sign-out - each
    # independently authenticated browser holds its own shared sign-in-host session,
    # so the sign-out ends only the first browser's sessions.
    # Native session-service tests retain server-side revocation/audit contracts.
    # Retain the broader account-control logout scenario above.

  @EARS-11 @EARS-16 @happy @door:reset @host:login @stage-only:login(mail) @rule
  Scenario: Password reset request is enumeration-resistant
    When a guest requests password resets through Academy for a seeded and a unique unregistered email
    Then both reset requests have identical acknowledgements and complete-step controls without a private session
    And fresh reset mail reaches only the seeded email while the unregistered email receives no mail for 15 seconds

  @EARS-12 @happy @password-reset-complete @door:reset @host:login @stage-only:login(mail) @journey
  Scenario: Completing a password reset revokes existing sessions and auto-logs-in
    Given a uniquely registered Academy account has two independently authenticated sessions
    When that account completes the Academy reset form with its fresh delivered code and a new password
    Then reset completion opens the same account directly with a fresh secure host-only session and no exposed tokens
    And both original sessions lose profile access while the new password signs in and the old password is refused
    # PasswordResetCompleted evidence: apps/api/src/auth/auth.service.spec.ts EARS-12.
    # API session proof: apps/api/test/auth/password-reset.e2e-spec.ts EARS-12.

  @EARS-12 @EARS-16 @failure @password-reset-code-reuse @door:reset @host:login @stage-only:login(mail) @rule
  Scenario: Academy refuses a consumed password reset code and preserves the accepted password
    Given a uniquely owned verified Academy account completes a delivered password reset once
    When a guest Academy browser replays that consumed reset code with a different private password
    Then the accepted password still opens the same Academy account while the replay password cannot sign in
    # One-time delivered-code proof; native EARS-12 reset/session and EARS-16
    # generic failure contracts remain in apps/api/test/auth/password-reset.e2e-spec.ts.

  @EARS-35 @EARS-12 @happy @password-reset-complete @door:reset @host:login @stage-only:login(mail) @rule
  Scenario: A proven password reset marks the email verified and unblocks login-by-code
    Given a uniquely registered Academy account remains on verification with its confirmation code unconsumed
    When that account completes the Academy reset form with its fresh delivered code and a new password
    Then the same account profile is email-verified immediately after reset before any login-code request
    When the recovered account logs out and submits its fresh delivered Academy email login code
    Then the delivered login code opens that same account with a new secure host-only session
    # Internal IdP/mirror/terminal auth.account.verified evidence:
    # apps/api/test/auth/password-reset.e2e-spec.ts EARS-35 and
    # apps/api/src/auth/idp/zitadel.idp.spec.ts EARS-35 wire-shape tests.
    # EARS-41 also verifies on code login; the pre-login profile read isolates reset.

  @EARS-35 @EARS-16 @failure @password-reset-complete @door:reset @host:login @stage-only:login(mail) @rule
  Scenario: A failed reset mutates nothing, including verification state
    Given a uniquely registered Academy account remains on verification with its confirmation code unconsumed
    When that account completes the Academy reset form with its guaranteed different six-digit code and a new password
    Then the Academy reset form rejects the code generically without a session or private profile access
    # Internal EARS-35/16 evidence: apps/api/src/auth/auth.service.spec.ts
    # "a bad reset code preserves credentials, sessions and verification" proves
    # unchanged credentials, sessions and IdP/mirror verification, and permits
    # PasswordResetFailed only: no reset-completed, login-success or terminal
    # account-verification audit effects. The browser cannot read this state.
    # Mirror persistence: apps/api/test/auth/password-reset.e2e-spec.ts EARS-35/16.
    # This case proves a bad code, not expiry or a browser timing bound.

  @EARS-13 @happy @door:login @quarantine:login(#3771) @rule
  Scenario: A successful login forgives the per-user rate-limit window
    Given a user who has made several failed login attempts within the per-user window
    When the user then submits the correct credentials within the window and succeeds
    Then the per-user rate-limit window for that identifier is cleared
    And a subsequent attempt for that identifier is not throttled
    But the per-IP and per-ASN windows are not forgiven

  @EARS-13 @EARS-5 @EARS-8 @EARS-16 @happy @login-counter-reset @default-auth-limits @door:login @quarantine:login(#3780) @rule
  Scenario: Academy successful password login clears the same identifier's real rate window
    Given a unique verified Academy account starts the real login-counter journey as a guest
    When two real Academy password refusals are followed by the owner's successful password login
    Then after logout ten same-identifier reset requests are admitted and the eleventh is throttled within the original window
    # Default-limit local contour only; stage raises the per-account ceiling.
    # Native per-IP/per-ASN no-forgiveness: apps/api/test/auth/abuse-limits.e2e-spec.ts EARS-13.

  @EARS-13 @EARS-12 @EARS-8 @EARS-16 @happy @reset-counter-forgiveness @default-auth-limits @door:reset @quarantine:login(#3780) @rule
  Scenario: Academy password reset completion clears the same identifier rate window
    Given a unique verified Academy reset-forgiveness owner starts as a guest
    When two real Academy password refusals precede that owner's delivered email reset completion
    Then after reset logout ten real same-owner requests are admitted and the eleventh is throttled inside the original window
    # Native default-limit local contour; ordinary stage C6 excludes this tag.
    # Per-IP/per-ASN coverage stays in abuse-limits.e2e-spec.ts EARS-13.

  @EARS-15 @failure @door:login @quarantine:login(#3771) @rule
  Scenario: Repeated wrong passwords are throttled, never locked
    Given a doctor_guest user signed in on another device
    When a wrong password is submitted for the user more often than the per-user window allows
    Then the next password login is refused with the generic throttled response
    And auth.login.failure is recorded with reason throttled
    And the user's session on the other device stays signed in
    And one notification email is sent for the tripped window
    And after the window resets the correct password signs in

  @EARS-19 @happy @rule @proof:api
  Scenario: The daily full sweep closes a divergence the change pass missed
    Given a Zitadel user whose creation the change pass did not bring to the mirror
    When the daily full sweep runs
    Then the missing doctor_guest UserMirror row is created
    And the role grant is ensured

  @EARS-26 @happy @rule
  Scenario: An orphaned session self-heals its mirror on the next authenticated read
    Given a doctor_guest user with a valid BFF session
    And the user's UserMirror row is absent while the IdP session stays alive
    When the user requests an authenticated mirror-backed surface
    Then the UserMirror row is re-materialized from the IdP with the doctor_guest grant
    And the request is served normally instead of the generic 401
    And the portal never enters the silent /login to /account redirect carousel

  @EARS-26 @EARS-16 @failure @rule
  Scenario: An unauthenticated read heals nothing and stays generic
    Given no session cookie
    When a client requests an authenticated mirror-backed surface
    Then the response is the generic 401
    And no UserMirror row is created

  @EARS-27 @happy @rule
  Scenario: An authenticated user reads their own profile
    Given an authenticated doctor_guest session
    When the user requests GET /v1/me/profile
    Then the response carries the subject's own email, emailVerified, phone, phoneVerified, and displayName from the users mirror
    And no write is performed

  @EARS-27 @EARS-16 @failure @rule
  Scenario: An unauthenticated profile read gets the generic auth outcome
    Given no session cookie
    When a client requests GET /v1/me/profile
    Then the response is the same generic 401 as the other /v1/me/* reads
    And no profile data is disclosed

  @EARS-27 @EARS-28 @happy @host:academy @two-owner-profiles @rule
  Scenario: Two Academy browsers retain only their own profile identities through reload and logout
    Given two independently registered and email-verified Academy browsers have distinct names saved through their account forms
    When both Academy browsers reload their actual account documents
    Then each browser retains only its own verified profile and signing out either owner leaves the other isolated
    # Native profile.e2e-spec.ts retains database no-write coverage.

  @EARS-28 @happy @browser @account-profile-surface @journey
  Scenario: The /account page renders the profile surface instead of raw claims
    Given an authenticated doctor_guest user with a verified email and no attached phone
    When the user opens the /account page
    Then the page renders avatar initials and the display name with inline edit
    And the email is shown with its verified state
    And the phone row shows the explicit "не указан" state
    And a change-password action hands off to the existing /reset flow
    And a link to "Мои события" and a sign-out action are present
    And no raw session claim (sub, roles array, raw mfa boolean) appears anywhere in the page

  @EARS-28 @happy @host:academy @inline-display-name-edit @journey
  Scenario: Inline display-name edit persists through the existing endpoint
    Given a uniquely registered verified Academy account is on its own account page for inline name editing
    When the owned user edits the display name inline and confirms the new value
    Then the ordinary inline edit succeeds through the existing authenticated display-name PUT endpoint
    And a real account document reload and fresh profile read preserve that owned identity's name and avatar initials
    # NEW real persistence proof: display-name-edit.steps.ts. Retain mocked
    # trimming, Enter/Escape, header and accessibility coverage; an optimistic
    # render alone does not prove persistence after a real document reload.

  # Retained Academy baseline projection (#3220).
  # Native account-cabinet.test.tsx and display-name.e2e-spec.ts remain retained.
  @host:academy @EARS-16 @EARS-27 @EARS-28 @happy @display-name-cancel @host:login @stage-only:login(live-idp) @rule
  Scenario: Academy Escape cancels an unsaved profile name without a write
    Given a uniquely registered verified Academy account has an original display name saved through its account form
    When that Academy owner enters a different inline display-name draft and presses Escape
    Then Escape restores the saved name without a display-name PUT and fresh profile and document reload preserve the original identity

  # Retained Academy baseline projection (#3221).
  # Native account-cabinet Enter/Escape and display-name API trim/no-write tests stay retained.
  @EARS-16 @EARS-27 @EARS-28 @happy @host:academy @display-name-trim @host:login @stage-only:login(live-idp) @rule
  Scenario: Academy persists the trimmed Unicode profile name after Enter and reload
    Given a uniquely registered verified Academy account is ready to submit a padded Unicode name by Enter
    When the owned Academy user submits a space-padded Unicode display name with Enter
    Then exactly one authenticated display-name PUT carries only the trimmed Unicode name and is accepted
    And fresh profile and real account reload preserve the trimmed name, owner identity and Unicode initials

  @EARS-29 @happy @verification-mail @door:register @host:login @stage-only:login(mail) @rule
  Scenario: The verification code email is composed and sent by the BFF mailer, code-only
    Given a fresh owned Academy registration is completed in its requesting tab without consuming a code
    When the real BFF verification mail arrives for that owned Academy registration
    Then exactly one email of any purpose is addressed to that owned registrant over the full delivery horizon
    And the delivered BFF verification email is branded with a leading six-digit subject code and that code in both bodies
    And the delivered verification email has no link, button or navigation URL in any block including its footer
    And its HTML and plain text show the same real code, one-hour expiry and requesting-tab instruction
    When the registrant rejects a different code and enters that delivered verification code once in the same Academy tab
    Then only that delivered code opens the same email-verified owned Academy account with a secure BFF session and the account return target
    # Native returnCode / "Zitadel itself sends no email" mechanism ownership:
    # apps/api/test/auth/zitadel-email-verify.e2e-spec.ts:192 remains retained.
    # This browser binds real registration, strict fresh addressed mail and the
    # no-second-mail horizon; it observes no provider HTTP or internal SMTP.
    # Keep the broader portal registration/confirmation/session journeys intact.

  @EARS-29 @happy @door:reset @quarantine:login(#3771) @rule
  Scenario: The password-reset code email is BFF-sent and link-free
    Given a user requests a password reset for an existing identifier
    When Zitadel returns the reset code to the BFF via returnCode
    Then Zitadel itself sends no email
    And the BFF mailer sends the branded code-only reset email with no link or button
    And the user completes the reset by typing the code on the /reset screen

  # Academy projection of existing identifier-bound reset checks (#3162).
  # App-local test: none -> 003 EARS-11/12/16/35 -> dedicated shared steps;
  # deleted duplicate: none. Both original addressed challenges are retained.
  @EARS-11 @EARS-12 @EARS-16 @EARS-35 @failure @email-reset-account-isolation @door:reset @host:login @stage-only:login(mail) @rule
  Scenario: Academy rejects another doctor's live email reset code and preserves both rightful reset challenges
    Given two owned verified Academy doctors retain distinct live email password reset codes
    When the second doctor's reset form submits the first doctor's retained email code with a different password
    Then both original email reset owners keep their identities and the second doctor's password is unchanged
    When each email reset owner submits their own same retained code and a new password without requesting another challenge
    Then both new passwords sign in only their original verified doctors before all owned email reset isolation sessions are logged out

  @EARS-11 @EARS-12 @EARS-17 @EARS-35 @happy @reset-email-resend @door:reset @host:login @stage-only:login(mail) @rule
  Scenario: Academy resends the email password-reset code and completes the newest delivery for the same owner
    Given a uniquely registered verified Academy doctor is logged out for an email reset resend
    When the reset resend owner requests a real email password reset and observes disabled resend
    And only the reset browser cooldown advances before one real email reset resend restarts it
    Then the newest delivered reset code changes only that owner's password and both owned sessions log out
    # Retained Academy baseline only; delivery freshness uses recipient-bound IDs.
    # Browser time advances, never server/provider clocks or quota counters.

  @EARS-29 @EARS-12 @happy @password-reset-mail @door:reset @host:login @stage-only:login(mail) @journey
  Scenario: Academy receives the code-only password-reset mail and completes the real reset
    Given a uniquely registered verified Academy account is owned for a reset-mail journey with its original password
    When that owned account requests a reset through the real Academy form with the account return target
    Then the fresh recipient-bound reset mail has a leading six-digit code matching both complete branded bodies and footer
    And both complete reset-mail bodies state the real one-hour lifetime and already-open requesting-tab instruction without any navigation
    When a different six-digit reset code is generically refused without private access or changing that owned account's password
    And the owned requester confirms the rejected reset digits are cleared and submits the delivered mail code once with a distinct valid new password
    Then the reset opens that same verified account at its return target and only the new password signs in from an independent guest
    # This Academy projection observes received mail and a real reset journey.
    # Retain the broader provider-returnCode/no-native-mail case above and its
    # native wire proof in apps/api/src/auth/idp/zitadel.idp.spec.ts:895.
    # Reset/session ownership remains in apps/api/test/auth/password-reset.e2e-spec.ts.

  @EARS-29 @EARS-34 @happy @door:login @quarantine:login(#3771) @rule
  Scenario: Unverified-account sign-in receives the sign-in code mail
    Given an existing account has an unverified email
    When its owner requests an email sign-in code
    Then the BFF sends the verification code in the sign-in code mail on the existing shared mailer layout
    And HTML and plain text show the code, its lifetime and the instruction to use the already-open requesting tab
    And no link, button or navigation URL appears in any email block
    And the code is six digits, its lifetime owned by Zitadel

  @EARS-23 @EARS-29 @happy @door:register @quarantine:login(#3771) @rule
  Scenario: The re-registration mail is a code mail on the shared layout
    Given registration targets an existing account
    When the BFF composes the re-registration mail
    Then the mail uses the existing shared mailer layout and carries the code
    And HTML and plain text say the address is already registered, adding «Ваш пароль не изменился» only for a verified account with a password and otherwise that the entered password will be saved after the code
    And neither body contains a link, button or navigation URL

  @EARS-31 @EARS-32 @happy @rule
  Scenario: Postbox acceptance stops the chain
    Given real mode explicitly selects a complete Postbox SMTP primary
    And the mail.ru reserve and Resend are enabled and configured
    When the BFF sends a verification or reset email to any recipient domain
    Then only Postbox is called
    And its final SMTP 2xx to the end-of-data sequence is recorded as provider acceptance, not delivery or Inbox placement
    And the terminal outcome is accepted-by-postbox with the actual provider label

  @EARS-31 @EARS-45 @EARS-32 @happy @rule
  Scenario: A definitive Postbox failure is delivered through mail.ru
    Given the mail.ru reserve is enabled with its own complete credentials
    And Postbox returns a definitive pre-acceptance "451 Ratelimit exceeded" rejection
    When the BFF mailer dispatches a verification or reset email
    Then mail.ru is called once with the same code and identical UTF-8 content
    And a mail.ru final 2xx is recorded as accepted-by-mail.ru
    And Resend is not called

  @EARS-31 @EARS-45 @EARS-32 @happy @rule
  Scenario: Postbox and mail.ru provider failures are delivered through Resend
    Given the mail.ru reserve and Resend are enabled and configured
    And Postbox and mail.ru both end in provider-failure
    When the BFF mailer dispatches a verification or reset email
    Then Resend is called once with the same code and identical content and click and open tracking off
    And a Resend 2xx is recorded as accepted-by-resend
    And one redacted event per attempt names the actual provider and its outcome class

  @EARS-31 @EARS-45 @EARS-16 @failure @rule
  Scenario: Every channel failing is recorded and never leaks into the API response
    Given every enabled channel ends in provider-failure
    When a registration triggers the verification email
    Then the chain terminal outcome is exhausted with sanitized provider-code diagnostics
    And the API response stays enumeration-safe in status, body and timing
    And the visitor can recover via the verify resend affordance

  @EARS-45 @EARS-16 @failure @rule
  Scenario Outline: A permanently refused recipient stops at the first channel
    Given Postbox refuses the recipient address with <refusal>
    And the mail.ru reserve and Resend are enabled and configured
    When the BFF mailer dispatches a verification or reset email
    Then neither mail.ru nor Resend is called
    And the terminal outcome is stopped-recipient-permanent
    And the API response stays enumeration-safe in status, body and timing

    Examples:
      | refusal                                  |
      | an enhanced status 5.1.1 on the RCPT TO reply |
      | an enhanced status 5.1.6 on the RCPT TO reply |

  @EARS-45 @happy @rule
  Scenario Outline: A refusal that is not a recipient-address status moves to the next channel
    Given Postbox answers <reply>
    And the mail.ru reserve is enabled with its own complete credentials
    When the BFF mailer dispatches a verification or reset email
    Then the attempt is a provider-failure and mail.ru is called next

    Examples:
      | reply                                    |
      | RCPT TO with "550 5.7.1"                 |
      | RCPT TO with a bare "550", no enhanced code |
      | MAIL FROM with "553 5.1.8"               |

  @EARS-45 @failure @rule
  Scenario: A lost acknowledgement after the end-of-data sequence stops the chain
    Given Postbox received the complete end-of-data sequence
    And no final reply arrives before the attempt ends by timeout or connection loss
    And the mail.ru reserve and Resend are enabled and configured
    When the BFF mailer dispatches a verification or reset email
    Then no further channel is called and nothing is resent
    And the terminal outcome is stopped-ambiguous

  @EARS-45 @failure @rule
  Scenario: An unknown SMTP phase is treated as ambiguous
    Given Postbox ends with a timeout the adapter cannot place before or after the end-of-data sequence
    When the BFF mailer dispatches a verification or reset email
    Then no further channel is called and nothing is resent
    And the terminal outcome is stopped-ambiguous

  @EARS-45 @happy @rule
  Scenario Outline: A failure before the message body was committed is definitive
    Given the mail.ru reserve is enabled with its own complete credentials
    And Postbox ends with <failure> before the end-of-data sequence was written
    When the BFF mailer dispatches a verification or reset email
    Then the attempt is a provider-failure and mail.ru is called next

    Examples:
      | failure                                  |
      | connection refused                       |
      | a TLS failure                            |
      | an AUTH 535 rejection                    |
      | a 4xx reply                              |
      | a timeout or connection loss before data |

  @EARS-31 @EARS-46 @happy @rule
  Scenario: A disabled mail.ru reserve is skipped and not counted as reserve
    Given the mail.ru enable switch is off even though its credentials exist
    When Postbox ends in provider-failure
    Then mail.ru is not called and the chain continues to Resend if enabled and configured
    And the terminal event counts the skipped channel
    And the readiness statement for mail.ru is disabled and it is not reported as operational reserve

  @EARS-31 @failure @rule
  Scenario: An enabled mail.ru reserve with incomplete credentials is a startup error
    Given the mail.ru enable switch is on
    And one of its credentials or its sender is missing
    When the application validates the mailer configuration at startup
    Then it raises a sanitized configuration failure instead of silently skipping the channel
    And neither Mailpit nor any real provider receives a send

  @EARS-31 @failure @rule
  Scenario Outline: Invalid real configuration cannot fall through to another sender
    Given real delivery mode is selected by the flag or environment
    And the configuration is <invalid>
    When the mailer validates or dispatches the send
    Then it raises a sanitized configuration failure
    And neither Mailpit nor any real provider receives the send

    Examples:
      | invalid                                       |
      | missing the primary discriminator             |
      | an unknown provider                           |
      | a provider and host mismatch                  |
      | missing primary credentials or sender         |
      | enabled Resend without valid credentials      |
      | a mail.ru reserve identical to the primary    |

  @EARS-31 @EARS-46 @happy @rule
  Scenario: Channels have independent credentials and only verified channels are reserve
    Given the primary uses IDP_SMTP_REAL_* and the mail.ru reserve uses its own MAILER_FALLBACK_SMTP_* set
    When readiness is evaluated without sending any message
    Then each channel reports disabled, absent, configured-unverified, probe-failed or verified
    And only a channel whose authenticated handshake or key check succeeded counts as operational reserve
    And a Resend sending-only key answering restricted_api_key 401 is verified while an invalid key is probe-failed
    And the statement contains no secret, credential or recipient address

  @EARS-31 @happy @rule
  Scenario: Rollback is configuration only and explicit intercept remains deliberate
    Given the chain is Postbox, mail.ru and Resend
    When the mail.ru enable switch is turned off
    Then the chain is Postbox then Resend
    When both reserve switches are off
    Then only Postbox is used
    When the primary is switched back to mail.ru
    Then the mail.ru reserve switch must be off or startup fails
    When intercept mode is explicitly selected instead
    Then only the configured Mailpit intercept receives the next email

  @EARS-31 @EARS-45 @EARS-30 @EARS-32 @failure @rule
  Scenario Outline: A stalled transport terminates and cannot report late success
    Given a local transport stalls at <phase>
    When the configured phase or whole-attempt deadline expires
    Then the owned socket or HTTP operation is cancelled and timers are cleared
    And a late connection handoff is destroyed and cannot transmit the message
    And a late success callback cannot overwrite the terminal local outcome
    And the chain continues only if the end-of-data sequence or HTTP request had not been sent
    And no automatic failover occurs when remote acceptance is uncertain
    And diagnostics contain no recipient, subject, body, credential or one-time code

    Examples:
      | phase                               |
      | SMTP connect or greeting            |
      | SMTP socket inactivity              |
      | SMTP whole-send absolute deadline   |
      | HTTP connection or response headers |
      | HTTP response-body consumption      |

  @EARS-31 @EARS-16 @failure @rule
  Scenario: Total chain budget expiry cancels the in-flight attempt
    Given Postbox and mail.ru end in provider-failure after consuming their deadlines
    And the Resend attempt is still in flight when the 40 s total budget expires
    When the budget expires
    Then the Resend fetch is aborted and its timers are cleared
    And the in-flight attempt is classified by its phase and no further channel is tried
    And the terminal outcome is stopped-budget
    And a late Resend 2xx cannot report success
    And the API response timing is unchanged because the send is detached

  @EARS-31 @EARS-32 @failure @rule
  Scenario: Provider acceptance does not trigger resend when mailbox placement is poor
    Given Postbox accepted a message with a final SMTP 2xx
    When a received artifact reports DKIM timeout or Junk placement
    Then the mailer does not automatically resend or call any other channel
    And the received-header investigation remains separate from synchronous acceptance
    And TrustedSenderList-assisted Inbox placement is not counted as an unassisted pass

  @EARS-6 @EARS-31 @happy @door:login @quarantine:login(#3771) @rule
  Scenario: Login OTP uses the existing BFF mailer and shared code-only layout
    Given a verified account and the existing mailer delivery configuration
    When a verified user requests an email login OTP
    Then the BFF obtains the six-digit code through otpEmail returnCode
    And Zitadel sends no native email
    And the existing BFF mailer sends the code using the shared layout through the Postbox → mail.ru → Resend chain
    And HTML and plain text state a five-minute lifetime and entry in the already-open requesting tab
    And neither body nor footer contains a button, anchor or navigation URL
    And the code remains server-only outside the email and is never persisted or logged
    And the same code completes the existing Zitadel session verification and BFF session flow

  @EARS-6 @EARS-31 @failure @rule
  Scenario: A successful native SMTP write without converged readback cannot activate a release
    Given a candidate SMTP create or activation returned success
    And its projected metadata or active ID does not match the intended configuration
    When the bounded convergence budget expires
    Then deployment fails before replacing the running application
    And any changed native selection is restored to the retained original ID
    And a profile test response alone is not treated as native delivery proof

  @EARS-6 @EARS-31 @happy @rule
  Scenario: Runtime reconciliation selects the configured real provider after deployment
    Given the new application explicitly selects Postbox with matching native profile metadata
    When startup, SDK synchronization or any flag change triggers real-email reconciliation
    Then runtime selects the separate Postbox profile without rewriting mail.ru
    And deployment verifies the active Postbox ID after the application is ready
    And SMS reconciliation and nonproduction intercept behavior remain unchanged

  @EARS-6 @EARS-31 @happy @rule
  Scenario: A controlled rollback uses the retained mail.ru identity
    Given the separate Postbox profile is active
    When controlled rollback restores the coherent previous configuration
    Then deployment reactivates the original mail.ru ID without updating its credentials
    And a real native notification and a BFF send are verified through mail.ru
    And both profile IDs remain available without duplicate creation

  @EARS-30 @failure @rule
  Scenario: The one-time code never reaches the logs
    Given a verification or reset send with any outcome including success, failover, and total failure
    When the BFF logs, audits, or reports on the send
    Then no log line, trace, error report, or audit_ledger row contains the one-time code

  @EARS-33 @happy @rule
  Scenario: With the suppression toggle on, a synthetic-tagged send is dropped before the relay
    Given the synthetic-send suppression toggle is on
    And the reserved synthetic recipient domain is "@loadtest.invalid"
    When the BFF dispatches a verification, reset, or OTP send to a recipient at the synthetic domain
    Then the send is dropped before any relay or provider call
    And no real email or SMS leaves the platform
    And a synthetic-suppressed counter and log line are emitted for the send

  @EARS-33 @happy @rule
  Scenario: With the suppression toggle on, an untagged send proceeds normally
    Given the synthetic-send suppression toggle is on
    When the BFF dispatches a send to a recipient at a real, non-synthetic domain
    Then the send proceeds to the transport chain unchanged
    And no send is suppressed or counted as synthetic

  @EARS-33 @failure @rule
  Scenario: With the suppression toggle off, the seam is inert for every recipient
    Given the synthetic-send suppression toggle is off
    When the BFF dispatches a send to a synthetic-tagged recipient
    And the BFF dispatches a send to a real-domain recipient
    Then both sends proceed to the transport chain unchanged
    And no send is suppressed, regardless of the recipient tag

  @EARS-36 @happy @password-minimum @door:register @host:login @stage-only:login(mail) @rule
  Scenario: A password of eight characters with no character classes is accepted
    Given the IdP instance complexity policy is provisioned as minimum length 8 with every character-class flag off
    And an Academy length-only registrant with a unique never-registered email
    When the length-only registrant submits exactly eight lowercase letters "pinecone" with accepted consent versions
    And the length-only registrant enters that fresh delivered confirmation code once
    Then that one confirmation opens the verified length-only account with a secure session and no additional sign-in

  @EARS-36 @failure @password-refusal @door:register @host:login @pr-ci:login @rule
  Scenario: A password shorter than the minimum length is rejected by the single rule
    Given an Academy short-password registrant with a unique never-registered email and the account return target
    When that registrant enters seven lowercase letters, blurs the password and attempts the normal registration submit
    Then only the minimum-length rule rejects that password without any registration POST or private access
    When that registrant corrects the same password field to eight lowercase letters without submitting
    Then the length error clears and normal submission is available with the same address and registration context and no account created
    # Retain schemas/auth.schema.spec.ts seven-character rejection and portal
    # identifier-validation.e2e.spec.ts blur-only copy checks: neither proves
    # the normal submit refusal and correction on the shared live Academy flow.

  @EARS-36 @happy @door:login @quarantine:login(#3771) @rule
  Scenario: A credential created under the previous four-class policy still signs in
    Given an account whose password was created under the previous four-class policy
    When the owner signs in with that unchanged password
    Then the sign-in succeeds
    And the owner is never asked to rotate or re-validate the password

  @EARS-37 @happy @password-hint @door:register @host:login @pr-ci:login @rule
  Scenario: The single password rule is visible before submission
    Given a visitor opens the registration form
    When the password field is rendered and before any interaction
    Then the single rule "Не менее 8 символов" is visible
    And no requirement checklist, strength meter, or second requirement is shown
    # NEW live preinteraction coverage: password-hint.steps.ts. Retain
    # packages/design-system/src/primitives/fields/password-field.test.tsx
    # one-slot unit contract and apps/portal/e2e/identifier-validation.e2e.spec.ts
    # blur/error copy checks; neither is this untouched live registration proof.

  @EARS-37 @failure @password-message-slot @door:register @host:login @pr-ci:login @rule
  Scenario: The validation error replaces the hint in the one message slot
    Given an Academy visitor captures the untouched registration password message and its single rule
    When that visitor attempts the normal registration submit with a seven-character password
    Then the same single associated password message becomes the alert naming the original rule without a coexisting hint, checklist or meter
    And the message-slot refusal sends no registration POST and grants no private access
    # NEW live hint-to-error identity coverage: password-message-slot.steps.ts.
    # Retain PasswordField one-slot unit coverage, identifier-validation blur
    # checks, and password-hint/password-refusal journeys; their triggers differ.

  @EARS-38 @happy @password-reveal @door:register @host:login @rule
  Scenario Outline: Every password field carries a keyboard-operable reveal toggle
    Given an Academy guest on the <surface> password-reveal form
    When the reveal visitor enters a password and selects a caret range
    Then the reveal field is masked by default and its localized toggle is unpressed
    When the reveal visitor tabs to the toggle and reveals with Space
    Then the reveal field is plain with a pressed localized hide action and unchanged value and caret
    When the reveal visitor masks again with Enter
    Then the reveal field is masked with an unpressed localized show action and unchanged value and caret
    And revealing issued no registration, password-login or reset-completion request and grants no private access

    @pr-ci:login
    Examples:
      | surface        |
      | registration   |
      | password login |

    @stage-only:login(captcha)
    Examples:
      | surface        |
      | reset-complete |

  @EARS-38 @failure @password-reveal-reload @door:register @host:login @pr-ci:login @rule
  Scenario: Revealing a password has no side effect and never survives a reload
    Given a clean Academy guest has entered an owned password on the ready registration form with the account return target
    When the ready guest reveals that password during a bounded side-effect observation
    Then that reveal preserves the value and caret without a request, log or browser persistence write and grants no private access
    When that revealed registration document is really hard reloaded
    Then the new registration document masks the password and restores the unpressed show action without private access
    # NEW real reveal-action/reload coverage: password-reveal-reload.steps.ts.
    # Retain the preceding three-surface keyboard outline and PasswordField unit
    # invariants; this case owns only the side-effect and hard-reload trigger.

  @host:academy @EARS-3 @EARS-16 @EARS-39 @EARS-41 @failure @verification-code-isolation @door:verify @host:login @stage-only:login(mail) @rule
  Scenario: Academy binds live registration codes to their own unverified accounts
    Given two owned Academy registrants retain distinct actually delivered live confirmation codes
    When the second registrant submits the first registrant's live confirmation code
    Then Academy refuses the foreign code without granting its tab private access and an independent owned password step observes the second account still unverified on its code step
    When the first registrant submits its retained confirmation code and the second registrant the newest code delivered to it
    Then both rightful owners reach their own verified Academy profiles with secure sessions surviving reload
    And the second account's original password still authenticates the same verified owner
    # Account-bound EARS-3/16/41 projection. The password step of EARS-5 mails a
    # new code to the second address, so its owner enters the newest delivery.

  @EARS-3 @EARS-8 @EARS-16 @EARS-41 @failure @verification-code-reuse @door:verify @host:login @stage-only:login(mail) @rule
  Scenario: Academy refuses a consumed registration code and preserves its verified owner
    Given a uniquely registered Academy account accepts its actually delivered registration code once
    When a cookie-free Academy guest submits that exact consumed registration code without requesting another challenge
    Then the guest receives only the generic verification refusal without private access
    And the original verified Academy owner retains its identity and secure session after reload
    And the original registration password still opens that same verified Academy account
    # Browser projection of 003 EARS-41 already-used-code refusal; native generic
    # refusal/timing coverage and cold-verification password invalidation remain.

  @EARS-39 @EARS-41 @happy @cold-email-confirmation @door:verify @host:login @stage-only:login(mail) @rule
  Scenario: A cold verification step still signs in by the code
    Given a uniquely registered Academy account awaits its fresh unconsumed confirmation code with the account return target
    When the registrant hard reloads the Academy verification step with the sign-in host's form state cleared before entering any code
    Then the reloaded step keeps the same address and account return target without private access
    When the registrant enters that same delivered six-digit code once on the cold step
    Then the cold verification submits only that address and code once and opens the verified owned account with a secure session
    And the verification journey never visits login, replays registration, or requests another code mail
    When a separate guest browser submits the original registration password for that account
    Then that password is refused generically and the guest has no private session or profile access
    # On the sign-in host a plain reload stays warm (EARS-39 on the host: the
    # creating browser's form state keeps the registration password); clearing
    # that form-state cookie is the actual cold-state trigger. Restored tabs and hold expiry
    # remain in packages/auth-flow/src/verify/verify-door.test.tsx EARS-39/41.
    # Internal password invalidation: apps/api/src/auth/idp/zitadel.idp.spec.ts
    # EARS-41; retain both mocked contracts, which are not this live browser proof.

  @EARS-39 @EARS-41 @failure @email-confirmation @door:verify @host:login @stage-only:login(mail) @journey
  Scenario: A refused code keeps the registrant on the verification step
    Given an Academy visitor with a unique never-registered email
    When the visitor submits the Academy registration form with a policy-conforming password and accepted consent versions
    Then the Academy code step has a fresh delivered confirmation code that remains unconsumed
    When the registrant enters a guaranteed different six-digit confirmation code once in the original Academy tab
    Then Academy rejects that confirmation generically on the same verification step without navigation or private access
    # Wrong code only; real expiry: apps/api/test/auth/zitadel-email-code-expiry.e2e-spec.ts.
    # Old component mapping: packages/auth-flow/src/verify/verify-door.test.tsx
    # "003 EARS-16 / EARS-41: a refused code keeps the visitor on the step..."
    # -> EARS-39/41 registration.steps.ts live refusal; retain component coverage.
    # Internal mirror proof: apps/api/test/auth/verify.e2e-spec.ts EARS-3.
    # Its EARS-41 test owns the identifier-triad timing proof, not this browser case.

  @EARS-39 @failure @registration-password-memory @door:register @host:login @stage-only:login(mail) @rule
  Scenario: The held registration password is never persisted anywhere
    Given a uniquely owned Academy registrant whose password persistence is observed before registration
    When the observed registrant submits the Academy registration form and reaches the unconsumed code step
    And the observed registrant really reloads verification and abandons it through Change email without submitting a code
    Then the entered registration password never appears in URLs, browser stores or cookies during transition, reload or abandonment
    # Whole live transition: registration-password-memory.steps.ts EARS-39.
    # Retain pending-registration.test.ts isolated memory/storage snapshots and
    # registration.steps.ts / cold-verification.steps.ts confirmation contracts.

  @EARS-40 @failure @bare-verification @door:verify @host:login @stage-only:login(live-idp) @rule
  Scenario: A /verify opened with no address goes to the registration door
    Given a clean Academy browser with no private session for an address-less verification arrival
    When that visitor opens bare /verify and the route mounts
    Then registration replaces that address-less arrival and Back never returns to /verify
    And the bare verification server HTML and mounted journey render no verification step, generic account description or auth frame
    When that visitor opens /verify without an address but with a same-origin webinar return target
    Then registration replaces the arrival with that exact return target and grants no private access or auth command
    # Migrated mapping: apps/portal/e2e/verify-bare-entry.e2e.spec.ts first three
    # EARS-40 cases -> bare-verification.steps.ts, including HTML and history.
    # Retain fragment and positive ?email= cases plus auth-flow unit contracts.

  @EARS-41 @EARS-16 @failure @wrong-verification-code @door:verify @host:login @stage-only:login(live-idp) @rule
  Scenario: A wrong code fails identically for every identifier
    Given a verified account, an unverified account and an unknown identifier
    When a wrong six-digit code is submitted for each
    Then each response is the same generic failure in status, body, and timing within 50 ms
    And no account state changes
    # NEW live triad binding: wrong-verification-code.steps.ts; exact response
    # bytes and five interleaved class medians within 50 ms, with the 30 ms floor.
    # The discarded UI warm-up proves the generic refusal and absent session.
    # Retain apps/api/test/auth/verify.e2e-spec.ts EARS-41 deterministic timing
    # and apps/api/src/auth/auth.service.spec.ts refusal/IdP mutation contracts.

  @EARS-42 @happy @door:verify @quarantine:login(#3771) @rule
  Scenario: No eight-cell code step exists on either storefront
    When a user reaches the code step from login by code, registration or re-registration
    Then the step shows six code cells, the address exactly as typed and a resend with cooldown
    And the back link reads «← Изменить способ» in login and «← Изменить почту» in registration

  @EARS-43 @happy @door:login @host:login @stage-only:login(mail) @rule
  Scenario: The code method opens directly from a link
    Given the golden doctor "verified-cardiologist" has a verified email for code sign-in
    And a guest opens the Academy code-method link with the account return target
    Then the email-code method is selected and the password method remains offered
    When that doctor submits the delivered email login code without changing methods
    Then the email-code login succeeds and opens the account return target
    And the browser holds a host-only __Host-ds_session cookie with HttpOnly, Secure, and SameSite=Lax
    And the doctor's own profile is readable through the BFF
    And neither the login response nor JavaScript-readable browser stores expose access or refresh tokens

  @EARS-43 @happy @identifier-switch @door:login @host:login @pr-ci:login @rule
  Scenario: The typed address survives a switch between the sign-in methods
    Given a guest on /login with the «Пароль» method
    When the guest types their email and a password, then switches to «По коду»
    Then the email is already in the code request field and the password is not carried
    When the guest edits the email and switches back to «Пароль»
    Then the edited email is in the identifier field
    And a typed phone number opens «По коду» on the phone channel where the storefront serves it
    And the method switches preserve the account return context without sending credentials or code requests
    # Academy serves email and SMS through @ds/auth-flow AUTH_FLOW_CHANNELS.
    # No SMS delivery, sign-in, error-state reset or other-host claim here.
    # Existing mapping: packages/design-system/src/blocks/login-card.test.tsx
    # "003 EARS-43: the typed identifier carries..." and "a carried phone..."
    # -> identifier-switch.steps.ts. Retain unit/channel-request coverage;
    # no exactly matching app-local browser test exists to remove.

  # Amendment 2026-10-21 (#3006, EARS-43/44 amended): the storefront /login is an
  # entry that redirects; the code step of the hand-off scenarios below renders on
  # the sign-in host, and the reference rides only the server-held entry intent.
  @EARS-44 @happy @valid-handoff @door:login @host:login @stage-only:login(mail) @journey
  Scenario: A valid hand-off reference opens the code step with the code already sent
    Given a uniquely owned Academy congress sign-up was accepted and returned a real hand-off reference
    When the visitor opens that valid Academy hand-off link with the account return target
    Then exactly one fresh sign-in code mail is issued to that hand-off account without another request
    And the hand-off code step shows the exact original address and six cells without a method choice or captcha
    And the hand-off reference is absent from the address bar and browser navigation history
    When the visitor enters the delivered hand-off sign-in code once in that Academy tab
    Then a secure BFF session opens that hand-off account's own Academy profile at the account return target
    # Academy projects the carried returnTo to its actual /account route.
    # The Doctor congress contract retains returnTo=/account/congress.
    # Mapping: apps/portal/e2e/auth-journeys.e2e.spec.ts EARS-44 valid handoff
    # -> valid-handoff.steps.ts. Retain the app-local journey until equivalent
    # host-suite migration; native expiry/redemption/other-account tests remain.

  @EARS-44 @happy @door:login @quarantine:login(#3771) @rule
  Scenario: A hand-off link opened while signed in as its own account goes straight to the target
    Given a congress sign-up was accepted for an account and returned a hand-off reference
    And the browser already holds that account's session
    When the visitor opens /login?method=code&handoff=<ref>&returnTo=/account/congress
    Then no code is sent and no redemption of the reference is counted
    And the visitor is taken to "/account/congress" without seeing a sign-in form

  @EARS-44 @happy @handoff-own-account @door:login @host:login @stage-only:login(mail) @rule
  Scenario: Academy bypasses a hand-off while signed in as its own congress account
    Given a uniquely owned Academy congress account has a real hand-off reference and an independent ordinary-code session
    When that signed-in congress account opens its own Academy hand-off with the account return target
    Then the hand-off document answer redirects straight to the account target with no sign-in page, auth command or addressed mail
    And that unchanged secure session opens its own Academy account without displaying a sign-in form
    # Academy projection uses its actual /account; the Doctor /account/congress
    # contract above remains. The portal server's read-only ownership check
    # answers the hand-off document with a 3xx to the carried target (#2951):
    # no sign-in page, no browser auth command, no mail. Browser proof is
    # distinct from the internal redemption counter: retain apps/api/test/auth/
    # login-handoff.e2e-spec.ts EARS-44 same-account budget test (#2659).
    # Migration mapping: handoff-own-account.steps.ts adds this narrow host proof;
    # keep native budget and app-local broader handoff journeys.

  @EARS-44 @happy @door:login @quarantine:login(#3771) @rule
  Scenario: A hand-off link opened while signed in as another account signs in the reference's account
    Given a congress sign-up was accepted for account Y and returned a hand-off reference
    And the browser already holds account X's session
    When the visitor opens /login?method=code&handoff=<ref of Y>&returnTo=/account/congress
    Then the login code is issued to Y's address and the code step opens for that address
    When the visitor enters the code from Y's mail
    Then X's session is revoked, the browser holds only Y's session
    And the visitor is returned to "/account/congress" as Y

  @EARS-44 @happy @handoff-other-account @door:login @host:login @stage-only:login(mail) @rule
  Scenario: Academy switches from another signed-in account to the hand-off account
    Given a uniquely owned Academy congress account Y has a real hand-off reference
    And that Academy browser holds a different uniquely owned verified account X session
    When X opens Y's Academy hand-off link with the account return target
    Then one fresh sign-in code is delivered only to Y and Academy opens Y's code step
    When the visitor enters Y's delivered hand-off code once in that Academy tab
    Then X's retained Academy session is revoked and the browser holds only Y's secure session
    And Academy returns to its account page with Y's own verified private profile
    # Academy projection uses its real /account return route. The broader
    # Doctor /account/congress scenario above remains unchanged.
    # Retain apps/api/test/auth/login-handoff.e2e-spec.ts «signed in as ANOTHER account»: native session
    # replacement remains complementary to this independent-cookie browser proof.

  @EARS-44 @EARS-16 @failure @door:login @quarantine:login(#3771) @rule
  Scenario: An expired, unknown or exhausted reference falls back to the plain code entry
    Given an expired reference, an unknown reference and a reference already redeemed three times
    When the visitor opens /login?method=code&handoff=<ref> with each
    Then each shows the EARS-43 state: «По коду» preselected, an empty identifier field
    And no error page, no mail and no hint whether an address has an account is shown
    And the handoff parameter is removed from the address bar
    And the three responses are identical in status, body and timing within 50 ms

  # Narrow Academy projection (#3026); retain the broader native case above.
  # Native expiry/exhaustion/statistical timing: apps/api/test/auth/login-handoff.e2e-spec.ts EARS-44 «past its 24 h», «the 4th gets the fallback», «one identical response».
  # Native fallback and malformed zero-call contract: packages/auth-flow/src/login/login-door.handoff.test.tsx:145/181.
  @EARS-44 @EARS-16 @failure @handoff-unusable @door:login @host:login @stage-only:login(live-idp) @rule
  Scenario: Academy falls back silently for unknown, malformed and exhausted handoff references
    Given an owned Academy congress reference has sent three fresh addressed code mails through three legitimate guest page loads
    When Academy guests open a unique unknown reference, a malformed reference and the exhausted reference with the account return target
    Then all three unusable handoffs leave ordinary empty email-code entry with a password option and no mail, private access or reference in history

  @EARS-44 @EARS-13 @failure @door:login @quarantine:login(#3771) @rule
  Scenario: A rate-limited redemption is refused like any code request
    Given the per-account or per-IP code-request window is exhausted
    When the visitor opens a valid hand-off link
    Then the response is the generic throttled response of EARS-13 with no address and no mail
    And the page shows the EARS-43 state with the EARS-13 generic throttled message

  # Narrow default-limit Academy projection (#3037); broader native case retained.
  # Native expiry/redemption/per-IP coverage: apps/api/test/auth/login-handoff.e2e-spec.ts.
  @EARS-44 @EARS-13 @EARS-16 @failure @default-auth-limits @handoff-throttled @door:login @quarantine:login(#3780) @rule
  Scenario: Academy refuses a live handoff with the ordinary generic account throttle
    Given a fresh owned Academy congress reference remains unused while nine legitimate ordinary email-code requests exhaust its account window
    When a guest opens that still-live reference through the Academy code door with the account return target
    Then the throttled handoff leaves empty email-code entry with generic refusal and no new mail, private access or reference in history

  @EARS-5 @EARS-8 @EARS-58 @happy @login-phone-password @door:login @host:login @stage-only:login(sms) @rule
  Scenario: Academy signs in the same owned doctor with the confirmed phone and password
    Given an owned Academy password account verifies email and confirms its fresh phone
    When that doctor logs out and submits the confirmed phone and password through Academy's password form
    Then the same confirmed-phone doctor persists after account reload and owned logout removes private access
    # Mapping: login-phone-password.steps.ts (#3086). Retain native password,
    # identifier-resolution and phone-confirmation coverage; this projection
    # adds the real confirmed-phone password form and same-account browser proof.

  # Narrow wrong-email-code recovery projection (#3100); broader declarations retained.
  # Native provider/timing proof: apps/api/test/auth/login-otp.e2e-spec.ts EARS-6/16.
  @EARS-6 @EARS-8 @EARS-16 @EARS-34 @EARS-41 @failure @login-email-code-refusal @door:login @host:login @stage-only:login(mail) @journey
  Scenario: Academy refuses a wrong email login code and accepts the retained real code for the same owner
    Given an owned Academy email-code refusal doctor verifies a fresh registration
    When that owned refusal doctor logs out and retains the newly delivered email login code
    And the email login guest submits a different valid six-digit code and receives the generic refusal
    And the refused email login guest enters the retained actual code without requesting another
    Then the recovered email login session persists for the same verified doctor through reload

  @host:academy @EARS-12 @EARS-16 @EARS-53 @failure @reset-sms-code-reuse @door:reset @host:login @stage-only:login(sms) @rule
  Scenario: A consumed SMS reset code cannot replace the recovered owner password
    Given a uniquely owned phone-confirmed Academy account consumes its delivered SMS password reset code once
    When a guest Academy browser replays that consumed SMS reset code with a different private password
    Then the accepted SMS reset password still opens the same phone-confirmed Academy account while the replay password cannot sign in

  @EARS-12 @EARS-16 @EARS-35 @EARS-53 @EARS-58 @failure @sms-reset-code-refusal @door:reset @host:login @stage-only:login(sms) @rule
  Scenario: Academy refuses a wrong SMS reset code and accepts the retained real code without losing the owner
    Given an owned Academy SMS-reset refusal account verifies email and confirms a fresh phone while staying signed in
    When an independent Academy guest retains the real addressed SMS reset code and submits different valid digits with a new password
    Then the SMS reset refusal preserves the original owner's session identity and password without replacing the retained challenge
    When the SMS reset guest submits that same retained delivered code with the distinct new password
    Then SMS reset completion revokes the prior owner session and the new password signs in the original doctor before owned logout
    # Mapping: password-reset-sms-refusal.steps.ts (#3101). Retain the broader
    # SMS-reset scenario and native password-reset e2e: this projection adds
    # wrong-code refusal, owner preservation and retained SMS recovery.

  # Production amendment 2026-10-21 (#3006): the sign-in host login.doctor.school
  # and one sign-out on both storefronts (ADR-0015 §4). The forms are the
  # originating storefront's own @ds/auth-flow forms rendered on the sign-in host;
  # no new user-visible text. Cross-storefront journeys run from the Academy here;
  # the doctor direction is 020 EARS-18 (@host:both).

  @EARS-61 @EARS-62 @EARS-5 @EARS-8 @happy @sign-in-host @door:login @host:login @stage-only:login(mail) @journey
  Scenario: A sign-in from the Academy entry runs on the sign-in host and ends signed in on the stored page
    Given a signed-out browser on the Academy with no shared sign-in-host session
    When the guest follows the Academy sign-in entry from "/webinars/golden-event-past-recorded"
    Then the Academy renders no form and redirects to the authorize endpoint with a new interactive transaction
    And the sign-in host shows the Academy's own sign-in form
    When the guest signs in there with a verified password account
    Then the Academy callback mints a fresh session and answers 303 to "/webinars/golden-event-past-recorded#"
    And the authorization code never appears in a rendered document

  @EARS-61 @EARS-62 @failure @return-path-hardening @door:login @quarantine:login(#3771) @rule
  Scenario: A hostile return path or redirect URI never leaves the storefront
    Given a signed-out browser on the Academy
    When the guest opens the Academy sign-in entry with a returnTo of "//evil.example", "https://evil.example" or "/\evil.example"
    Then no return path is stored and the sign-in ends on the Academy's landing "/webinars#"
    When the guest opens it with a returnTo of an event page whose query makes it longer than 2048 characters
    Then the stored return path is cut to the event page's path and the sign-in ends on it
    When the guest opens it with a returnTo whose path alone is longer than 2048 characters
    Then no return path is stored and the sign-in ends on the Academy's landing "/webinars#"
    When an authorize request names a look-alike redirect_uri for the Academy client
    Then no authorization code is issued to it

  @EARS-60 @failure @sign-in-host-client-map @door:login @quarantine:login(#3771) @rule
  Scenario: The sign-in host refuses an admin or unknown client and renders no form
    Given an auth request created for the admin client and one for an unknown client
    When each auth request reaches the sign-in host
    Then each is finalised with the OIDC error access_denied
    And no sign-in form is rendered for either
    And a storefront auth request renders that storefront's own registration fields, consents and brand panel

  @EARS-63 @EARS-64 @happy @silent-check @door:login @host:login @stage-only:login(cross-host-session) @journey
  Scenario: A doctor signed in on the doctor storefront is signed in on the Academy with no form and no guest flash
    Given a doctor signed in on the doctor storefront in this browser
    When the doctor's browser requests an Academy event page as a document
    Then the first Academy response is a redirect into a silent transaction with prompt=none
    And the sign-in host finalises it with the shared session and shows no form
    And the Academy callback mints a session and the event page renders signed in
    And no guest render of the page reaches the browser before the signed-in one

  # The reverse direction (#3660): signed in on the Academy, a top-level
  # navigation to the doctor storefront renders signed in with no click.
  @EARS-63 @EARS-64 @happy @silent-check-academy-to-doctor @journey
  Scenario: A doctor signed in on the Academy is signed in on the doctor storefront with no click
    Given a doctor signed in on "academy.doctor.school" in this browser
    When the doctor's browser requests the same event page on "doctor.school" as a document
    Then the first response from "doctor.school" is a redirect into its silent check, before any page renders
    And the event page on "doctor.school" renders signed in with no form and no second sign-in
    And no guest render of the event page reached the browser before the signed-in one

  # A guest marker set before a sign-in on the other storefront is void (#3685):
  # the sign-in signal on the shared parent domain makes the next navigation
  # run the check instead of keeping the guest page for up to 10 minutes.
  @EARS-63 @EARS-64 @happy @silent-check-marker-after-sign-in @rule
  Scenario: A guest on the doctor storefront who then signs in on the Academy is signed in there with no click
    Given a browser with no session on either storefront
    And the browser was checked as a guest on "doctor.school"
    When the doctor signs in on "academy.doctor.school" in the same browser
    And the doctor's browser requests the same event page on "doctor.school" as a document
    Then the first response from "doctor.school" is a redirect into its silent check, before any page renders
    And the event page on "doctor.school" renders signed in with no form and no second sign-in
    And no guest render of the event page reached the browser before the signed-in one

  # The reverse direction of the same order (#3685).
  @EARS-63 @EARS-64 @happy @silent-check-marker-after-sign-in @rule
  Scenario: A guest on the Academy who then signs in on the doctor storefront is signed in there with no click
    Given a browser with no session on either storefront
    And the browser was checked as a guest on "academy.doctor.school"
    When the doctor signs in on "doctor.school" in the same browser
    And the doctor's browser requests the same event page on "academy.doctor.school" as a document
    Then the first response from "academy.doctor.school" is a redirect into its silent check, before any page renders
    And the event page on "academy.doctor.school" renders signed in with no form and no second sign-in
    And no guest render of the event page reached the browser before the signed-in one

  @EARS-63 @happy @silent-check-guest @rule
  Scenario: With no shared session the silent check ends on the guest page and is not repeated
    Given a browser with no session on either storefront
    When the browser requests an Academy page as a document
    Then the silent check ends in login_required and the page renders as a guest
    And the signed __Host-ds_guest marker and the one-shot __Host-ds_check guard are set
    When the browser requests another Academy page as a document
    Then no silent check starts and the page renders as a guest

  @EARS-63 @failure @silent-check-exempt @rule
  Scenario: Exempt requests and crawlers never redirect
    Given a browser with no Academy session
    When the Academy receives a crawler request, a request without fetch metadata, a POST, a "/v1" call, a static asset, a ".well-known" file and the health route
    Then none of them is answered with a redirect

  @EARS-63 @failure @silent-check-speculative @rule
  Scenario: A speculative load of a checkable page is refused, never rendered unchecked
    Given a browser with no Academy session
    When the Academy receives a prerender and a navigational prefetch of a page as a document
    Then each is answered 503 with Cache-Control no-store and sets no cookie

  # Exhausting the per-IP bucket starves every check of that address for 15
  # minutes, so it runs only in the isolated default-limits contour.
  @EARS-63 @failure @silent-check-limit @default-auth-limits @rule
  Scenario: A tripped silent-check limit answers the guest page without a redirect
    Given a browser with no Academy session
    When the silent-check bucket for the client address is exhausted and a document request arrives
    Then the Academy answers HTTP 200 with the guest render and no redirect

  @EARS-63 @EARS-62 @failure @silent-check-abandoned-form @door:login @host:login @stage-only:login(cross-host-session) @rule
  Scenario: An abandoned sign-in form does not hold back the silent check
    Given a guest started the Academy sign-in entry and left the sign-in host form unfinished
    And the same person then signed in on the doctor storefront in another tab
    When the guest requests an Academy page as a document
    Then the silent check starts and replaces the abandoned interactive transaction
    And the Academy page renders signed in

  @EARS-62 @failure @callback-stale-transaction @door:login @quarantine:login(#3771) @rule
  Scenario: A sign-in finished after the 60-minute transaction ends signed in by the landing rules
    Given a guest started the Academy sign-in entry from "/webinars/some-event" more than 60 minutes ago
    When the guest finishes the sign-in on the sign-in host now
    Then the Academy callback mints nothing from the expired transaction
    And a fresh silent transaction signs the guest in through the shared session
    And the guest is signed in on the Academy landing rather than on "/webinars/some-event"

  @EARS-62 @EARS-70 @failure @callback-hardening @door:login @quarantine:login(#3771) @rule
  Scenario: A form_post or foreign-state callback yields no session
    Given an attacker prepared an authorize request with their own transaction
    When the victim's browser completes it and the attacker presents the code
    Then the code was already redeemed and discarded by the callback and the attacker holds no session
    And a callback sent as POST is refused with a 303 whose location ends in "#"

  @EARS-10 @EARS-65 @happy @one-sign-out @journey
  Scenario: Signing out on one storefront signs out on both
    Given a doctor signed in on the Academy and on the doctor storefront in one browser
    When the doctor signs out on the Academy
    Then the Academy session, the shared sign-in-host session and the doctor storefront session are all revoked server-side
    And the doctor storefront's next document request renders signed out
    And its silent check ends in login_required

  @EARS-65 @EARS-12 @happy @credential-event-revocation @door:reset @quarantine:login(#3771) @rule
  Scenario: A password reset ends every session of the person on both storefronts
    Given a doctor signed in on both storefronts in one browser and on the Academy in a second browser
    When the doctor completes a password reset on the sign-in host in a third browser
    Then every earlier storefront session of the doctor is revoked
    And the third browser ends signed in on the storefront that started the reset

  @EARS-65 @failure @back-channel-logout @rule
  Scenario: Only a valid back-channel logout token revokes sessions
    Given a doctor signed in on both storefronts
    When the API receives an unsigned logout token and one for a foreign audience
    Then no session is revoked
    When the API receives a valid logout token for the doctor's Zitadel session
    Then every storefront session linked to that sid is revoked

  @EARS-64 @EARS-68 @failure @shared-session-strength @door:login @quarantine:login(#3771) @rule
  Scenario: The shared session is not reused from another fingerprint or when a fresh credential is asked
    Given a live sign-in-host session created in one browser
    When its __Host-ds_login cookie is presented from a different client fingerprint with prompt=none
    Then the auth request ends in login_required and the record is deleted
    When an auth request with prompt=login arrives in the original browser
    Then the sign-in form is shown even though the shared session is live

  @EARS-39 @EARS-41 @EARS-66 @failure @sign-in-host-cold-code-step @door:verify @quarantine:login(#3771) @rule
  Scenario: A cold registration code step on the sign-in host signs in while the auth request lives and returns to the storefront when it is stale
    Given a guest registered from the Academy entry and reached the code step on the sign-in host
    When the guest reloads the code step while the auth request is live and enters the code
    Then the guest is signed in by the code and the auth request is finalised
    And the Academy callback lands the guest on the stored return path
    Given another guest whose code step page outlived its auth request
    When that guest reloads the code step
    Then the sign-in host treats it as a stale request and redirects to the Academy "/login" entry
    And the Academy entry starts a new interactive transaction with no error shown

  @EARS-66 @EARS-67 @failure @sign-in-host-stale @door:login @quarantine:login(#3771) @rule
  Scenario: A stale auth request returns to its storefront and a direct visit goes to the doctor storefront
    Given an Academy auth request this browser opened that Zitadel no longer returns
    When the browser reloads the sign-in host page of that auth request
    Then it is redirected to the Academy "/login" entry
    When a browser with no auth request visits the sign-in host directly
    Then it is redirected to the configured doctor storefront "/login" entry

  @EARS-69 @failure @no-weaker-factor @door:login @quarantine:login(#3771) @rule
  Scenario: A code finalised by any other login UI yields no storefront session
    Given a storefront auth request finalised through Zitadel's hosted login
    When the storefront callback redeems its code
    Then the redeem refuses it because the sid names no live sign-in-host record
    And no storefront session exists

  @EARS-70 @happy @sign-in-host-cookies @door:login @quarantine:login(#3771) @rule
  Scenario: Every session and check cookie is host-only and never shared across hosts
    Given a completed sign-in through the sign-in host and a completed silent check
    Then __Host-ds_login, __Host-ds_oidc_tx, __Host-ds_session, __Host-ds_guest and __Host-ds_check are host-only, HttpOnly, Secure and SameSite=Lax
    And none of them carries Domain=.doctor.school
    And a cross-site post of an attacker's credentials to the sign-in host creates no session

  @EARS-24 @EARS-41 @happy @register-on-sign-in-host @door:register @host:login @stage-only:login(cross-host-session) @journey
  Scenario: A registration on the sign-in host ends signed in on both storefronts
    Given a guest on the Academy with no account
    When the guest follows the Academy registration entry
    Then the sign-in host shows the Academy registration form with the Academy consents
    When the guest registers and enters the six-digit code from the mail
    Then the guest is signed in on the Academy at the stored return path
    And a later document navigation on the doctor storefront is signed in through the silent check

  @EARS-43 @EARS-44 @happy @entry-intent @door:login @quarantine:login(#3771) @rule
  Scenario: The code method and the congress hand-off survive the redirect to the sign-in host
    Given a congress sign-up was accepted and returned a hand-off reference
    When the visitor follows "/login?method=code&handoff=<ref>&returnTo=/account" on the Academy
    Then the reference is absent from the authorize request and from every later address
    And the sign-in host shows the code step with the code already sent to the address as typed
    When the visitor reloads the sign-in host page
    Then no second code is sent and the code method is shown without a hand-off

  @EARS-44 @happy @handoff-live-record @door:login @quarantine:login(#3771) @rule
  Scenario: A hand-off met by a live sign-in-host record sends no code and keeps the page in the link
    Given the browser holds a live sign-in-host record of the doctor named by a hand-off reference
    And the browser has no storefront session on the Academy
    When the visitor follows "/login?method=code&handoff=<ref>&returnTo=/account" on the Academy
    Then the sign-in host finalises with that record, sends no code and shows no form
    And the visitor lands signed in on "/account" with no more authentication than the record already had

  @EARS-44 @EARS-64 @failure @handoff-refused-live-record @door:login @quarantine:login(#3771) @rule
  Scenario: An expired hand-off in a browser holding a colleague's session opens the code form, never the colleague's cabinet
    Given the browser holds a live sign-in-host record of a colleague's account
    And the browser has no storefront session on the Academy
    And a hand-off reference of the participant's account that expired after 24 hours
    When the participant follows "/login?method=code&handoff=<ref>&returnTo=/account" on the Academy
    Then the sign-in host does not finalise with the colleague's record
    And it shows the code method in the EARS-43 entry state and sends no code
    And the colleague's "/account" is not shown
    When the participant requests and enters a code sent to their own address
    Then the colleague's record and every storefront session linked to it are ended
    And the participant lands signed in on "/account" in their own account

  @EARS-71 @failure @entry-intent-id @door:login @quarantine:login(#3771) @rule
  Scenario: An unknown, spent or foreign entry-intent id opens the plain sign-in form
    Given an auth request for the Academy client whose login hint is an entry-intent id
    When the id is unknown, already spent, expired or was created for the doctor storefront client
    Then the sign-in host renders the plain sign-in form with no error
    And no user is looked up from the login hint

  @EARS-71 @happy @entry-intent-event-target @door:login @host:login @stage-only:login(mail) @journey
  Scenario: A guest signing in from an event page sees that event's card on the sign-in form
    Given a guest on the page of a published эфир on the Academy
    When the guest follows the sign-in link to "/login?returnTo=/webinars/<slug>"
    Then the sign-in host shows the Academy sign-in form with the login variant of that эфир's return-context card
    And the authorize request carries only the entry-intent id, with no slug and no return path
    When the guest signs in
    Then the guest lands signed in on "/webinars/<slug>"

  # Owner Stage-B finding 2026-10-27, PR #3265. App-local tests:
  # apps/login/e2e/host-history.e2e.spec.ts EARS-71 (both storefronts, the hop,
  # each reload; the code step's reload on /verify) and
  # apps/api/test/auth/sign-in-host.e2e-spec.ts A001 (the form-state re-read).
  @EARS-71 @happy @entry-intent-event-target-door-hop @door:login @quarantine:login(#3771) @rule
  Scenario Outline: A guest from an event page keeps that event's card while switching between the sign-in and registration forms
    Given a guest on the page of a published эфир on the <storefront> storefront
    When the guest follows the registration link from that page
    Then the sign-in host shows the registration form with the registration variant of that эфир's return-context card
    When the guest follows «Уже есть аккаунт? Войти»
    Then the sign-in host shows the sign-in form with the login variant of that эфир's return-context card
    When the guest reloads the page
    Then the login variant of that эфир's return-context card is still shown
    When the guest follows «Создать аккаунт»
    Then the sign-in host shows the registration form with the registration variant of that эфир's return-context card
    When the guest reloads the page
    Then the registration variant of that эфир's return-context card is still shown

    Examples:
      | storefront |
      | Academy    |
      | doctor     |

  # Owner directive 2026-10-27 (PR #3265). App-local tests:
  # apps/login/e2e/host-history.e2e.spec.ts EARS-71 reset entry,
  # packages/auth-flow/src/server/storefront-oidc.test.ts (the recorded intent) and
  # apps/api/test/auth/sign-in-host.e2e-spec.ts (the kept target, the sign-in door).
  @EARS-71 @happy @entry-intent-event-target-reset @door:reset @quarantine:login(#3771) @rule
  Scenario Outline: A guest who opened password recovery from an event returns to the sign-in form with that event's card
    Given a guest on the page of a published эфир on the <storefront> storefront
    When the guest opens password recovery with that эфир as the return target
    Then the sign-in host shows the reset form without a return-context card
    When the guest follows «Вернуться ко входу»
    Then the sign-in host shows the sign-in form with the login variant of that эфир's return-context card
    When the guest reloads the page
    Then the login variant of that эфир's return-context card is still shown

    Examples:
      | storefront |
      | Academy    |
      | doctor     |

  # #3379. App-local tests: apps/{portal,doctor}/e2e/storefront-entry-refusal*.spec.ts
  # and apps/login/e2e/entry-refusal.e2e.spec.ts (backend-free tiers, refusing doubles).
  @EARS-72 @failure @entry-refusal-rate-limited @door:login @quarantine:login(#3771) @rule
  Scenario Outline: A guest whose entry hits the per-address limit waits out the countdown on the refusal page
    Given the API refuses the <storefront> storefront's entry with 429 and "Retry-After: 105"
    When a guest on the page of a published эфир follows the sign-in link
    Then the response is a 429 forwarding "Retry-After: 105", and the address is still the door URL
    And the page shows one of the three rate-limited headings with its own text, inside the storefront shell, with no form and no error banner
    And the button is disabled and reads «Можно повторить через 1:45», counting down
    And the way out is «Вернуться к эфиру» to that эфир's page
    When the countdown reaches zero
    Then the button reads «Попробовать ещё раз» and is enabled
    When the guest presses it
    Then the same door URL is opened again

    Examples:
      | storefront |
      | Academy    |
      | doctor     |

  @EARS-72 @failure @entry-refusal-unavailable @door:login @quarantine:login(#3771) @rule
  Scenario Outline: A guest whose entry the API cannot answer can retry at once
    Given the API does not answer the <storefront> storefront's entry
    When a guest opens "/register"
    Then the response is a 503 and the page shows one of the three unavailable headings with its own text
    And the button reads «Попробовать ещё раз» and is enabled
    And the way out is «На главную» to the storefront's home

    Examples:
      | storefront |
      | Academy    |
      | doctor     |

  @EARS-72 @failure @entry-refusal-sign-in-host @door:login @quarantine:login(#3771) @rule
  Scenario: A refused entry on the sign-in host is the refusal page with both storefronts as the way out
    Given the API refuses the sign-in host's entry read with 429 and no "Retry-After"
    When the person arrives on the sign-in host's "/login" with that auth request
    Then the response is a 429 and the page shows the platform logo bar, one rate-limited heading with its own text and no form
    And the button reads «Попробовать ещё раз» and is enabled at once
    And the way out reads «Или перейдите на сайт Академии или на витрину врача», each name a link to that storefront

  # Academy retained-baseline projection (#3180).
  # Existing native login and SMS-budget contracts remain retained; no expiry proof.
  @EARS-7 @EARS-8 @EARS-17 @EARS-41 @EARS-42 @happy @login-sms-resend @door:login @host:login @stage-only:login(sms) @rule
  Scenario: Academy resends the SMS login code and accepts the newest delivery for the same owner
    Given a uniquely registered and verified Academy doctor_guest account is logged out for an SMS-code resend
    When the resend owner requests an initial real Academy SMS login code with its resend button disabled
    When only that browser's thirty-second login cooldown advances before the actual SMS resend click
    Then the newest actual SMS delivery authenticates the same Academy owner through reload and exact logout

  # Retained Academy baseline projection (#3182).
  # App-local test: none -> 003 EARS-12/17/53/58 -> reset-sms-resend.steps.ts;
  # deleted duplicate: none. Native API delivery/rate-limit coverage stays retained.
  @EARS-12 @EARS-17 @EARS-53 @EARS-58 @happy @reset-sms-resend @door:reset @host:login @stage-only:login(sms) @rule
  Scenario: Academy resends the actual SMS reset code and accepts its newest delivery for the same owner
    Given an owned verified Academy doctor with a confirmed phone is prepared for an SMS reset resend
    When the SMS reset resend guest requests an actual reset code and observes disabled resend
    And only that browser's thirty-second reset cooldown advances before the actual SMS resend click
    Then the newest actual reset SMS changes only that owner's password and preserves identity through sign-in reload and logout

  # Retained Academy baseline projection (#3202).
  # Native profile.e2e-spec.ts generic refusal and no-write coverage stay retained.
  @EARS-27 @EARS-16 @failure @guest-profile-parity @host:login @stage-only:login(live-idp) @rule
  Scenario: Academy guest profile reads match generic sibling refusals without identity disclosure
    Given a cookie-free Academy browser opens the ordinary login page for guest profile reads
    When that Academy guest reads its profile and display-name through the actual browser origin
    Then both guest reads retain the same generic refusal and account navigation exposes no private profile or session

  # Retained Academy baseline projection (#3222).
  # Native display-name.e2e-spec.ts unauthenticated/no-write coverage stays retained.
  @EARS-16 @EARS-27 @EARS-28 @failure @guest-name-write @host:login @stage-only:login(live-idp) @rule
  Scenario: Academy refuses a guest display-name write and preserves the authenticated owner's name
    Given a verified Academy owner has a saved name before a separate guest write attempt
    When the separate cookie-free Academy guest submits a valid display-name PUT
    Then the guest write exposes no private access and the owner's fresh profile and reloaded account retain the saved name

  # Retained Academy baseline (#3256).
  # Existing staff account amendment #2456; no statistics or grant-policy change.
  @EARS-27 @EARS-28 @EARS-16 @EARS-10 @happy @staff-own-profile @default-auth-limits @quarantine:login(#3780) @rule
  Scenario: Academy staff own-profile access preserves registrar confinement
    Given two uniquely owned verified Academy users are prepared for staff-profile role checks
    When the platform-admin-only Academy owner opens and edits their own profile then signs out
    Then Academy refuses the registrar-only profile but admits the same owner after a doctor-guest grant and fresh sign-in

  # Production amendment 2026-11-05 (#3748, implementation #3749): a returned-to
  # tab re-checks its session; links into the cabinet navigate by document.
  # Playwright cross-host on a stage slot, Academy portal + doctor storefront.
  @EARS-73 @EARS-10 @happy @host:both @return-recheck-signed-out @rule
  Scenario Outline: A signed-in tab returned to after a sign-out on the other storefront turns guest
    Given a doctor signed in on the Academy and on the doctor storefront in one browser
    And the <other> storefront's tab on <path> is open and hidden
    When the doctor signs out on the <signing-out> storefront
    And the <other> storefront's tab becomes visible again
    Then that tab makes exactly one session read
    And without user action it shows <outcome>
    And no silent check runs

    Examples:
      | signing-out | other   | path            | outcome                                   |
      | doctor      | Academy | an эфир page    | that page's guest render                  |
      | Academy     | doctor  | an эфир page    | that page's guest render                  |
      | doctor      | Academy | "/account"      | the sign-in host, by a document navigation |
      | Academy     | doctor  | "/account"      | the sign-in host, by a document navigation |
      | doctor      | Academy | "/account/events" | the sign-in host, by a document navigation, returning to "/account/events" |

  @EARS-73 @happy @host:both @return-recheck-session-holds @rule
  Scenario Outline: A tab whose session holds is unchanged on return
    Given a doctor signed in on the <storefront> storefront with its tab hidden
    When the tab becomes visible again
    Then that tab makes exactly one session read
    And the page and its header are unchanged
    When the tab stays visible for a minute
    Then no further session read is made

    Examples:
      | storefront |
      | Academy    |
      | doctor     |

  @EARS-74 @EARS-73 @failure @host:both @cabinet-chip-document @rule
  Scenario Outline: A signed-in link into the cabinet in a stale tab goes straight to the sign-in host
    Given a doctor signed in on both storefronts in one browser
    And the <other> storefront's tab still shows its signed-in render after a sign-out on the <signing-out> storefront
    When the doctor activates <link> in that tab before any re-check
    Then the request sequence shows a document navigation to <target> and no "_rsc" fetch of <target>
    And the sign-in host renders

    Examples:
      | signing-out | other   | link                             | target            |
      | doctor      | Academy | the profile chip                 | "/account"        |
      | Academy     | doctor  | the profile chip                 | "/account"        |
      | doctor      | Academy | «Мои события» in the header      | "/account/events" |
      | doctor      | Academy | «Мои события» in the mobile menu | "/account/events" |
