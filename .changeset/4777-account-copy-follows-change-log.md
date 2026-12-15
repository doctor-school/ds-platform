---
"@ds/api": major
"@ds/schemas": major
"@ds/api-client": major
---

#4777: the copy of Zitadel accounts in `users` follows Zitadel's event log. Every minute the API reads the changes since its bookmark (kept in Redis) and brings only the users named there in step, so a change made in Zitadel arrives within two minutes; the full comparison of the whole directory runs once a day after 03:00 Moscow, 1000 users per page. `ACCOUNT_SYNC_INTERVAL_MS` is the period of that tick (default 60000; `0` disables the background sync); it replaces `RECONCILE_SWEEP_INTERVAL_MS`, and a leftover value of the old name is ignored. A user whose write keeps failing is logged by id and does not hold up the others. A failed pass logs no email or phone.

Removed: `POST /v1/auth/zitadel/webhook`, which nothing ever called, its request and response schemas, and `IDP_WEBHOOK_SECRET` (a leftover value is ignored).
