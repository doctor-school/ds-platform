---
"@ds/api": minor
"@ds/schemas": minor
---

003 EARS-5/12/19/35/39/41/58/64 (#5034): a correct password on an account whose e-mail is not confirmed answers `otp_sent` and mails a code; the accepted code signs in and keeps the password and the confirmed phone. A first confirmation by a code without the password, or by a completed reset, ends the earlier sessions and keeps only what the confirming person set. The address is recorded as confirmed only when every step succeeded; otherwise the answer is `503`, and only the next accepted code or completed reset finishes it: until then a password goes on by a code and a live sign-in-host record gets the form. An account without a mirror row gets one, unconfirmed, before its first confirmation starts. A phone resolves an account only while its e-mail is confirmed, and the account sync leaves the confirmation of an existing row to that code or reset. `removePhone` reads Zitadel's «phone not found» by its error id.
