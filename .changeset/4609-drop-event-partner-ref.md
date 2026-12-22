---
"@ds/db": patch
"@ds/api": major
---

020 EARS-17 (#4609): the column `events.partner_ref` leaves the database, and with it the partner names as they were typed (the audit ledger keeps the ones it recorded); the partners themselves are the event's organisation links, which migration 0103 made from those names. The `agent_ro` manifest no longer lists the column.

**Breaking:** an API release that still declares the column cannot run on this schema: its every read of `events` names it.
