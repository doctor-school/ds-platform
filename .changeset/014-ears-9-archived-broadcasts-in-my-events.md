---
"@ds/api": patch
"@ds/schemas": minor
---

014 EARS-9 (#5265): the tab «Записи» of «Мои события» and its count hold the `in_archive` legacy events of the doctor beside the `ended` ones, newest first, on both storefronts; `MyEventState` gains `in_archive`. A retired registration and a registration of a retired event are in neither tab and in neither count.
