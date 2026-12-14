---
"@ds/api": patch
---

#4658: the auth reconcile sweep no longer deactivates a person who registers while it runs. It compared the list of Zitadel users taken at its start with the accounts present at its end, so anyone registered in between looked deleted: their learning progress, points and application notices were refused until the next sweep. Only an account that existed before the list was read can now be found absent from it.
