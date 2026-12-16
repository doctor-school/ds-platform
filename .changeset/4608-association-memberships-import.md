---
"@ds/api": minor
---

ADR-0016 design §2.4, §2.20 (#4608): `old-platform:people` writes a doctor's old association marks to `memberships` — one row per mark with the association-member role, the string as written and the link to the association where the crosswalk applies one. The list is written once, to an account that has no association membership yet. The link then follows the crosswalk and is cleared when the organisation is retired; a membership the doctor or an organisation entered, a revoked one and a staff one are never touched. A mark whose organisation another active membership of the doctor holds, an earlier mark of the same list included, is kept with its string alone and is counted.
