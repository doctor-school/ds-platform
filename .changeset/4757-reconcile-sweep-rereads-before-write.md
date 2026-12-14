---
"@ds/api": patch
---

#4757, #3330: the auth reconcile sweep no longer undoes a phone or an e-mail confirmed while it runs. It wrote every account from the list of Zitadel users read at its start, so a confirmation made meanwhile was cleared until the next sweep. The list now only shows which accounts differ; each of those is read again at Zitadel right before its write, and a row changed in between is left to the next sweep. Accounts already in step are no longer written at all.
