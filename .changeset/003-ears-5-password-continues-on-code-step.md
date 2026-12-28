---
"@ds/auth-flow": minor
"@ds/design-system": minor
"@ds/capabilities": patch
"@ds/e2e": patch
---

003 EARS-5, EARS-42 (#5034): a correct password on an account whose e-mail is not confirmed yet continues on the code step. When the sign-in host answers `otp_sent`, `LoginDoor` stays on `/login` and shows «Проверьте почту» for the account's address; the code confirms the address and signs in, and the password stays the same.

`LoginCard` of `@ds/design-system/blocks` opens its code step from either tab once `sentIdentifier` is set; from the password tab the channel is always e-mail, and leaving the step returns to the password form. The functional map answers why the site asks for a code after a correct password. New browser scenario `@login-password-unconfirmed`; `@verification-code-isolation` observes the unverified account on its code step.
