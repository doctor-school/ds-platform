---
"@ds/db": minor
"@ds/api": minor
---

#4604 ADR-0016 design §2.20: the merge-candidate register `merge_candidates` (expand migration 0091, an `agent_ro` view). The people level records every disputed pair there — it stays two accounts — and a reviewer or support confirms (merge through `merge_log`) or rejects it; a rejected pair is never queued or merged again. The people rules are tightened: placeholder phones are service junk, a placeholder full name takes part in no rule, swapped surname and given name count as an equal name, a bare full name is no pair, and two different birth dates mean two people.
