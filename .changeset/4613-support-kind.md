---
"@ds/api": minor
"@ds/schemas": minor
"@ds/db": minor
"@ds/api-client": minor
"@ds/admin": minor
---

033 EARS-31, EARS-32 (#4613): the application queue gains the kind `support` («Обращение в поддержку») for the support requests of the old platform. It has no intake, no notices and no consent, and the daily purge neither expires nor erases it; the erasure on request and the account erasure still apply. Migration 0108 widens the kind check, makes `consent_purpose` and `consent_version_tag` nullable and adds `applications_consent_check`, which keeps them mandatory for every other kind. In the admin detail contract `consent` is `null` for this kind, and the page shows no «Согласие» section then. No row is written yet: the import is a separate change.
