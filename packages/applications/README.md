# @ds/applications

The shared application-queue unit (feature 033, ADR-0013 A1; registry row
«Application queue» in `specs/product/two-site-ia/capability-ownership.md`).
The Academy pages «Подать заявку» (`academy.doctor.school/apply`, 033) and
«Инвесторам» (`academy.doctor.school/investors`, 034) are built from it; the
doctor storefront imports nothing from it (033 EARS-2, 034 EARS-2).

The two public pages share one rendition of the form blocks (`ui/form-blocks`:
the field marks, the inline field error, the consent row, the server-failure
banner), the sent state (`ui/sent-state`, `card` for 033, `panel` for 034), the
poster header (`ui/poster-header`) and the submission lifecycle; each page adds
only its field set, its copy and its transport call.

| Entry                         | What it holds                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`                           | `applicationsCopy` (RU copy from the Stage A canvas `design-source/academy-apply.dc.html`); `validateAuthorForm` / `fieldErrorsFromRefusal` (EARS-4, EARS-5); `startSubmission` / `submissionReducer` / `classifyFailure` — one idempotency key per form instance (EARS-8, EARS-9); `showRepeatBanner` (EARS-10) |
| `./investors-copy` (via `ui`) | `investorsCopy` — the RU copy of «Инвесторам» from the Stage A canvas `design-source/academy-invest.dc.html` («срез 1»); the model `model/investor-form` holds `validateInvestorForm` / `fieldErrorsFromInvestorRefusal` (034 EARS-3, EARS-5)                                                                    |
| `./client`                    | the same-origin `/v1/me/applications*` and `/v1/public/applications/investor` (`submitInvestorRequest`, 034 EARS-6/7) transport: `submitAuthorApplication` (idempotency key + bot-protection proof, EARS-7), `fetchOwnAuthorApplications` / `readOwnAuthorApplications` (EARS-10), `ApplicationsError`           |

## Submission lifecycle

`editing → sending → sent | unavailable | editing`. A `submit` outside
`editing` / `unavailable` changes nothing, so a double tap sends one request.
Every failure keeps the key: a network or `5xx` failure retries with it (the
api answers the stored result on replay), and a refused body stored nothing.
A `422 IDEMPOTENCY_KEY_REUSED` re-reads the applicant's applications: an open
one settles as `sent`, a failed read is `unavailable` with the same key, and a
read that succeeds with none (`rekey`) mints a new key. Otherwise only
«Отправить ещё одну заявку» (`another` from `sent`) mints a new key.

The 034 investor request has no account to re-read: its `422
IDEMPOTENCY_KEY_REUSED` means a request under the form instance's key is
already stored, so the form settles as `sent` (one submission is one request).

## Routes

`./route` — `ApplyRoute` (033); `./route/investors` — `InvestorsRoute` (034),
which reads no session and resolves only the runtime SmartCaptcha site key for
the public intake.

## Tests

`pnpm --filter @ds/applications test` — Vitest, node environment, co-located
`*.test.ts`, `it('EARS-N: …')`. The endpoints themselves are covered by the
api e2e `apps/api/test/applications/application-queue-core.e2e-spec.ts`.
