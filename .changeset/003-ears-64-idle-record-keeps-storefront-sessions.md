---
"@ds/api": patch
---

003 EARS-64 (#4566): the sign-in host's 7-day idle now only stops a `__Host-ds_login` record answering — an idle record no longer finalises an authorize silently or lets a code redeem, so the browser meets the form — and no longer terminates its Zitadel session. The storefront sessions linked to it, and the Zitadel back-channel logout that would revoke them, therefore no longer end 7 days after sign-in; they run to their 30-day end (ADR-0001 §6). The idle row and its cookie stay until that end, so a credential step in the same browser still replaces it (one shared session per browser), and sign-out (EARS-10) and subject revocation (EARS-65) still terminate its Zitadel session. The hourly purge removes only rows past their 30-day end. A foreign fingerprint, the 30-day end, a replacing credential step and subject revocation still terminate as before.
