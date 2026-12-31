# `room-channel` — the live channel of a broadcast room

The one Centrifugo gateway (`CentrifugoChatGateway`, `chat.gateway.ts`) and its
configuration `ROOM_CHAT_CONFIG`, read from `CENTRIFUGO_*` (`null` = no live
channel). It is a module of its own because both `room` (chat, presence count, 006), `event-polls` (`poll-state`, `poll-results`, 052) and `events` (`stream-changed`, 006 EARS-25) publish, and `room` imports
`event-polls`. It imports neither.

| Message          | Published by                          | Channel                                | History |
| ---------------- | ------------------------------------- | -------------------------------------- | ------- |
| a chat message   | `room`, `RoomService`                 | `room:event:<id>`                      | kept    |
| `presence-count` | `room`, `PresencePublisher`           | `room:event:<id>` or `room:staff:<id>` | none    |
| `poll-state`     | `event-polls`, `EventPollNews`        | `room:event:<id>`                      | none    |
| `poll-results`   | `event-polls`, `EventPollLiveResults` | `room:event:<id>`                      | none    |
| `stream-changed` | `events`, `EventsService`             | `room:event:<id>`                      | none    |

A message about a state is sent without history: it would push chat messages out
and reach a late client as stale news. What the credential allows and who gets
the staff channel is in `../room/README.md`.

Tests: `chat.gateway.spec.ts`; the messages end to end are in `test/room/`.
