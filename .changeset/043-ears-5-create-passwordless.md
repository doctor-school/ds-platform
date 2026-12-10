---
"@ds/api": minor
"@ds/db": minor
---

043 EARS-5 (#4362): `old-platform:import` creates the account of a person whose key no DS Platform account holds through `AuthService.createPasswordlessAccount` — an identity-provider user with no credential and no phone, an unverified `doctor_guest` `users` row — and writes the person's new `old_platform_people` provenance row in the same transaction; no consent row is written. `report.created` counts them (the dry run counts the would-be created and writes nothing). `PasswordlessAccountInput` names become optional: without both, the IdP gets the no-name placeholder profile `register` uses; 044 is unchanged.
