---
"@ds/api": minor
---

ADR-0016 design §2.10, §2.20 (#4611): `old-platform:speakers` carries the old platform's speakers into `experts` as drafts with their regalia and source dates, and sets the account link the old staff confirmed, with the audit source «migration». An expert already in DS for the same person is reused; possible doubles go to `merge_candidates`; link conflicts are listed by reason and DS ids. A link an editor set, changed or cleared is never touched, and a second run writes nothing.
