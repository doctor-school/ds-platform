---
"@ds/api": patch
---

Old-platform people import (#4904): the account repair no longer brings back an account that was deleted at the IdP on purpose. It leaves the account closed and counts it in `accounts.removed`. If a repair fails after its own delete, the run prints the account's `users.id` and the command that mends it, and exits 1. The new `--restore-account <users.id>` restores that one account.
