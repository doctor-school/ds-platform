---
"@ds/api": patch
---

#4447: the auth reconcile sweep no longer deactivates people in a directory of more than 100,000 users. The Zitadel user list stopped at 100,000 without an error, and everyone past that point looked deleted. The list now follows the reported number of users, survives accounts created or deleted while it is read, and fails the sweep before any write when it is not whole; the list of role grants has the same completeness check.
