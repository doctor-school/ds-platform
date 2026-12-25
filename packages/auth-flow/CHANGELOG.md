# @ds/auth-flow

## 1.0.0

### Major Changes

- [#2572](https://github.com/doctor-school/ds-platform/pull/2572) [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One code step (003 EARS-42/41): sign-in by code and the post-registration confirmation draw the same step on both storefronts — «Проверьте почту» / «Проверьте телефон», the address exactly as typed (bold, wrapping inside the column), six letter-or-digit cells, «Подтвердить и войти», «← Изменить способ» / «← Изменить почту» beside the resend cooldown, and «Мы отправили новый код на …» after a resend; the sign-in method tabs are hidden on that step. Every code step — this one, the reset «Новый пароль» step and every resend note — names the email or phone exactly as the visitor typed it, never masked ([#2607](https://github.com/doctor-school/ds-platform/issues/2607)).

  The auth screens converge on the approved canvas (`design-source/auth.dc.html`) on both storefronts: «Создать аккаунт» / «Забыли пароль?» share one row under the sign-in card and its code step (`AuthCard` footer), the form column stands on the 16px mobile gutter (`AuthLayout`, the new `gutter-sm` spacing role), the return-context plate above a form bleeds by that same token so a 390 screen never scrolls sideways, and «Начать заново» on the reset code step sits on the content edge.

  The Academy sign-in and registration screens show the white «Doctor School» lockup on the dark page (the host states `darkSrc`, as the doctor host does); `dark:` now means the theme class in every app (`@custom-variant dark` in `@ds/design-system/globals.css`, the doctor app's local copy removed), so the swap follows the theme the page shows — the stored choice or the system scheme.

  Breaking (`@ds/design-system`): the 8-digit login code is gone — `LOGIN_OTP_LENGTH`, `EMAIL_CONFIRM_OTP_LENGTH` and every `otpLength` prop of `LoginCard` / `EmailConfirmCard` are removed (`CODE_STEP_LENGTH` = 6); `OtpFocusScreen` takes `backLabel` / `onBack` and no longer renders a title, a sent-to line, a length, a variant or a charset; `OtpField` drops the `plain` variant and its `variant` / `placeholder` props; `LoginCardCopy.otp.verifyTitle` / `codeLabel` are per channel and `resentTo` is new; `EmailConfirmCard` loses the co-equal sign-in / reset links (`links`, `renderLink`, the existing-account copy) and requires `onBack` and `resend`; `takePendingRegistration` is replaced by `peekPendingRegistration` over a `{ identifier, registration, form }` hold; `maskDestination` is removed and `LoginCard` / `PasswordRecoveryCard` render the destination unmasked ([#2607](https://github.com/doctor-school/ds-platform/issues/2607)).

  Breaking (`@ds/auth-flow`): the host config names its verify command in `api.verifyPath`; the code step submits the held registration values with the code to it and the accepted answer is the session — the post-verify password replay and the cold-step routing to `/login` are gone. A 021 access-condition refusal on the doctor verify reads as the registration door reads that condition.

- [#2898](https://github.com/doctor-school/ds-platform/pull/2898) [`59ba497`](https://github.com/doctor-school/ds-platform/commit/59ba49768494c1dd54cd8f3a86ca38e745dfb1e5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Auth screens on both storefronts ([#2882](https://github.com/doctor-school/ds-platform/issues/2882), canvas `design-source/auth.dc.html`): the password fields — sign-in, registration and the reset «Новый пароль» — show no placeholder. Under the six code cells every code step states how long the code lives: «Код действует 1 час.» for the registration confirmation and the reset code, «Код действует 5 минут.» for sign-in by code; a mailed code adds «Не видите письмо — проверьте папку «Спам».». The line is the code field's description, so a screen reader reads it with the field. «Эл. почта» keeps its two words on one line (no-break space) in the channel switch and the SMS hint.

  Breaking (`@ds/design-system`): `LoginCardCopy.password.passwordPlaceholder` and `RegisterCardCopy.passwordPlaceholder` are removed. New optional `OtpField.hint`, `OtpFocusScreen.codeHint`, `EmailConfirmCardCopy.codeHint`, `LoginCardCopy.otp.codeHint` (per channel) and `PasswordRecoveryCardCopy.complete.codeHint` (per held identifier).

  Breaking (`@ds/auth-flow`): the copy keys `login.password.passwordPlaceholder` and `register.passwordPlaceholder` are removed; `login.otp.codeLifetimeHint`, `verify.codeLifetimeHint` and `reset.codeLifetimeHint` are new.

- [#2995](https://github.com/doctor-school/ds-platform/pull/2995) [`acf0843`](https://github.com/doctor-school/ds-platform/commit/acf08437deb632da918cb1a07c25f123fa65d15d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Environment-agnostic storefront images ([#2981](https://github.com/doctor-school/ds-platform/issues/2981)): the SmartCaptcha site key is read from the runtime env `SMARTCAPTCHA_SITE_KEY` per request by the `@ds/auth-flow` server mounts instead of being baked as the `NEXT_PUBLIC_SMARTCAPTCHA_SITE_KEY` build arg, and `/__contour/app-paths-manifest.json` is served only when the runtime env sets `CONTOUR_MANIFEST=1`. `@ds/auth-flow` major: `AuthFlowHostConfig.botProtection` is now optional and resolved by the mounts — a host-stated value is replaced by the runtime one.

- [#3510](https://github.com/doctor-school/ds-platform/pull/3510) [`9e32b66`](https://github.com/doctor-school/ds-platform/commit/9e32b66fb30afe88e56afb74b3a5cdbf37e2f57d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A refused sign-in entry (too many attempts from one address, or the service not answering) now opens a refusal page instead of a bare server error on the storefronts and a lone error banner on the sign-in site: a light-hearted heading and text, a retry button that counts down the wait when the service names one, and a way back to the эфир, the home page or the two storefronts (003 EARS-72).

  Breaking for `@ds/auth-flow`: `storefrontEntry` returns a typed refusal (`{ refused }`) instead of throwing, the storefront doors are answered by `storefrontDoorGate` from each storefront's gate, and `SIGN_IN_HOST_UNAVAILABLE_HEADER` / `readSignInHostUnavailable` / `SignInHostUnavailable` are replaced by `ENTRY_REFUSAL_HEADER` / `readEntryRefusal` / `EntryRefusal`.

- [#2482](https://github.com/doctor-school/ds-platform/pull/2482) [`7f0019a`](https://github.com/doctor-school/ds-platform/commit/7f0019a99e5aa438e65e8b2bbcd6eee4d144d9b6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Auth-flow mechanics are package constants, not host data ([#2443](https://github.com/doctor-school/ds-platform/issues/2443), owner
  2026-09-29: «механика работы auth-flow к этим различиям не относится»).

  `AuthFlowHostConfig` no longer accepts `channels` or `returnTo`, and
  `AuthFlowRoutes` no longer accepts `allowAuthenticated`. The package serves sign-in codes over
  `AUTH_FLOW_CHANNELS` (`["email", "sms"]`) on every storefront, and the signed-in
  guard derives its one exemption from the host's reset route
  (`authenticatedAllowedRoutes(routes)`, 003 EARS-28). `identifierFieldSchema()`,
  `loginIdentifierFormSchema()` and `otpIdentifierFormSchema(channel)` no longer
  take a host config. Both host configs drop the keys; those values are unchanged.

  Return-target parking (014 EARS-6) is one package mechanism on both
  storefronts: `RETURN_TARGET_PARKING` (`ds_return_to`, 900 s, host-only), written
  by `parkReturnTarget(request, response?)` and read by the client store with no
  host argument. The Academy middleware and the doctor proxy both park on
  `/login`, `/register` and `/verify`. Behaviour change on the doctor storefront:
  an auth hop that lost the `returnTo` query param now lands on the parked target
  there too, as it already did on the Academy; the query param still wins when
  present. `parkReturnTarget` parks for a guest only - a request carrying the session
  cookie parks nothing - so the post-sign-in router prefetch of
  `/register?returnTo=...` no longer re-parks a target the success handler has
  already consumed (fixes a stale landing on a later plain `/login`,
  pre-existing on the Academy).

  The package also exports `AUTH_FLOW_PRODUCT_DIFFERENCE_FIELDS` — the fields that
  may differ per storefront (`register.promoField`, `landing.specialtyAware`,
  `consents`), each naming the clauses of its row in 021's new «Differences between
  storefronts» table.

  `@ds/storefront-shell` exports `SHELL_PRODUCT_DIFFERENCE_FIELDS` — the header
  `search`, cited in 017's new «Differences between storefronts» table.

- [#2460](https://github.com/doctor-school/ds-platform/pull/2460) [`103c74d`](https://github.com/doctor-school/ds-platform/commit/103c74deb7f6e51c0467c520ebfd1813272000bb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One registration-confirmation mechanism on both storefronts ([#2455](https://github.com/doctor-school/ds-platform/issues/2455)).

  - The doctor storefront now confirms a registration on its own `/verify` route
    (`apps/doctor/app/(auth)/verify/page.tsx`), the same `@ds/auth-flow/verify`
    step the Academy mounts: registration hands the visitor over with the address
    and the carried return target in the query. The in-place confirmation branch of
    the registration door is gone.
  - ONE confirm command on both hosts: the 003 `POST /v1/auth/verify` (address +
    code). The doctor-storefront command `POST /v1/storefront/doctor/confirm`, its
    `DoctorConfirm*` schemas and SDK types are removed — it was that 003
    verification plus a server-side landing decision.
  - The landing after confirmation is decided the same way on both hosts (owner
    decision «Б», 2026-09-29, 021 Amendment — 2026-09-29): the page of the эфир
    the visitor came from, even when it has ended or filled up (the page states
    that itself); an эфир that no longer exists → the default landing. The one
    public event read is asked on every host when the code is accepted; only its
    not-found answer means «no longer exists» — a failed read keeps the эфир page.
  - `AuthFlowHostConfig` breaking changes: `routes.verify` is required;
    `api.confirmPath`, `api.confirmCarriesReturnTarget` and
    `verify.deepLinkEntry` are removed (the verification mail is link-free, so the
    `/verify#email=` fragment is no address); the auth client's `confirm` is
    replaced by a typed `verify`. `resolveConfirmLanding` is removed.
  - The return-context card («Вы вернётесь к этому событию» + the эфир + the
    assurance line) is drawn on both storefronts, on «Вход», «Регистрация» and
    «Подтверждение», wherever the arrival resolved an эфир — the canvas `auth`
    draws it for both hosts. `returnTo.card` is removed from
    `AuthFlowHostConfig`; the sign-in door takes the same one эфир read as the
    other doors. Only a not-found answer drops the target, and on the Academy it
    drops the parked copy of that target too: after sign-in the visitor lands on
    the default landing, never on the page of an эфир that no longer exists. The
    parked target still carries every arrival the door does not judge (a room, the
    personal account, a direct arrival).
  - A signed-in visitor on the Academy `/verify` is sent to the landing the
    registration door would send them to (`/webinars`), not to `/account`.

### Minor Changes

- [#5019](https://github.com/doctor-school/ds-platform/pull/5019) [`bb3eab5`](https://github.com/doctor-school/ds-platform/commit/bb3eab599c5154a8730787fceb87ff3e6dd97d1e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 018 EARS-6 ([#1501](https://github.com/doctor-school/ds-platform/issues/1501)): `GET /v1/storefront/feed/{specialty}/lessons` answers `FeedLessons` — `{ lessonOfTheDay }`, one lesson per Moscow calendar day, the same for every reader of the specialty, or null when none qualifies. The candidates are the lessons of the published courses of the specialty's own directions that a doctor with no progress can start (not locked, not hidden, at least one step), in read order; the day's number picks one, with no storage and no job (`LearningDoctorService.lessonOfTheDay`, a fixed number of queries). The payload is the lesson's public metadata: title, length, course, school, the day it is chosen for and `href` to its first step (`doctorStepPath`); `state` is `gate` for a guest, `started` / `done` / null for a signed-in doctor. Public, `private, no-store`; an unknown specialty is the feed's 404 as on the sibling reads. `lessons` joins `SpecialtyFeed.blocks` between the schools and «Зачем это мне», and the doctor sees the «Уроки» block in the specialty feed: the lesson of the day as one featured content card with its school, course and length, leading to the lesson's first step; a started lesson says «Продолжить →», a done one carries its mark, a guest's card says «нужна регистрация» and leads to registration and back to the feed. Without a lesson the block says so; it has its own skeleton and its own «Повторить» on a failed read. The spec drops the mobile-application line until the application exists and the all-lessons link for good.

  018 EARS-11: the doctor storefront's auth flow admits a specialty feed (`/feed/<code>`, `routes.feed`) as a return target, so a guest who registers or signs in from the lesson card lands back on that specialty's feed. The Academy declares no feed and is unchanged.

- [#4261](https://github.com/doctor-school/ds-platform/pull/4261) [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-1…5, 8, 9, 10: the Academy page «Заявка автора» at `/apply` — a guest gets the account gate «Войти / Регистрация» that returns to the open form after sign-in or registration; a signed-in expert sends topic, specialty, format, about and consent once per tap (a server failure keeps the input and retries with the same key), sees «Заявка отправлена», and on a later visit «Ваша предыдущая заявка в работе» from `GET /v1/me/applications?kind=author`.

- [#2641](https://github.com/doctor-school/ds-platform/pull/2641) [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress sign-in hand-off on `/login` (003 EARS-44): `/login?method=code&handoff=<ref>` on both storefronts redeems the reference once per page load and opens straight on the code step «Мы отправили код на <address>»; a refused reference falls back to «По коду» with an empty field, a throttled one shows the usual «Слишком много попыток» line; `handoff` leaves the address bar by history replace in every case, and `/login` is served with `Referrer-Policy: no-referrer`. The sign-in code step no longer shows «Мы отправили новый код» on its first open under React StrictMode.

- [#2656](https://github.com/doctor-school/ds-platform/pull/2656) [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Six-digit codes in every emailed/SMS code ([#2636](https://github.com/doctor-school/ds-platform/issues/2636)): the Zitadel generators converge to six digits, `VERIFY_CODE_PATTERN` is `^[0-9]{6}$` and the BFF refuses any other value before an IdP hop. Code cells (003 EARS-22/EARS-42, 021 EARS-11): `<OtpField charset="numeric">` takes the `design-source/auth.dc.html` code-cell attributes (`pattern="[0-9]*"`, `autocapitalize`/`autocorrect` off, no spellcheck) and keeps only the digits of every keystroke, paste and autofill — a letter never fills a cell; `<OtpFocusScreen>` and `<PasswordRecoveryCard>` take the numeric charset — the digit keypad and one-time-code autofill on every registration, sign-in and reset code step of both storefronts. `resolveVerificationCode` follows the six-digit `VERIFY_CODE_PATTERN`.

- [#2667](https://github.com/doctor-school/ds-platform/pull/2667) [`a8eed16`](https://github.com/doctor-school/ds-platform/commit/a8eed16a5c10884386df93c1af1fd650296ef2d9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The Congress «Войти в кабинет» sign-in link now works in a browser that is already signed in ([#2659](https://github.com/doctor-school/ds-platform/issues/2659)). Signed in as the link's own account, `/login` goes straight to the carried target with no code (the hand-off answers `already_signed_in`, sends nothing and counts no redemption); signed in as another account, the code goes to the link's account and the code sign-in revokes the prior session, so the browser ends with the link account's session only.

- [#2815](https://github.com/doctor-school/ds-platform/pull/2815) [`f7405fb`](https://github.com/doctor-school/ds-platform/commit/f7405fb4e9b9a68f3fa353d469056d188229b415) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The phone row in /account can be filled in and confirmed on both storefronts ([#2776](https://github.com/doctor-school/ds-platform/issues/2776), 003 EARS-47…51, 59). A doctor adds or changes a number, receives a 6-digit SMS code, and the row shows the confirmed number with its badge. A number from the doctor's congress application is offered as «Из заявки на конгресс». A wrong code, and a number already confirmed on another account, get the same generic «Неверный код». `@ds/auth-flow/client` gains `requestPhoneCode` / `confirmPhone` and the shared `accountPhoneActions` adapter.

  BREAKING (`@ds/design-system`): `AccountProfileCard` takes a **required** `phoneActions` prop and a `copy.phone` block (`AccountPhoneCopy`). Every host must wire the phone transport, so no surface can render a phone row that does nothing.

- [#2827](https://github.com/doctor-school/ds-platform/pull/2827) [`afb9041`](https://github.com/doctor-school/ds-platform/commit/afb90416e89733c738cca23832c98a741077d1ec) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - SMS truthfulness on sign-in and reset (003 EARS-54, 55, 59, [#2777](https://github.com/doctor-school/ds-platform/issues/2777)). `LoginCard` gains an optional `copy.otp.channelSmsHint`, drawn under «Канал кода» only while «SMS» is selected; `PasswordRecoveryCard` gains an optional `copy.request.identifierHint(identifier)`, drawn under the identifier from its live value. The shared `@ds/auth-flow` doors fill both on every storefront: «Код по SMS придёт, только если телефон подтверждён в профиле…» under the SMS switch and, on `/reset`, while the identifier holds a phone; the reset code step for a phone now reads «Если телефон **N** подтверждён в профиле, мы отправили на него код по SMS…» (an email keeps «Код отправлен на …»). New copy keys `login.otp.channelSmsHint`, `reset.identifierPhoneHint`, `reset.completeDescriptionPhone`; new helper `isPhoneIdentifier` (the E.164 branch of the identifier union).

- [#3265](https://github.com/doctor-school/ds-platform/pull/3265) [`d8ab3cf`](https://github.com/doctor-school/ds-platform/commit/d8ab3cfd6532eec4e41db63a5953a4d114c50d82) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Войти», registration and password reset on both storefronts now run on the shared sign-in page, and the person comes back signed in on the page they started from. Signing out on a storefront also ends the shared sign-in, so the next «Войти» asks for the password again.

- [#3449](https://github.com/doctor-school/ds-platform/pull/3449) [`c8c05f2`](https://github.com/doctor-school/ds-platform/commit/c8c05f2845da1edaf3376eeda5a8c0fa103ad8b7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A doctor signed in on one storefront now opens pages on the other storefront already signed in, with no second «Войти» and no signed-out page shown first. Without a shared sign-in the page is the usual guest page.

- [#3534](https://github.com/doctor-school/ds-platform/pull/3534) [`b7e60a5`](https://github.com/doctor-school/ds-platform/commit/b7e60a50f125a4c0e587a073d979b3dd0aa7b01a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3174](https://github.com/doctor-school/ds-platform/issues/3174): one sign-out everywhere (003 EARS-10 amended, EARS-65). `POST /v1/auth/back-channel-logout` serves the storefront clients' provisioned OIDC Back-Channel Logout URI: a verified logout token revokes every storefront session linked to its `sid` on both storefronts; an invalid one revokes nothing. Refresh-token reuse on a linked session (a refresh Zitadel refuses as `invalid_grant`) now ends every linked session too; any other refused refresh — an IdP outage, a locked person — ends only the presenting session and records no theft. An IdP admin or console lock (failed passwords never lock) ends the person's sessions inside Zitadel, which refuses their refresh; the API adds no revocation of its own. Revocations record their ADR-0001 §7.3 reason: `logout`, `force` (back-channel logout, a refused refresh) or `theft_detected` (the reuse cascade). The storefront sign-out runs through its own `/auth/sign-out` route (`storefrontSignOut`, both storefronts), which calls the API sign-out and sets the signed guest marker so the next navigation runs no silent check.

- [#3620](https://github.com/doctor-school/ds-platform/pull/3620) [`b35d573`](https://github.com/doctor-school/ds-platform/commit/b35d573a0e9e15c315cf9f8e0c641c5917f9a29f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3565](https://github.com/doctor-school/ds-platform/issues/3565): the five legacy routes that minted a storefront session with no link to a shared (Zitadel) session are retired — `POST /v1/auth/login`, `/v1/auth/login/otp`, `/v1/auth/password/reset/complete`, `/v1/auth/verify` and `/v1/storefront/doctor/verify` now answer 404, and the unlinked `SessionService.establish` path is gone. Every credential check runs on the sign-in host, and a storefront session is minted only by the storefront callback (003 EARS-8 amended, EARS-69), so every session takes part in the one sign-out. The SDK drops the retired operations.

- [#3696](https://github.com/doctor-school/ds-platform/pull/3696) [`75cd103`](https://github.com/doctor-school/ds-platform/commit/75cd103965f30efdb845bff8e26a01517c9aabf3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Entry into the specialty feed (018 entry, 017 EARS-1 / EARS-6 / EARS-7, 021 LD-4, [#3674](https://github.com/doctor-school/ds-platform/issues/3674)): a direct arrival with a remembered specialty lands on that specialty's feed `/feed/<code>` (the doctor host's `landing.specialtyFeed` is now the route template `/feed/:code`), and the home when nothing is chosen. Choosing a specialty in the home catalog opens its feed. The doctor header gains «Моя лента» → `/feed`, a server redirect to the remembered specialty's feed, or to the home specialty catalog (`/#specialties`) when none is chosen. `@ds/e2e`'s navigation model lets an item declare the pages its href redirects to (`landing.redirectsTo`), and the derived walk accepts only those, each with its own evidence (`landingEvidenceAt`, replacing `landingEvidence`).

- [#4164](https://github.com/doctor-school/ds-platform/pull/4164) [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 ([#4017](https://github.com/doctor-school/ds-platform/issues/4017)): the doctor storefront's school screen `/schools/{slug}` — poster header, «О школе», the school's courses as the doctor content card (`FeedCard` variant Б) and the guest gate returning to the school — and the course header over the course path (school breadcrumb, academic hours, document, the rules summary of what opens when, what counts as done and that the certificate needs the whole course, the partner mark); a one-module course shows no module level.

- [#2229](https://github.com/doctor-school/ds-platform/pull/2229) [`1e9079e`](https://github.com/doctor-school/ds-platform/commit/1e9079e249f094046a38edadc50ae9b8ec709d6e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One auth core for both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1). The auth client,
  the error dictionary, the bot-protection composition and the field rules move
  out of `apps/portal/lib` and `apps/doctor/lib` into the new private package
  `@ds/auth-flow`, which each host mounts through a value file
  (`lib/auth-flow-config.ts`): the paths, the OTP channels, the captcha site key
  and every sentence a doctor reads stay the host's, the rules are the package's.

  One user-visible delta rides along, and it is the point of gate row 13 ([#2001](https://github.com/doctor-school/ds-platform/issues/2001)):
  on the doctor storefront a 429 from the confirmation step now renders
  «Слишком много попыток. Подождите пару минут и попробуйте снова.» instead of
  «Код не подошёл. Попробуйте ещё раз.» — the confirm-step `catch` routes through
  the same dictionary as every other auth failure, so the status decides the
  sentence. The Academy keeps its own wording and behaviour; its captcha token
  now travels in the `x-smartcaptcha-token` header instead of the request body
  (the api has always accepted both), which is the one transport contract the
  package owns.

- [#2239](https://github.com/doctor-school/ds-platform/pull/2239) [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One server auth read for both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1). The
  session cookie, the authenticated SSR read with its ADR-0001 §6 fingerprint
  headers, the signed-in guard on the auth screens and the `returnTo` parking
  rule move out of `apps/portal/lib/{header-auth,return-to-origin,use-redirect-if-authenticated}.ts`
  and `apps/doctor/lib/{session,shell-auth}.ts` into `@ds/auth-flow/server`. Each
  host keeps only its own route values (`lib/auth-flow-routes.ts`): which paths
  are its auth screens, which of them a signed-in user may still complete, and —
  on the Academy — the cookie the middleware parks a return target in.
  `@ds/auth-flow/server` re-exports the session declaration that stays owned by
  `@ds/events-storefront/server`, so the cookie name and the fingerprint surface
  exist once in the repo and auth consumers read them from one address.

  Two user-visible deltas ride along. The doctor storefront's `/register` gains
  the signed-in guard it never had ([#675](https://github.com/doctor-school/ds-platform/issues/675) parity): a signed-in doctor opening it is
  sent on instead of being shown a registration form. And a doctor who is sent to
  `/login?returnTo=/account` now lands back on `/account` after signing in
  ([#1987](https://github.com/doctor-school/ds-platform/issues/1987)) instead of on the events landing — the Academy already did this; the
  `/account` landing shape now lives in the shared codec both hosts read.
  Everything else — the screens, their copy, the order of the steps — is
  unchanged on both storefronts.

- [#2561](https://github.com/doctor-school/ds-platform/pull/2561) [`61543e5`](https://github.com/doctor-school/ds-platform/commit/61543e5e9ee265515f5eb49ec136d5fa948422f0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The congress registration confirmation letter (site form and registrar desk)
  carries no link, no button and no URL again — HTML and text parts (046 EARS-15).
  The 046 submission letters keep their «Мои заявки на Конгресс» link.

  `/login?method=code` opens the sign-in card on «По коду» on both storefronts
  (003 EARS-43). `@ds/auth-flow/login/route` exports `LOGIN_METHOD_PARAM` and
  `resolveLoginMethod` (closed allow-list: only `code` preselects the email-code
  method; anything else keeps «Пароль»), and `LoginDoor` takes `defaultMethod`.
  The tab bar stays and the carried `returnTo` is handled exactly as before.

- [#2492](https://github.com/doctor-school/ds-platform/pull/2492) [`1cb4407`](https://github.com/doctor-school/ds-platform/commit/1cb4407ad373d69480b4c8ebded47bb82161912a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One sign-out destination on both storefronts ([#2488](https://github.com/doctor-school/ds-platform/issues/2488)).

  - `@ds/auth-flow/host-config` exports `SIGN_OUT_DESTINATION` (`"/"`, 003
    EARS-10): where a visitor lands after signing out from `/account`. A package
    constant, not host data — the two storefronts cannot diverge on it.
  - The Academy account page now sends a signed-out visitor to the storefront home
    (`/`) instead of `/login`; doctor.school already did. Both account screens
    navigate to the package constant.

### Patch Changes

- [#4264](https://github.com/doctor-school/ds-platform/pull/4264) [`b0f7a37`](https://github.com/doctor-school/ds-platform/commit/b0f7a37961a2b8d790105b225c3b4644e4db5ede) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-18: the Academy home's partnership form posts into the application queue (`POST /v1/public/applications/partnership`) with an idempotency key per attempt and the invisible SmartCaptcha token; the portal no longer writes the interim file store. The stage observer reads the queue row instead of a portal file. The form's SmartCaptcha notice is the shared `@ds/auth-flow` `BotProtectionDisclosure`, which gains an `on-primary` tone for the brand surface.

- [#2663](https://github.com/doctor-school/ds-platform/pull/2663) [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Мои события» on both storefronts ([#1972](https://github.com/doctor-school/ds-platform/issues/1972)): the page moves into `@ds/events-storefront` (`./my-events`, `MyEventsRoute`) with its row→card projection and copy, and both hosts mount it — the Academy at `/account/events` as before, the doctor storefront at its new `/account/events`, linked from the `/account` hub. Online and hybrid rows now show the viewer's time zone with an explicit label after hydration; offline rows stay МСК; the page-level «Часовой пояс · Москва · UTC+3» line is gone, each time carries its own zone. The guest door carry `withReturnTarget` moves into `@ds/schemas` (`@ds/auth-flow` uses it from there).

- [#3053](https://github.com/doctor-school/ds-platform/pull/3053) [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The sign-in door's landing keeps the hybrid event page's tab (020 LD-9 / EARS-5, [#2072](https://github.com/doctor-school/ds-platform/issues/2072)): `resolveReturnLandingPath` re-homes `/webinars/<slug>?mode=offline|online` onto the host's event route with the validated tab, so a doctor who signs in from the Academy «Онлайн» tab lands back on it instead of the default «Очно».

- [#3941](https://github.com/doctor-school/ds-platform/pull/3941) [`cb37f3f`](https://github.com/doctor-school/ds-platform/commit/cb37f3f9a9a381b99026d5424b06b9159f7cacf5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2272](https://github.com/doctor-school/ds-platform/issues/2272): a doctor whose эфир no longer exists, landed on the default page after confirming the code or signing in, now reads a one-time line on that page saying the эфир is no longer available and what the page offers instead — on the doctor storefront's home and specialty feed and on the Academy listing. The line is shown once: the address loses its marker after the first render, so a reload does not repeat it.

- [#2709](https://github.com/doctor-school/ds-platform/pull/2709) [`c9f83ad`](https://github.com/doctor-school/ds-platform/commit/c9f83adaeb194a3d53f33a019c45a2e26ccdb489) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The event a visitor returns to beside `/login`, `/register` and `/verify` (both storefronts) now promises only the return — «После входа вы вернётесь сюда же.» / «После подтверждения почты вы вернётесь сюда же.» — with no seat promise ([#2468](https://github.com/doctor-school/ds-platform/issues/2468)), and the phone layout shows that line under the event card too, as the wide layout always did ([#2465](https://github.com/doctor-school/ds-platform/issues/2465)).

- [#2691](https://github.com/doctor-school/ds-platform/pull/2691) [`4f6fb18`](https://github.com/doctor-school/ds-platform/commit/4f6fb1869cbf13a68d7433c7aaf798fac21af4ab) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The registration code step on both storefronts (`/verify`) sends an accepted code once: from «Код принят — входим…» until the page moves on, «Подтвердить и войти» stays busy and inert, and a click, Enter or a re-typed or pasted code no longer posts the spent code again — so the visitor no longer sees a «code did not fit» error under the success row ([#2469](https://github.com/doctor-school/ds-platform/issues/2469)).

- [#2687](https://github.com/doctor-school/ds-platform/pull/2687) [`f4be8fc`](https://github.com/doctor-school/ds-platform/commit/f4be8fc90d07cd167141150a7c5bbcdf63426a0f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Auth tab titles on both storefronts ([#2470](https://github.com/doctor-school/ds-platform/issues/2470)): the Academy `/login`, `/verify` and `/reset` now name the screen in the browser tab («Вход — Doctor.School», «Подтверждение почты — Doctor.School», «Восстановление пароля — Doctor.School»), the same titles the doctor storefront shows. The four auth titles live once in `@ds/auth-flow/copy` (`AUTH_FLOW_PAGE_TITLES`) and both hosts project them.

- [#2689](https://github.com/doctor-school/ds-platform/pull/2689) [`406ef0c`](https://github.com/doctor-school/ds-platform/commit/406ef0c73e1ceafe668f77422ad09cae2b3ad298) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Sign-in on /login judges the carried эфир again when the sign-in succeeds (password and code, both storefronts): an эфир unpublished or removed while the page stood open lands the visitor on the default landing instead of a 404.

- [#3735](https://github.com/doctor-school/ds-platform/pull/3735) [`6524fa1`](https://github.com/doctor-school/ds-platform/commit/6524fa149d6feb1586f316004bf435d00469491e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2478](https://github.com/doctor-school/ds-platform/issues/2478): unknown addresses on both storefronts now render the not-found state of the platform's one error page — in Russian, inside the storefront shell (signed-in header included), HTTP 404 — instead of Next.js's English default (the Academy) or a bare white page (the doctor storefront). The page body is a new `StatusPage` design-system block; the sign-in refusal page now renders on it unchanged.

- [#3931](https://github.com/doctor-school/ds-platform/pull/3931) [`cea32b7`](https://github.com/doctor-school/ds-platform/commit/cea32b79bc496b99220c03bca8d072dfbde76a1b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Product copy on both storefronts no longer says «бесплатно» or who pays for the education. The doctor home hero, the footer note, the registration screen and the partner-data consent, the Academy «Что такое Doctor.School» cards and the golden-seed event descriptions drop the phrase. A zero Pul cost shows nothing: the event page has no «Участие» row and the event card has no cost chip; a positive cost still reads «N Pul». The event-page partner plate is headed by the partner-material mark «Партнёрский материал» instead of «При поддержке».

  Breaking for `@ds/design-system`: `EVENT_PAGE_COPY.priceFree` / `EventPageCopy.priceFree`, the `WebinarCard` `freeLabel` prop and the `EventSignupCondition.tone` field are removed.

- [#2622](https://github.com/doctor-school/ds-platform/pull/2622) [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One event-time formatter (004 EARS-12 as amended): `formatEventTime` in `@ds/schemas` presents an online/hybrid event in the viewer's zone and an offline one in Moscow, with an explicit «МСК» / «GMT±N[:MM]» label and grouping keys of the shown time; `@ds/events-storefront` re-exports it and adds `useViewerZone()` (`./ui`); the design system adds the `min-w-zone-label` token. Every former Moscow-time copy (portal, admin, auth-flow, doctor feed, event page, mailer) now delegates to it pinned to Moscow — output unchanged.

- [#2935](https://github.com/doctor-school/ds-platform/pull/2935) [`6d58229`](https://github.com/doctor-school/ds-platform/commit/6d58229bb05897b4e121b7e2f56a22dcf2f73de4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `OtpCodeFieldSchema` is the six-digit `code` FieldSpec rule, so the sign-in and password-reset code steps refuse an incomplete code in the browser with «Введите код.», keep the typed digits and send no request (003 EARS-22, [#2899](https://github.com/doctor-school/ds-platform/issues/2899)).

- [#2952](https://github.com/doctor-school/ds-platform/pull/2952) [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A signed-in visitor opening their own congress sign-in link is now redirected by the server straight to the account, with no login page shown. The api gains a read-only `POST /v1/auth/login/otp/handoff/own` check (session required; never redeems the link or sends a code).

- [#3099](https://github.com/doctor-school/ds-platform/pull/3099) [`e712be2`](https://github.com/doctor-school/ds-platform/commit/e712be27b7564e1a925532377002638c1164489b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The sign-in code step reached by SMS no longer claims the code was sent ([#2997](https://github.com/doctor-school/ds-platform/issues/2997)): it reads «Если номер … подтверждён в профиле, мы отправили на него код.» and, after a resend, «… новый код.». `login.otp.sentTo` / `resentTo` become per-channel (`{ email, sms }`) and `LoginCard`'s `sentTo` / `resentTo` receive the channel as their second argument. The e-mail branch is unchanged.

- [#3478](https://github.com/doctor-school/ds-platform/pull/3478) [`6eb85b4`](https://github.com/doctor-school/ds-platform/commit/6eb85b467b431570d069a232582126bccefa24da) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-71 ([#3414](https://github.com/doctor-school/ds-platform/issues/3414)): a storefront entry carrying a land-only event return (the header «Войти» / «Регистрация» on an event page) records that event as the entry intent's event target, so the sign-in host shows the event's card; the land-only return still registers nothing.

- [#3666](https://github.com/doctor-school/ds-platform/pull/3666) [`e14c930`](https://github.com/doctor-school/ds-platform/commit/e14c930bcf16cf120b706a1757fedb9aa0c822bb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Silent check on the other storefront ([#3660](https://github.com/doctor-school/ds-platform/issues/3660), 003 EARS-63): a browser prerender or navigational prefetch of a checkable page (`Sec-Purpose: prefetch` / `prefetch;prerender`, e.g. Chrome's address bar, also when the legacy `Purpose: prefetch` is sent beside it) is now refused with `503`, so the browser discards it and the real navigation runs the check — a doctor signed in on the Academy who types the doctor storefront's address now arrives signed in instead of on an unchecked guest page. The storefront proxy logs one line per check decision and the sign-in-host entry one line per entry decision (the record it met and how the entry ended), with no identifiers.

- [#3963](https://github.com/doctor-school/ds-platform/pull/3963) [`dd1392f`](https://github.com/doctor-school/ds-platform/commit/dd1392f5d6f5cd0dc36ec520e9f1f953e6244644) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3956](https://github.com/doctor-school/ds-platform/issues/3956): a doctor whose эфир no longer exists and who has no remembered specialty now lands on the events feed `/events` instead of the home, so the one-time line saying the эфир is no longer available is on the first screen; with a remembered specialty the landing stays that specialty's feed. The home no longer shows the line.

- [#2239](https://github.com/doctor-school/ds-platform/pull/2239) [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2027](https://github.com/doctor-school/ds-platform/issues/2027) — the account FAMILY is a legal return target on both storefronts. The
  shared return-target codec derives the family from the one `routes.account` each
  host already declares (a prefix with a segment boundary, so `/accounts` and
  `/account-evil` are still refused) and hands back the matched page rather than
  the cabinet root. The Academy's `/account` and `/account/events` guest bounces
  now carry their own page to the door, so a doctor who opened «Мои события» and
  signed in comes back to it instead of landing on the discovery listing.

- [#2239](https://github.com/doctor-school/ds-platform/pull/2239) [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2027](https://github.com/doctor-school/ds-platform/issues/2027) — the auth flow reads the same on both storefronts. Four rules are written
  down in the `@ds/auth-flow` README (S1 a guest on a closed page is turned around
  on the server, before any paint, carrying their own page; S2 a signed-in visitor
  is bounced off the auth forms the same way; S3 every hop between the entry
  screens carries the return target forward through the shared helper, never a
  bare route literal; S4 every landing honours the carried target through the
  host's one landing rule), and every deviation from them is fixed here.

  On doctor.school the confirmation screen's «Войти», the login screen's «Забыли
  пароль», the reset screen's «Войти», the cabinet's password link and the
  `/register` landing now all carry the target; on the Academy the same is true of
  the `/login` and `/verify` recovery links and of `/reset`, whose «Войти» link
  and post-completion landing learn about the carried target for the first time.
  A doctor who arrives at a closed page and wanders between entry, registration,
  confirmation and recovery comes back to the page they opened, whichever screen
  they finished on.

- [#2324](https://github.com/doctor-school/ds-platform/pull/2324) [`5064784`](https://github.com/doctor-school/ds-platform/commit/506478497fa1b6879a8f26eb60c01db32d145113) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One sign-in door on both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1). `@ds/auth-flow/login`
  owns the `/login` screen — the identifier and password fields, the method switch, the
  return-context card and the post-sign-in landing — and both hosts mount it from their
  own route file plus host config. The Academy door is now rendered by the package rather
  than by `apps/portal/app/login/page.tsx`, with no change a signed-in user can see.

  On the doctor storefront the door gains what only the Academy had: the submit button
  reports its in-flight state (`aria-busy`) instead of going quiet, the SmartCaptcha
  challenge is rendered where the api asks for a token, and the «passing the automated
  check» processing notice appears while that token is minted. The same notice now also
  shows on the doctor `/register` and `/reset` screens, which sit inside the shared
  `AuthShell` frame this PR moves into the package. Copy, field order and the steps
  themselves are unchanged on both storefronts.

- [#2338](https://github.com/doctor-school/ds-platform/pull/2338) [`8ae9c15`](https://github.com/doctor-school/ds-platform/commit/8ae9c15f908d94e49a857121c70a4e9390f1ca14) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One sign-up door on both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1).
  `@ds/auth-flow/register` owns the `/register` screen — the credential fields, the
  consent block, the bot-protection challenge and the post-registration confirmation
  step — and both hosts mount it from their own route file plus host config. The
  Academy door is now rendered by the package rather than by
  `apps/portal/app/register/page.tsx`, with no change a signed-in user can see.

  Both doors gain the already-registered visitor's way out, «Уже есть аккаунт?
  Войти» ([#2331](https://github.com/doctor-school/ds-platform/issues/2331)), which carries the return target forward like every other
  transition between auth screens; the shared error dictionary now answers a
  rate-limited (429) or failing (5xx) sign-up with the same sentence on both hosts;
  and a return target only rides along once the shared guards have revalidated it.

  Consent tiers, the medical-worker declaration and the partner-data item stay host
  DATA, so each storefront keeps asking exactly what it asked before. The doctor
  storefront's confirmation step is unchanged in what it does and says — it is now
  rendered by the package.

  `<RegisterCard>` draws ONE sign-up composition now. The three host-divergence
  knobs (`submitBlock`, `spacing`, `pendingAffordance`) are gone and the block
  follows the owner's canvas on both storefronts: no consent-withdrawal sentence
  stands on the door (the package default `managerNote` is gone; `consentNote`
  stays a generic slot no host fills), a hairline rule separates the conditions, the
  read-only «продолжая, вы соглашаетесь…» statement stands after that frame and
  above the challenge, and the optional opt-in below the submit carries no
  «необязательно» marker — its position says it. A new `partnerPlateSlot` renders
  the partner-link notice under the promo field. `<LoginCard>` moves the challenge
  from the head of the sign-in-code step to directly above the button it protects,
  as it already stood on the password method. The `Checkbox` box no longer shrinks
  when its label wraps onto several lines.

  Every auth sentence now has ONE source: the package copy defaults, taken from the
  owner's auth canvas. A host config states the SET of fields it renders, its routes,
  endpoints, channels and brand assets — no host words a field any more. The
  optional `copy` deep-partial override carries exactly one host statement: the
  Academy's brand panel (eyebrow «Академия Doctor.School», headline «Среда обитания
  экспертов здравоохранения», sub-copy «Эфиры, программы и сертификация от
  практикующих экспертов — в одном пространстве.», footer «© Doctor.School.»); the
  doctor storefront keeps the package brand copy. On the doctor storefront the
  return-context panel beside the door takes the brand panel's measures: the
  eyebrow at .14em in the panel's pale blue, the assurance line at 14px on the 1.6
  line in the same pale blue, capped at 44ch. `AuthFlowBrandCopy.subcopy` is
  `string | null`, and `<AuthShell>` renders no sub-copy node when its `copy.subcopy`
  is absent or null. The sign-in password field shows the same canvas `••••••••`
  placeholder as sign-up on both hosts (new optional
  `LoginCard` `copy.password.passwordPlaceholder`, package default in auth-flow).

  The sign-up button is LIVE in every state, as the owner's canvas draws it. The
  disabled submit and the reason line beside it are gone — with them the
  `RegisterCardProps.unmetPrecondition` prop and the `RegisterCardTestIds.submitReason`
  test id, both removed from the block's public surface (breaking for any consumer
  that set them; both storefronts are updated here). Pressing with an access
  condition still ungranted states it UNDER the row it belongs to — the same
  sentence as before, now tied to its own checkbox, which turns to the danger tone
  while the statement stands — and sends no command; granting one condition clears
  only its own statement, and the optional opt-in never states anything. A host
  that words a condition its read model carries no statement for says so in the
  card's error banner instead, so a misconfiguration fails at the door rather than
  silently at the server.

  The consent block is drawn from the canvas: the access-conditions frame loses its
  filled header bar for a quiet eyebrow inside a uniform padding, the two
  conditions are separated by a hairline rule, and every consent label — the
  marketing opt-in included — is bold in the ink tone above a small quiet help
  line. `Checkbox` therefore renders its label bold everywhere it is used, and
  paints its box in the danger tone while the control it wraps is `aria-invalid`.

  The auth card family now renders to the canvas measures on both storefronts: the
  logo, the card and the processing notice under it share a 440px column (new
  `--container-auth` token, `max-w-auth`); the title stands 10px above its
  sub-copy; the badge glyph is 26px and takes the tile's accent in dark mode too;
  the «Уже есть аккаунт? Войти» line sits 24px under the form instead of 36px; an
  error-free sign-up card no longer reserves an empty banner gap above the glyph;
  the invisible bot-protection mount no longer adds a second gap above the submit;
  the password hint hangs 7px under its field; the processing notice under the card
  is a left-aligned faint 12/18 line; and the sign-up password field shows the
  canvas `••••••••` placeholder (new `RegisterCardCopy.passwordPlaceholder`).

- [#2408](https://github.com/doctor-school/ds-platform/pull/2408) [`247b352`](https://github.com/doctor-school/ds-platform/commit/247b3524c9addd7e7ebf83a19ac8615a79b3e306) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One password-recovery flow on both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1).
  `@ds/auth-flow/reset` owns both stages of «Сброс пароля» — the identifier step
  behind the invisible challenge, the code and new-password step with its reveal
  toggle, the resend with its neutral notice, «Начать заново» and the way back to
  sign-in — and both hosts mount it from their `/reset` route through
  `@ds/auth-flow/reset/route`. A signed-in doctor can still open `/reset` (the
  cabinet «Сменить пароль» entry), and a completed reset still lands signed in on
  this host's account page — or on the account or эфир page the visitor arrived
  carrying; any other carried page, an эфир room included, lands on the account
  page.

  What a visitor can notice: the words now follow the owner's canvas on both
  hosts — «Сброс пароля» / «Новый пароль», «Отправить код сброса», «Задать новый
  пароль», «← Вернуться ко входу» and the conditional «Если для … есть аккаунт, мы
  повторно отправили код.» (the doctor storefront used its own wording before);
  the card shows the canvas key glyph; the doctor storefront's new-password field
  gains the show-password toggle the Academy already had; and a reset that
  started from an эфир on the doctor storefront now completes that registration
  before landing, as sign-in does. The doctor storefront, which serves no SMS,
  accepts an email address in the identifier box. The code field is unchanged.
  A refused request, a refused code or password and a refused resend are now
  said in the one error plate above the key glyph, as on the other sign-in
  screens; asking for a new code withdraws a standing «Код не подошёл или пароль
  отклонён.».

- [#2388](https://github.com/doctor-school/ds-platform/pull/2388) [`c754a6d`](https://github.com/doctor-school/ds-platform/commit/c754a6d5a11e8d72ef26d7cc756cc26cafda3977) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One confirmation step on both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1).
  `@ds/auth-flow/verify` owns the «Проверьте почту» step — the code field, the
  resend link with its notice line, the success banner and the «Уже
  регистрировались?» way out — and both hosts render it: the Academy mounts
  `@ds/auth-flow/verify/route` from `apps/portal/app/verify/page.tsx`, the doctor
  storefront renders the same body inline on its registration door. The Academy
  deep link from the verification mail (`/verify#email=…`) keeps working; a host
  opts into it with `verify.deepLinkEntry`.

  What a visitor can notice: every failure — a wrong code, a refused resend, a
  rate-limited (429) or failing (5xx) request — now appears as ONE banner above the
  title, worded by the shared error dictionary on both hosts; an incomplete code
  says «Введите код.»; the doctor storefront shows «Код принят — входим…» once the
  code is accepted and refreshes the page after landing, as the Academy did.
  The code stays six characters with a letter-capable keyboard.

  `<EmailConfirmCard>` follows the owner's canvas: canvas eyebrows and gaps, the
  hint and the resend notice at the 13px `caption` step, a hairline rule above the
  already-registered block, the two actions sharing one
  wrapping row, and the error plate above the title. New, additive: a `testIds`
  prop (defaults are the ids the block shipped with) and the exported
  `EMAIL_CONFIRM_TEST_IDS` / `EmailConfirmCardTestIds`.

- [#2418](https://github.com/doctor-school/ds-platform/pull/2418) [`b2aff14`](https://github.com/doctor-school/ds-platform/commit/b2aff149c351d8fb23b197d4816f1cb33289385d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-7 ([#2242](https://github.com/doctor-school/ds-platform/issues/2242)): a guest who opens a doctor-storefront room URL `/events/<slug>/room` is now redirected to this host's `/login?returnTo=%2Fevents%2F<slug>%2Froom` instead of the event page, and signing in lands them back in the room where the entry gate re-runs — the same door the Academy room uses. The `@ds/room` return codec now validates a room return against the host's own event-page shape (`/webinars/<slug>` or `/events/<slug>`), and the doctor auth-flow config states `room: "/events/:slug/room"`. The shared sign-in and sign-up mounts (`@ds/auth-flow` `LoginRoute` / `RegisterRoute`) now answer a room return from the host's `routes.room` as a landing in its own right, like the account family, so a host without a parking cookie no longer drops it on the default landing.

- [#2416](https://github.com/doctor-school/ds-platform/pull/2416) [`5734653`](https://github.com/doctor-school/ds-platform/commit/57346537ff53a3e42223da952d86f50f30eb592e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A doctor who signs in on the doctor storefront now lands where a doctor who was
  already signed in lands ([#2333](https://github.com/doctor-school/ds-platform/issues/2333), 021 EARS-3 / LD-4): the specialty feed when a
  specialty is remembered — including one kept on the PROFILE rather than in this
  browser's guest cookie — and the front page otherwise.

  The door's landing is decided at guest render, when no session exists and only
  the guest cookie can be read. The shared sign-in, sign-up and confirmation
  mounts now also hand their door a server action (`signedInLandingAction`, a
  package-internal module the mounts import directly — deliberately not exported
  from the `@ds/auth-flow/server` barrel, which also reaches client code) that runs the SAME `resolveArrivalLanding` rule again on
  the action's own request, which carries the new session cookie. The door awaits
  it after password sign-in, after code sign-in and after the post-confirmation
  sign-in, then completes the carried target over it exactly as before: a
  validated `returnTo` still wins, and a failed call keeps the guest-time landing.
  The action closes over the host's landing config (encrypted by Next), so the
  browser passes no argument. The Academy's landing is a constant, so it gets no
  action and behaves byte for byte as before.

- [#4806](https://github.com/doctor-school/ds-platform/pull/4806) [`0f0ad57`](https://github.com/doctor-school/ds-platform/commit/0f0ad57d1e3223ab7124ff38b1363be43eb579d2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - On the doctor storefront the header «Войти / Регистрация» brings the visitor back
  to the course, step or school page they were on ([#4801](https://github.com/doctor-school/ds-platform/issues/4801)), after a sign-in and after
  «Создать аккаунт». Only the page's path is carried, so no interest in a school is
  recorded. Event pages, home, feeds, the room and the Academy behave as before.

- [#2952](https://github.com/doctor-school/ds-platform/pull/2952) [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Keep the sign-in form unmounted while a signed-in congress handoff resolves and returns to the account. Another account still receives the existing code step, and failed requests retain the existing retry form.

- [#2498](https://github.com/doctor-school/ds-platform/pull/2498) [`f497914`](https://github.com/doctor-school/ds-platform/commit/f4979144b471764dc32748ef614dcd4100dde15e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A registration intent lives only inside the sign-in flow that carried it
  ([#2495](https://github.com/doctor-school/ds-platform/issues/2495), 014 EARS-6 amendment 2026-09-30). The shared `parkReturnTarget` rule
  now drops the parked `ds_return_to` target when a guest opens an auth door
  (`/login`, `/register`, `/verify`, `/reset`) without a guard-clean `returnTo`,
  so pressing «Записаться», abandoning the sign-in and later signing in through
  the header no longer registers the visitor. Both storefronts wire the same four
  doors; the reset door joins the doctor proxy and the Academy middleware matcher.

- [#2493](https://github.com/doctor-school/ds-platform/pull/2493) [`972ccca`](https://github.com/doctor-school/ds-platform/commit/972ccca5d12e9bbe83f2be7c0c4ca90aa9401e9e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The header «Войти / Регистрация» brings the visitor back to the event page and
  never registers them ([#2487](https://github.com/doctor-school/ds-platform/issues/2487)): on both storefronts, on an event page the guest
  link carries that page as a land-only return — the page plus the fixed
  `?intent=land` marker, one shape in `@ds/schemas`
  (`formatLandOnlyReturnTarget` / `parseLandOnlyReturnTarget`). The doors carry it
  end-to-end (the same-origin guard keeps exactly this marker, so the parking
  cookie keeps it too) and the shared completion lands on the page without
  `RegisterForEvent`. The event page's own registration button is unchanged. Home,
  feeds and the auth doors keep the bare route.

- [#3686](https://github.com/doctor-school/ds-platform/pull/3686) [`070ffbb`](https://github.com/doctor-school/ds-platform/commit/070ffbb2c417d824f902b049e0dfcf7d7dcdb088) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-63 (a): a sign-in on one storefront voids the other storefront's older guest marker through a sign-in signal cookie on the shared parent domain, so the next navigation there runs the silent check instead of staying a guest for up to 10 minutes ([#3685](https://github.com/doctor-school/ds-platform/issues/3685)).

- [#2401](https://github.com/doctor-school/ds-platform/pull/2401) [`e07356d`](https://github.com/doctor-school/ds-platform/commit/e07356d418754d8886f35ad485465fde731907de) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-40 ([#2394](https://github.com/doctor-school/ds-platform/issues/2394)): a `/verify` opened with no address — no `?email=` query and no `#email=` fragment — now replaces onto `/register`, carrying a same-origin `returnTo`, instead of rendering the step with «ваш аккаунт». The confirmation step always has an address, so the `fallbackDestination` / `missingIdentifier` copy and the address-less resend/submit branches are gone.
- Updated dependencies [[`b7b2f39`](https://github.com/doctor-school/ds-platform/commit/b7b2f3979a63ec6f923b09811473916cba2728b9), [`3e5d784`](https://github.com/doctor-school/ds-platform/commit/3e5d7841bb990d843bea6bc868f6ac01d67557e5), [`7c69aa0`](https://github.com/doctor-school/ds-platform/commit/7c69aa082318b3513ec5b711ff16bda37b747137), [`b023c1e`](https://github.com/doctor-school/ds-platform/commit/b023c1eac43a77fd9c59bbc457571bdf204718ad), [`edcf6f2`](https://github.com/doctor-school/ds-platform/commit/edcf6f2b661479fdf6678d423a0dd72af8f54d10), [`2c6b386`](https://github.com/doctor-school/ds-platform/commit/2c6b386ec31fe60f214ee05502cd6089acd292c9), [`24e940f`](https://github.com/doctor-school/ds-platform/commit/24e940f36a1ee46b00902dd3dfc011dc5395f701), [`e782e24`](https://github.com/doctor-school/ds-platform/commit/e782e24b5ed9144c2c8139b35fccd42c04703339), [`cfb91e6`](https://github.com/doctor-school/ds-platform/commit/cfb91e68017cca109c9c119beae25af930ad9d91), [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4), [`492f37a`](https://github.com/doctor-school/ds-platform/commit/492f37ae4de5086a7b6366c9b6d40a6283b10d1a), [`bb3eab5`](https://github.com/doctor-school/ds-platform/commit/bb3eab599c5154a8730787fceb87ff3e6dd97d1e), [`9f76b15`](https://github.com/doctor-school/ds-platform/commit/9f76b15097b18af1b86cb8e04ae3c96064049ba8), [`de75e02`](https://github.com/doctor-school/ds-platform/commit/de75e025388e442097f044877be389626b969aba), [`4349d38`](https://github.com/doctor-school/ds-platform/commit/4349d38b8190ef7f5807fc2c90779570549a1886), [`40352e8`](https://github.com/doctor-school/ds-platform/commit/40352e8b68517e820c010f3e986af0039470cb06), [`e671d42`](https://github.com/doctor-school/ds-platform/commit/e671d42a3993cf4903b5e430a274a9b3c63c0661), [`014853a`](https://github.com/doctor-school/ds-platform/commit/014853a9bbcd231d855fbd9a9c53ac99ba0be27f), [`112cd7f`](https://github.com/doctor-school/ds-platform/commit/112cd7fb12b2b6f2e797eeacd7b3b605e24975b0), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359), [`e636202`](https://github.com/doctor-school/ds-platform/commit/e6362020b49e979916276d889cd42229f5b7add4), [`76adeca`](https://github.com/doctor-school/ds-platform/commit/76adeca3ac5a1ab227f78a284e78c74e66f64f2e), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14), [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b), [`bc3cb0b`](https://github.com/doctor-school/ds-platform/commit/bc3cb0b8135a5e03dc50e4831dea24b31ef73c52), [`c7fc123`](https://github.com/doctor-school/ds-platform/commit/c7fc1234591c20ea4a3bb9b9445957bfc1f3a1bd), [`dbb6f0e`](https://github.com/doctor-school/ds-platform/commit/dbb6f0e82897f0c4bf1a7ab82a6da797bb10ec9f), [`62ef2e0`](https://github.com/doctor-school/ds-platform/commit/62ef2e0efaed1ca7b853a3fc99728a39cf570404), [`16577f6`](https://github.com/doctor-school/ds-platform/commit/16577f69d81c262b1375871ac13861d0bf350b57), [`e4a9c7e`](https://github.com/doctor-school/ds-platform/commit/e4a9c7e2d048fa1d727285fb35edf0216545aafa), [`0731e61`](https://github.com/doctor-school/ds-platform/commit/0731e61b027ae12c89aa9f0201a440b9fd41cb6f), [`442a170`](https://github.com/doctor-school/ds-platform/commit/442a1709749a067cca83b52f4d00a2f37a812c5d), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`667fac3`](https://github.com/doctor-school/ds-platform/commit/667fac32b2f6746beb230cd65278f5d942444268), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`3e096ee`](https://github.com/doctor-school/ds-platform/commit/3e096ee48dff155248caa9cf2122f4db7d70bc8a), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`2afbe91`](https://github.com/doctor-school/ds-platform/commit/2afbe9163a349ed897b2ff7071de6801f8528ad3), [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`a4ef875`](https://github.com/doctor-school/ds-platform/commit/a4ef875edfa5c30a77b4a4a65b47dbb1242212d4), [`09a5a9b`](https://github.com/doctor-school/ds-platform/commit/09a5a9b4e82677e928345451a76115da096e61ae), [`1007607`](https://github.com/doctor-school/ds-platform/commit/100760758ea20b96c818a680730ad278372839bb), [`af1d32a`](https://github.com/doctor-school/ds-platform/commit/af1d32a7653fb42c07a7952e092f83ccc293a401), [`48cfb4f`](https://github.com/doctor-school/ds-platform/commit/48cfb4f9a16ceafb757770b56a164883fa9b14b7), [`c092e97`](https://github.com/doctor-school/ds-platform/commit/c092e976573859a4f038cecba5e536d9c280805f), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`18a00a2`](https://github.com/doctor-school/ds-platform/commit/18a00a2a7c2df9b6e08cc4b77763395586953305), [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`b8c6527`](https://github.com/doctor-school/ds-platform/commit/b8c6527a85019e0ce83e2bceccf81d035dad23c8), [`94e86cd`](https://github.com/doctor-school/ds-platform/commit/94e86cd43a44d16a9941d5eb8ce084d2462873ca), [`cc7b085`](https://github.com/doctor-school/ds-platform/commit/cc7b085c00146833a6f7a638bdbe525fd961f56d), [`7c196df`](https://github.com/doctor-school/ds-platform/commit/7c196df34bf9d8b4299f1d6c8778f7e02eaae065), [`8b00db3`](https://github.com/doctor-school/ds-platform/commit/8b00db3c60da19c898605d39adaf403d51788b6b), [`ffcbc8b`](https://github.com/doctor-school/ds-platform/commit/ffcbc8b953769a71c4cce16d6540730125f1cc31), [`fff3810`](https://github.com/doctor-school/ds-platform/commit/fff3810709b487013c63846fc454674fe4803d3d), [`b196077`](https://github.com/doctor-school/ds-platform/commit/b1960779456bd91bc0906788c356f822140fa855), [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`ca26d35`](https://github.com/doctor-school/ds-platform/commit/ca26d355939be3305861d2124389e36aca298ba8), [`c9d821d`](https://github.com/doctor-school/ds-platform/commit/c9d821d314725927d7f20aacc04081f07f8629e7), [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336), [`5922a37`](https://github.com/doctor-school/ds-platform/commit/5922a373daa5fd617f2b3076cf7ea9be97f4c32b), [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336), [`ce4873c`](https://github.com/doctor-school/ds-platform/commit/ce4873c54d81d9677719abc2fc2a9fb74188be52), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`cb37f3f`](https://github.com/doctor-school/ds-platform/commit/cb37f3f9a9a381b99026d5424b06b9159f7cacf5), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`d343086`](https://github.com/doctor-school/ds-platform/commit/d34308684b0abd775bd38a6d79f8535a19d3ca53), [`8350915`](https://github.com/doctor-school/ds-platform/commit/835091584a7a9f2e44a3e5dbbc70bd27e7b17495), [`3cbb163`](https://github.com/doctor-school/ds-platform/commit/3cbb16363e5cda884853b49278a30d373507c408), [`4f6fb18`](https://github.com/doctor-school/ds-platform/commit/4f6fb1869cbf13a68d7433c7aaf798fac21af4ab), [`6524fa1`](https://github.com/doctor-school/ds-platform/commit/6524fa149d6feb1586f316004bf435d00469491e), [`6afe6e3`](https://github.com/doctor-school/ds-platform/commit/6afe6e336b15e8a0eaa9c502e72a17c9a1f09a99), [`44902f9`](https://github.com/doctor-school/ds-platform/commit/44902f9e0b23af2eb8e3227ed78392f3afaa891d), [`cea32b7`](https://github.com/doctor-school/ds-platform/commit/cea32b79bc496b99220c03bca8d072dfbde76a1b), [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`8c72f43`](https://github.com/doctor-school/ds-platform/commit/8c72f43cd72f8fad78a7952e6e71309ab055b2b0), [`d2f3d91`](https://github.com/doctor-school/ds-platform/commit/d2f3d91dcae0e6be16cb50c9c598dfd000f4a678), [`3f5fb3e`](https://github.com/doctor-school/ds-platform/commit/3f5fb3efc32cb9b49e61662a57e79157e52fc2eb), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330), [`a8eed16`](https://github.com/doctor-school/ds-platform/commit/a8eed16a5c10884386df93c1af1fd650296ef2d9), [`0b41632`](https://github.com/doctor-school/ds-platform/commit/0b41632eda3cdbbf574fe202624bbdf6b1e754e3), [`0d8d973`](https://github.com/doctor-school/ds-platform/commit/0d8d973b1e42c3ec60635d8856c1f65dc2085265), [`d2df276`](https://github.com/doctor-school/ds-platform/commit/d2df276fae7fa13cedbd6c3ba22a628908b7b1d0), [`f7405fb`](https://github.com/doctor-school/ds-platform/commit/f7405fb4e9b9a68f3fa353d469056d188229b415), [`afb9041`](https://github.com/doctor-school/ds-platform/commit/afb90416e89733c738cca23832c98a741077d1ec), [`6472a7a`](https://github.com/doctor-school/ds-platform/commit/6472a7af3faafdcc698722ef0cd349b54db13254), [`6292dc0`](https://github.com/doctor-school/ds-platform/commit/6292dc0877aaf134d7161660330cb1602534b14d), [`0d4da1f`](https://github.com/doctor-school/ds-platform/commit/0d4da1f1f7cbdf106e09e1907dc2d07d5478591f), [`8c46e5a`](https://github.com/doctor-school/ds-platform/commit/8c46e5a7a9c912d43e9dbe69c46810cbbc2f5a1b), [`f76edf9`](https://github.com/doctor-school/ds-platform/commit/f76edf94b1f71a40595be2c295eb631cc3dc56e5), [`da58550`](https://github.com/doctor-school/ds-platform/commit/da585506e07514d57ce6fd8083a1c28c8b543cb5), [`65af6b1`](https://github.com/doctor-school/ds-platform/commit/65af6b1b8c7490cb0982233a3c41fa4bf0009da1), [`5c52004`](https://github.com/doctor-school/ds-platform/commit/5c52004c3403f167dd0d89a4544defd3a6a172c3), [`477fb14`](https://github.com/doctor-school/ds-platform/commit/477fb1436b9796becaf35b3f390576afc2e15bc0), [`d752f97`](https://github.com/doctor-school/ds-platform/commit/d752f970b3931bb6a5d2699800a1466254471145), [`59ba497`](https://github.com/doctor-school/ds-platform/commit/59ba49768494c1dd54cd8f3a86ca38e745dfb1e5), [`4fcb5c7`](https://github.com/doctor-school/ds-platform/commit/4fcb5c756b1b7fcb6cade20c32f1d4c96193ea2a), [`53e43e0`](https://github.com/doctor-school/ds-platform/commit/53e43e0d5ebdab6e93517e9b8cd149e487284a33), [`6d58229`](https://github.com/doctor-school/ds-platform/commit/6d58229bb05897b4e121b7e2f56a22dcf2f73de4), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`a96324a`](https://github.com/doctor-school/ds-platform/commit/a96324ad91d0598643e8dccedf71e41c7c6feed2), [`94e9c36`](https://github.com/doctor-school/ds-platform/commit/94e9c36ccdaa90005a9a9958279b6b521e5bbf8a), [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b), [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b), [`6040122`](https://github.com/doctor-school/ds-platform/commit/6040122fdbe6d98643612e1a3ad851b0861257a0), [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6), [`e712be2`](https://github.com/doctor-school/ds-platform/commit/e712be27b7564e1a925532377002638c1164489b), [`0212f80`](https://github.com/doctor-school/ds-platform/commit/0212f80678da2fb087688192404cf0c5447f1521), [`d8ab3cf`](https://github.com/doctor-school/ds-platform/commit/d8ab3cfd6532eec4e41db63a5953a4d114c50d82), [`c8c05f2`](https://github.com/doctor-school/ds-platform/commit/c8c05f2845da1edaf3376eeda5a8c0fa103ad8b7), [`33bb5c4`](https://github.com/doctor-school/ds-platform/commit/33bb5c4db4266b22af15ab557e62c5a78f10e85d), [`ee5f0d5`](https://github.com/doctor-school/ds-platform/commit/ee5f0d5cc4b86a1e6dc45722ff88cc03cf690dd5), [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e), [`7ac7bd1`](https://github.com/doctor-school/ds-platform/commit/7ac7bd1567b47af7d321d87b94a68eb171e2598b), [`0d505a0`](https://github.com/doctor-school/ds-platform/commit/0d505a0452c2579719f4d106978ec4504e6f553f), [`7ce803d`](https://github.com/doctor-school/ds-platform/commit/7ce803d52e9f4dd7df9f71d19d0e912030205174), [`95f8ef7`](https://github.com/doctor-school/ds-platform/commit/95f8ef7a0c9d1a2be9e0d2f530b6c2ad3452e27e), [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f), [`b8e3b43`](https://github.com/doctor-school/ds-platform/commit/b8e3b4300efab5408ebccc70f9b6affdfe6e2eca), [`7068f13`](https://github.com/doctor-school/ds-platform/commit/7068f138748ccdda57597777f439c73794803999), [`f2a95be`](https://github.com/doctor-school/ds-platform/commit/f2a95befe89346d10265b9cea0ceb4c4cfe2396d), [`b35d573`](https://github.com/doctor-school/ds-platform/commit/b35d573a0e9e15c315cf9f8e0c641c5917f9a29f), [`459a4d7`](https://github.com/doctor-school/ds-platform/commit/459a4d750fa1ead35e69f247dbd0c2d342cd76c4), [`c0c5ca6`](https://github.com/doctor-school/ds-platform/commit/c0c5ca67601210283e4ca28d6619e881196ddcd5), [`1d044ef`](https://github.com/doctor-school/ds-platform/commit/1d044eff367955f42e720b8daede06456f7edafe), [`b4ef887`](https://github.com/doctor-school/ds-platform/commit/b4ef8870accda653433603550d8d4c1a3ccc91d8), [`83a6ac3`](https://github.com/doctor-school/ds-platform/commit/83a6ac363ff91b430a20dcff73b7032f74c22e80), [`93def2c`](https://github.com/doctor-school/ds-platform/commit/93def2ccacfc1543efac5bfa68d4f173110f2754), [`46d306f`](https://github.com/doctor-school/ds-platform/commit/46d306fe67fe63de6527ce6aed9eae7f6545c491), [`826cc75`](https://github.com/doctor-school/ds-platform/commit/826cc75e7b75a785dcd8f88652baf77ccd209bcb), [`84f9123`](https://github.com/doctor-school/ds-platform/commit/84f9123b525232a3e028e0acaf2979adeb078c79), [`4e438b3`](https://github.com/doctor-school/ds-platform/commit/4e438b35bd1ab456f7e0a33dc16a139521ee2ce0), [`55054a8`](https://github.com/doctor-school/ds-platform/commit/55054a8ee23840025ee7bc75cd0bf5da0139df63), [`027b52d`](https://github.com/doctor-school/ds-platform/commit/027b52d85873c669fdaec1c04ccc3b374ad4ddd6), [`9843583`](https://github.com/doctor-school/ds-platform/commit/98435837f4af21a6a4bd8432e85fef8e2284fc00), [`b786f15`](https://github.com/doctor-school/ds-platform/commit/b786f1510cb9b47fb8c03593d0ce49b60da953b4), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`a130564`](https://github.com/doctor-school/ds-platform/commit/a1305649303530f120c97ab77f0589bce0b8ecad), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`0387fbe`](https://github.com/doctor-school/ds-platform/commit/0387fbeb2e073e0eed2399531e046462ce0f6629), [`e029ee1`](https://github.com/doctor-school/ds-platform/commit/e029ee1295f9d27be72f4c4982d037b80e9f7e16), [`218bd42`](https://github.com/doctor-school/ds-platform/commit/218bd4271f37f675da6ff165dd96b81bbf6d9a40), [`a626964`](https://github.com/doctor-school/ds-platform/commit/a6269644e75601b6ec519d93fff60a3eb787216c), [`582571d`](https://github.com/doctor-school/ds-platform/commit/582571de2440d10bb4ec4a2d7bb65326e46daea9), [`cc92f0e`](https://github.com/doctor-school/ds-platform/commit/cc92f0ea2b9f0f10672a00a232413a33a2f027cf), [`0b5f860`](https://github.com/doctor-school/ds-platform/commit/0b5f8600b5a42537d70c54e938902b7092a81f29), [`423ea8e`](https://github.com/doctor-school/ds-platform/commit/423ea8ed3459fa6c8f1e2f47ba5b7f6850a2f4e2), [`18010a5`](https://github.com/doctor-school/ds-platform/commit/18010a5c55d7463f7bc71918f6bc4438d1cc7967), [`1414aa6`](https://github.com/doctor-school/ds-platform/commit/1414aa60bc31765a8ef3900653b65e8a3b2e4efb), [`a131d18`](https://github.com/doctor-school/ds-platform/commit/a131d18bd386f04e261cf7ae65f748578ce1ffe1), [`1ecd8d7`](https://github.com/doctor-school/ds-platform/commit/1ecd8d742da488cb36a8ee9ae6375ec2b961bc81), [`807ef52`](https://github.com/doctor-school/ds-platform/commit/807ef5262ccca61160eb97770819f3491f5a098e), [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695), [`b5a8ead`](https://github.com/doctor-school/ds-platform/commit/b5a8eadc11e92de4c6ee048527173f8d8fb51d73), [`5989849`](https://github.com/doctor-school/ds-platform/commit/59898495b4092111a9f2b19f66b506fde7e154ce), [`fa9238d`](https://github.com/doctor-school/ds-platform/commit/fa9238df95f2a1917f49a3f88645c44a765374e2), [`6ee14be`](https://github.com/doctor-school/ds-platform/commit/6ee14be5fbb3dc90fed3535326d04b87b51b8487), [`91ddb8a`](https://github.com/doctor-school/ds-platform/commit/91ddb8a3af9123e7e2c4ed30465f62920f2a6013), [`35c640c`](https://github.com/doctor-school/ds-platform/commit/35c640c64547c9963608fa361514a5e15c1c1f35), [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942), [`80329fe`](https://github.com/doctor-school/ds-platform/commit/80329fe41681498c9833477200ed5719f0cca06b), [`ba703cf`](https://github.com/doctor-school/ds-platform/commit/ba703cfbd495ad3b732f43a68ca87fc796ad64f4), [`2d53b9c`](https://github.com/doctor-school/ds-platform/commit/2d53b9ce24edcfdd5232b687f9a378bab8678fde), [`9525710`](https://github.com/doctor-school/ds-platform/commit/95257108d5d6824dd51880f44e310f2144620db8), [`8ae9c15`](https://github.com/doctor-school/ds-platform/commit/8ae9c15f908d94e49a857121c70a4e9390f1ca14), [`247b352`](https://github.com/doctor-school/ds-platform/commit/247b3524c9addd7e7ebf83a19ac8615a79b3e306), [`c754a6d`](https://github.com/doctor-school/ds-platform/commit/c754a6d5a11e8d72ef26d7cc756cc26cafda3977), [`ed94b36`](https://github.com/doctor-school/ds-platform/commit/ed94b36260d4ef98d16a9d8f0f1e1bdbd33c8449), [`dbc5624`](https://github.com/doctor-school/ds-platform/commit/dbc5624ef3cacf00d7fb60119f5045248fe22299), [`87e7143`](https://github.com/doctor-school/ds-platform/commit/87e7143dd89b7d6d9942f7008f92c64899dd8431), [`1853c46`](https://github.com/doctor-school/ds-platform/commit/1853c46b619aa78d69e4da96c6d5e1a7a02d517d), [`b7e535c`](https://github.com/doctor-school/ds-platform/commit/b7e535c34ce4bbd750c5167f750c3e88dd7b381d), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`096f73f`](https://github.com/doctor-school/ds-platform/commit/096f73ff412db2ac636cd04cb624209e7613da93), [`b1e5396`](https://github.com/doctor-school/ds-platform/commit/b1e5396f7a3516895a1e1dcd10a7fd62090d9f61), [`a4c37d2`](https://github.com/doctor-school/ds-platform/commit/a4c37d24812727cbfad64cd969446b0ee234848a), [`e26551d`](https://github.com/doctor-school/ds-platform/commit/e26551d777b683079f7dbed7f68e9ab8475a4508), [`7bb7040`](https://github.com/doctor-school/ds-platform/commit/7bb7040046f9ee2f2f4f0b3c007918bc9d2cba84), [`3ae7607`](https://github.com/doctor-school/ds-platform/commit/3ae7607a52c1143dcd1fae78b854ce627cf94b6b), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`1d53550`](https://github.com/doctor-school/ds-platform/commit/1d535508dc5f0bcb0b82964b12ecc1f74d58b52a), [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0), [`b2aff14`](https://github.com/doctor-school/ds-platform/commit/b2aff149c351d8fb23b197d4816f1cb33289385d), [`026327e`](https://github.com/doctor-school/ds-platform/commit/026327eb09f34c722b68a6a50e0e2b4a3018003c), [`e33baab`](https://github.com/doctor-school/ds-platform/commit/e33baab31e3f594a62470977270848e733a20fcc), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`b0d5750`](https://github.com/doctor-school/ds-platform/commit/b0d57504a82e638ebc4475fee62943e90bd85d40), [`0f0ad57`](https://github.com/doctor-school/ds-platform/commit/0f0ad57d1e3223ab7124ff38b1363be43eb579d2), [`2680028`](https://github.com/doctor-school/ds-platform/commit/26800282aa5c1ec2e30bc099b836f8aab06b9c18), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`103c74d`](https://github.com/doctor-school/ds-platform/commit/103c74deb7f6e51c0467c520ebfd1813272000bb), [`bc6cc00`](https://github.com/doctor-school/ds-platform/commit/bc6cc0013ce4aeee6fe3b4e990030a7718a0703f), [`5912916`](https://github.com/doctor-school/ds-platform/commit/5912916deaab5efea847a94fada3f0ea232634b1), [`972ccca`](https://github.com/doctor-school/ds-platform/commit/972ccca5d12e9bbe83f2be7c0c4ca90aa9401e9e), [`02891dd`](https://github.com/doctor-school/ds-platform/commit/02891ddabcc0dabe65c912e0a8c038cb90e66d9a), [`82697f8`](https://github.com/doctor-school/ds-platform/commit/82697f8e81fdc31989757c83b93a96547eed06a9), [`5dc1a61`](https://github.com/doctor-school/ds-platform/commit/5dc1a617adcb66eb5716d498b4223a133e6947db), [`4053361`](https://github.com/doctor-school/ds-platform/commit/40533617334ba73a7d9e53b3bf6c6af38c56d744)]:
  - @ds/schemas@7.0.0
  - @ds/events-storefront@1.0.0
  - @ds/design-system@6.0.0
  - @ds/room@1.0.0
