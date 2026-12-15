---
"@ds/db": minor
"@ds/api": minor
---

ADR-0016 design §2.3, §2.4 (#4608): the table `memberships` — a person's staff role in an organisation or membership of a professional association, with the period, the revocation and the source (expand migration 0098, an `agent_ro` view, the organisation and the source string masked in the audit ledger); the database allows one active staff membership per person. The migration adds the organisation role «Профессиональная ассоциация», which the organisation form of the admin then offers. `pnpm associations:load` adds the starting list of 43 associations as draft organisations; an organisation that exists gets only the kind, with its version raised. `old-platform:cleanse` matches the old association strings to them by title or alias, and drops the clinics entered as associations.
