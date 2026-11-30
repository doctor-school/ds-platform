---
"@ds/admin": minor
"@ds/design-system": minor
---

007 EARS-15 / EARS-16 (#1749, #1750): the admin event page shows the event's own lifecycle as a graph above the lifecycle actions — «Черновик → Опубликовано → В эфире → Завершено → Скрыто» for a platform event, «Скрыто ⇄ Архивировано» for an архивный эфир — with passed states marked done, the current one emphasised and the later ones muted, and one sentence under it on who sees the event right now and where. A lifecycle button no longer applies on the first click: it opens a confirmation («Открыть эфир?», «Статус сменится: Опубликовано → В эфире.», what follows, and «Вернуть предыдущий статус будет нельзя.» for a one-way move) with «Отмена» focused; a refusal still shows in the lifecycle alert.

`@ds/design-system` adds the generic `LifecycleStepper` block (`steps`, `currentKey`, optional `hint`, `linear` / `pair`).
