---
"@ds/room": minor
"@ds/design-system": minor
"@ds/doctor": minor
"@ds/portal": minor
---

052 EARS-7, EARS-9 and EARS-10 (#5027), room part: a viewer who voted sees the results change without a reload. A room that lost its connection or its live channel catches up with the poll by itself, and without a live channel polls work by reads. A vote that got no answer is repeated once by the room when the poll closes or the broadcast ends; beside the end card a line says «Голос принят», «Эфир завершён, голос не принят» or, still without an answer, offers «Повторить». `WebinarRoomLayout` takes `playerNotice`, a line under the player. Polls stay switched off in production.
