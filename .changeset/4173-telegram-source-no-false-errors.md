---
"@ds/api": patch
---

048 EARS-21, EARS-24, EARS-29, EARS-31, EARS-36 (#4173, #4168, #4081, #4082): a read of the Telegram Bot API gets 8 attempts of 1.5 s instead of 4 of 3 s and a file download up to 3, so lost connections no longer mark a working source «Telegram недоступен». The update poller's lock connection has a client-side query timeout, a bounded close and TCP keep-alive; a lost one is logged (`telegram_poller_lock_lost`) and the lock taken again. Editing the address of a Telegram source without entries clears its bound channel, so a corrected typo binds the right one; a source with entries keeps its channel. A redirecting Bot API answer is refused (`redirect_refused`).
