---
"@ds/api": patch
---

IdP provisioning locks the notification languages or fails the run (003 EARS-53): `provision.sh` retries the lock while Zitadel does not see the new default language yet, reads it back, and no longer goes on after a refused language change.
