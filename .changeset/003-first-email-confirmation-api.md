---
"@ds/api": minor
"@ds/schemas": minor
---

003 EARS-5/12/19/35/39/41/58 (#5034): a correct password on an account whose e-mail is not confirmed answers `otp_sent` and mails a code; the accepted code signs in and keeps the password and the confirmed phone. A first confirmation by a code without the password, or by a completed reset, ends the earlier sessions and keeps only what the confirming person set. The address is recorded as confirmed only when every step succeeded; otherwise the answer is `503` and the next sign-in step finishes it. A phone resolves an account only while its e-mail is confirmed, and the account sync leaves the confirmation of an existing row to the sign-in step. `removePhone` reads Zitadel's «phone not found» by its error id.
