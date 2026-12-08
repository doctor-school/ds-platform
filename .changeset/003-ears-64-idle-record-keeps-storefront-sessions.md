---
"@ds/api": patch
---

003 EARS-64 (#4566): the sign-in host's 7-day idle now expires only its record. An idle `__Host-ds_login` record is deleted (and its cookie cleared on the request path) without terminating its Zitadel session, so the storefront sessions linked to it — and the Zitadel back-channel logout that would revoke them — no longer end 7 days after sign-in; they run to their 30-day end (ADR-0001 §6). A foreign fingerprint, the 30-day end, a replacing credential step and subject revocation still terminate as before.
