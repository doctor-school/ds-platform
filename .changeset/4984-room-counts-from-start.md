---
"@ds/room": minor
"@ds/room-page": minor
---

006 EARS-10 (#4984): the broadcast room counts minutes from the event's scheduled start, not from the early opening of the room. Before the start the header pill is the neutral badge with the start time in the zone of 004 EARS-12 («Начало в 19:00 МСК», «В 19:00 МСК» on a narrow header); at the start the open page switches to «В эфире · N мин» without a reload. `RoomShell` takes `startsAt`, `startTime` and `renderedAt`; `BroadcastPill` replaces `LiveDuration`.
