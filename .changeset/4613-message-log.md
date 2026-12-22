---
"@ds/db": minor
"@ds/api": minor
---

ADR-0016 design §2.22 (#4613): the outgoing-message log. Migration 0104 adds `message_log`, partitioned by month on `sent_at`. The API writes one row per finished e-mail to an account (provider, provider message id, or the failure class) and one `queued` row per SMS code asked of the identity provider; no address, subject, body or code is stored, and the log never fails, delays or repeats a message. A people merge no longer counts `message_log` rows as a blocking reference. `agent_ro.message_log` exposes the row without its template and provider message id.
