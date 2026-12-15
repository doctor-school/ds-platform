---
"@ds/schemas": patch
"@ds/api": patch
---

#4790 (ADR-0016 design §2.15, §2.16): the public settlement and medical organisation searches have a limit. One address gets 3000 requests per 15 minutes over both reads, and at most 4 searches hold a database connection at once (always fewer than the pool, when it has more than one): 40 more wait without a connection, and beyond that the answer is `429` with `Retry-After`. A NUL character in the settlement query is `400`, not a database error.
