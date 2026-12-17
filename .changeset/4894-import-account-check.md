---
"@ds/api": patch
---

Old-platform people import (#4894): after its last person a writing run looks every account it made up again at the IdP by id. If the IdP made a user and never lists it, the run deletes that user at the IdP and makes it again. It points the account at the new id, opens the account again and completes it. If the repair fails, the run exits 1. `--check-accounts` runs the same check and repair over the accounts of earlier runs.
