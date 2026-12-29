---
"@ds/schemas": minor
"@ds/api": minor
"@ds/api-client": minor
"@ds/admin": minor
---

052 EARS-14 (#5028): polls in the broadcast room are available in production. The setting `ROOM_POLLS_ENABLED` is gone and an environment that still has it is not affected. The staff list of the polls no longer has `enabled`, and the refusal `polls-disabled` no longer exists: the event card offers the «Опросы» tab for every platform event.
