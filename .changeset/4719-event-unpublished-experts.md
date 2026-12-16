---
"@ds/api": minor
"@ds/admin": minor
---

012 EARS-32, 007 EARS-24 (#4719): the event's «Эксперты» tab marks an active link whose expert is not published with «Не на сайте: эксперт не опубликован» and links to the expert's card; the expert selector of that tab shows the same state before linking. Pressing «Опубликовать» on an event counts such experts and the inline confirm warns how many of them will not be visible on the site; it never blocks, and a failed count says so. `GET /v1/admin/event-experts` items carry `expertStatus`. The hint of «Подпись спикера» says that the page shows the regalia under the name, or the position when there are none.
