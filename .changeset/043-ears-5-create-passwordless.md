---
"@ds/api": minor
"@ds/db": minor
---

043 EARS-5 (#4362): new table `old_platform_people`, one row per account of a person of the old platform, written in the transaction that creates the account through `PasswordlessAccounts.createPasswordlessAccount`; no consent row is written. `PasswordlessAccountInput` names become optional: without both, the IdP gets the no-name placeholder profile `register` uses; 044 is unchanged.
