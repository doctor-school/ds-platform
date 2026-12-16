---
"@ds/api": minor
"@ds/admin": minor
---

012 EARS-32, 007 EARS-24 (#4719): the event's «Эксперты» tab warns under the name of a linked expert who is not published that the site does not show this expert; the link to the expert's card stands in the warning only for roles that may open the card. Active links no longer carry the «Активна» badge, on the event and on the expert; a retired link keeps «Отозвана». The expert selector of the event's tab shows before linking that an expert is not published. Pressing «Опубликовать» on an event counts such experts and the inline confirm warns how many of them will not be visible on the site; it never blocks, and a failed count says so. `GET /v1/admin/event-experts` items carry `expertStatus`. The hint of «Подпись спикера» says that the page shows the regalia under the name, or the position when there are none.
