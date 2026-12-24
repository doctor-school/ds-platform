# `event-polls` — polls of the broadcast room (feature 052)

Staff prepare polls in the event card, run them during the broadcast and read
the results there. Spec: `apps/docs/content/specs/features/052-room-polls/`
(rules in the requirements, tables, lifecycle and endpoints in the design). This
is slice 1 (#5025); the viewer's read, the vote and the room messages are #5026
and #5027.

## What is here

| File                           | Owns                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| `event-polls.admin.controller` | the six admin requests under `/v1/admin/events/:id/polls`                           |
| `event-polls.service`          | the commands, one transaction each, and the staff view                              |
| `event-polls.repository`       | the four tables, the vote count, the audit rows, the row locks                      |
| `event-poll-deadlines`         | the timers that close a poll at its deadline; started only by the HTTP server entry |
| `poll-results`                 | the percent of an option                                                            |

`EventsService` calls `closeAtEventEnd` and `copyToEvent` inside its own
transactions. The dependency points events → event-polls and never back: this
module reads the `events` table itself.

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
5. **`ROOM_POLLS_ENABLED`** stops only the opening. The pull request with the
   passed load test (052 EARS-14) removes it.

## Tests

`test/events/event-polls.e2e-spec.ts` (V-1, V-2, the staff part of V-5) and the
unit specs beside the code.
