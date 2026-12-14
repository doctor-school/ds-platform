---
"@ds/api": minor
---

The old-platform people import writes (#4490). Without `--dry-run`, `old-platform:people [--raw-prefix <p>] [--limit <n>] [--concurrency <1..16>]` creates the accounts and fills only the empty fields of the existing ones: name parts, birth date, gender, settlement, social links, additional e-mails and phones, specialties, the old-platform person row and the crosswalk. It never writes `users.phone`, a verification flag, a role of a live account or a consent row. An interrupted run is finished by the next one; the same input a second time writes nothing; pairs of accounts that may be one person go to `merge_candidates`. `--dry-run` reports the same change counts. `AuthService.completePasswordlessAccount` is the last step of `createPasswordlessAccount` (the role grant and the `Registered` row), now callable on its own. The unreleased 043 command `old-platform:import` is removed.
