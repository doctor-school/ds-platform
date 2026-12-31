---
"@ds/design-system": patch
"@ds/event-page": patch
"@ds/portal": patch
"@ds/doctor": patch
---

020 EARS-2, 014 EARS-26 (#5214): the event page of both storefronts shows an old broadcast correctly. Without a description there is no «О чём событие» section. Every date of the page — the hero, the sign-up card, the cancelled notice and its replacement — states its year when it is not the current one, in the zone the date is shown in; the server reads the clock once and the browser prints the same text. An archived event has the rows of an ended one: «Эфир завершён», «Эфир прошёл», no sign-up count and no «Участие».
