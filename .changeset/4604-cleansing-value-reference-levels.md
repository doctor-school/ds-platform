---
"@ds/api": minor
---

ADR-0016 design §2.20 (#4604): the old-platform migration's cleansing step — value rules (whitespace, quotes and dashes, Latin/Cyrillic look-alikes, service junk, case, ё, e-mail, phone to E.164, full-name parsing, source dates), each returning its trace, and the reference level: every register feed's distinct values get a normalised key and a `value_crosswalk` row — settlements matched to GAR, specialties to the Minzdrav book (auto-applied only on one exact / normalised-key match; similar spellings and namesakes queued), positions given their normalised value, medical organisations and associations grouped and queued until their books land. New operator command `old-platform:cleanse [--raw-prefix <p>] [--dry-run]` prints a counts-only reconciliation report; a re-run over the same raw writes nothing, and a reviewer's confirmed or rejected row is never overwritten.
