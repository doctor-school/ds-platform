# `event-polls` — polls of the broadcast room (feature 052)

Staff prepare polls in the event card, run them during the broadcast and read
the results there; viewers in the room answer them. Spec: `apps/docs/content/specs/features/052-room-polls/`
(rules in the requirements, tables, lifecycle and endpoints in the design).

## What is here

| File                           | Owns                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| `event-polls.admin.controller` | the six admin requests under `/v1/admin/events/:id/polls`                           |
| `event-polls.service`          | the staff commands and the staff view                                               |
| `event-poll-viewer.service`    | the poll of a viewer: the read, the vote and the version for the heartbeat          |
| `event-poll-commands`          | one command = one transaction with its `Idempotency-Key` inside                     |
| `event-poll-news`              | `poll-state`: what the room is told about an opening or a closing                   |
| `event-poll-live-results`      | `poll-results`: the new numbers for the room, after votes or on a beat of its own   |
| `event-poll-views`             | the poll and the results in the form a viewer gets                                  |
| `event-polls.repository`       | the four tables, the vote count, the audit rows, the row locks                      |
| `event-poll-deadlines`         | the timers that close a poll at its deadline; started only by the HTTP server entry |
| `poll-results`                 | the percent of an option                                                            |

`EventsService` calls `closeAtEventEnd` and `copyToEvent` inside its own
transactions; the first returns the function that tells the room, to be called
after the commit. The two endpoints of a viewer are in `room`
(`room-polls.controller`), which admits the caller. The dependencies point
events → event-polls and room → event-polls, never back: this module reads the
`events` table itself and publishes through `room-channel`.

## What to keep when changing it

1. **The event row is locked before a poll row.** An opening and the end of the
   event both do it, so they cannot deadlock and no poll opens in a room that is
   closing.
2. **A passed deadline means closed, settled or not.** The timers only make the
   closing prompt. A new read or command must treat an expired poll as closed and
   settle it through `settleExpired`, which records the system as the actor
   whoever's request met it. A read answers even when the settling fails, and
   logs it; a command fails.
3. **Counts come from the stored votes** in one statement; no table holds a total.
4. **A refusal frees its `Idempotency-Key`**: the key is reserved inside the
   command's transaction, because a refusal depends on the state it met.
5. **A stored vote is looked up before anything else**, so the same vote again
   succeeds after the closing and after the broadcast. Its key keeps no answer:
   own vote and results are read anew.
6. **Against the deadline the arrival of the whole request decides**
   (`requestReceivedAt`), against staff and the end of the event the row lock.
7. **A viewer's results are built only by `toResults`**: no votes per option, and
   no number of voters while the event hides its number of participants.
8. **The room is told after the commit**, once per opening or closing and never
   for a repeat that changed nothing. A failed message is logged and fails no
   command.
9. **When `poll-results` goes out depends on the event's setting**, read in the
   snapshot of each message:
   - the number of participants is shown: only for a new vote, after its commit; at
     once after a pause, otherwise when a second has passed since the last one,
     counted anew then, so the last vote is always in it. The waiting is in memory; a
     restart may lose one message, which the next vote, the closing or a read
     corrects;
   - it is hidden: **no message, and no delay or absence of one, may depend on
     votes.** A beat every 5 seconds sends the results of every open poll, and once
     more those of a closed one, 5 to 10 seconds after its closing was recorded, late
     vote or not. `listenApiServer` starts the beat; it finds the polls in the
     database each time and keeps only which closings it has followed. A beat that
     hangs is given up, logged, and never publishes beside the next one.
10. **A heartbeat never fails because of a poll**: the version is `null` when it cannot
    be read. A beat that meets an expired poll settles it.
11. **`ROOM_POLLS_ENABLED`** stops only the opening. The pull request with the
    passed load test (052 EARS-14) removes it.

## Tests

`test/events/event-polls.e2e-spec.ts` (V-1, V-2, the staff part of V-5),
`test/room/event-polls.e2e-spec.ts` (V-3, V-4, the viewer's part of V-5),
`test/db/agent-ro.e2e-spec.ts` (what `agent_ro` can learn about a vote) and the
unit specs beside the code.
