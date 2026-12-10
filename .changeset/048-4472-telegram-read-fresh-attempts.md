---
"@ds/api": patch
---

048 #4472: the Telegram Bot API client's idempotent reads (`getMe`, `getChat`, `getChatMember`, `getFile`, `deleteWebhook`) give each attempt 3 s and make up to 4 fresh attempts on a timeout or network error, each logged as its own call. From the RF hosting about one in four new connections to `api.telegram.org` stalls at the handshake, and a fresh socket usually gets through. The source check therefore binds the channel instead of failing with «Telegram недоступен» on one stalled connection. When every attempt fails, it still reports «Telegram недоступен».
