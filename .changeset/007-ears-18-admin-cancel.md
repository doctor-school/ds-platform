---
"@ds/admin": minor
"@ds/api": patch
---

007 EARS-18 (#4428): the admin lifecycle bar of a draft or published `platform` event offers «Отменить мероприятие» beside the forward action. It opens the EARS-16 inline confirm with «Статус сменится: … → Отменено.», the no-return line, a required «Причина отмены» select (Перенос / Решение партнёра / Спикер / Иное) and an optional «Текст для зрителей» with its «N из 1000 символов» counter; the confirm stays disabled until a category is picked, and it sends one `CancelEvent` with the category and the trimmed text. A cancelled event's page shows the lifecycle graph ending on «Отменено» after the state it left, no edit and no stream form, and a read-only «Отмена мероприятия» card (category, text or «Не указан», replacement or «Не назначена»). The cancel action is offered only to the platform administrator, who alone may run it.

`@ds/api`: an edit of a terminal event is refused with a 409 message that names the event's actual state (`cancelled`), not «hidden».
