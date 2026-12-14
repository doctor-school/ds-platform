---
"@ds/api": minor
---

ADR-0016 design §2.1 / §2.20 (#4490): the old-platform people import, reading and planning. New operator command `old-platform:people [--raw-prefix <p>] --dry-run` reads the raw person rows of the old platform, cleanses them, groups them into persons together with the live accounts and prints a counts-only report: accounts to create, existing accounts, persons skipped with a reason, contacts, settlements, specialties and consent sources. New value rule `name-order` turns a swapped surname and given name round on the name frequencies of the input. The command writes nothing and refuses to run without `--dry-run`.
