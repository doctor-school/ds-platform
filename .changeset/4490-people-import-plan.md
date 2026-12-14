---
"@ds/api": minor
---

ADR-0016 design §2.1 / §2.20 (#4490): the old-platform people import, reading and planning. New operator command `old-platform:people [--raw-prefix <p>]` reads the raw person rows of the old platform, cleanses them, groups them into persons together with the live accounts and prints a counts-only report: accounts to create, existing accounts, persons skipped with a reason, contacts, settlements, specialties and consent sources. New value rule `name-order` turns a swapped surname and given name round on the name frequencies of the input. The people matcher counts the people on a phone, not their source records: rows tied by the same old id or e-mail are one holder, so a person present in three old bases no longer makes their own phone shared; a pair with a live account keeps the count by record.
