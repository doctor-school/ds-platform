---
title: "052 — Polls in the broadcast room (Design)"
description: "Tables and database rules of polls, votes and options; the lifecycle with a deadline kept by the server; how a vote is accepted once; what a viewer gets; the version, the read and the two channel messages that keep every room current; endpoints and access; the client's rules; the load test with the arithmetic behind its numbers; delivery slices."
slug: 052-room-polls
lang: en
---

# 052 — Polls in the broadcast room (Design)

Requirements: [`052-requirements-en.md`](./052-requirements-en.md) · PRD: [`052-product.md`](./052-product.md) · Scenarios: [`052-scenarios.feature`](./052-scenarios.feature) · Source: [#4995](https://github.com/doctor-school/ds-platform/issues/4995).

It adds no service and no channel: tables in Postgres, endpoints in `apps/api`, two message types on the room channel of 006, one field in the heartbeat answer.

```mermaid
flowchart LR
  A["apps/admin event card"] -->|commands, results read| API["apps/api"]
  API --> PG[("Postgres: polls, options, votes")]
  API -->|"poll-state, poll-results; no history"| CF["Centrifugo room:event:id"]
  CF -.->|hint| R["packages/room on both storefronts"]
  R -->|"GET poll (truth), POST vote"| API
  R -->|heartbeat| API
  API -->|"answer with pollVersion"| R
```

## Data

```mermaid
erDiagram
  events ||--o{ event_polls : has
  event_polls ||--|{ event_poll_options : offers
  event_polls ||--o{ event_poll_votes : receives
  users ||--o{ event_poll_votes : casts
  event_poll_votes ||--|{ event_poll_vote_options : chooses
  event_poll_options ||--o{ event_poll_vote_options : "is chosen in"
  event_polls {
    uuid id PK
    uuid event_id FK
    text question
    enum kind "single, multiple"
    enum state "draft, open, closed"
    timestamptz opened_at "last opening"
    timestamptz closes_at "null = no limit"
    timestamptz closed_at
    enum closed_by "staff, deadline, event_end"
    int transitions "openings and closings so far"
    enum record_status "active, retired"
    timestamptz deleted_at
  }
  event_poll_options {
    uuid id PK
    uuid poll_id FK
    int position
    text label
    enum record_status "active, retired"
    timestamptz deleted_at
  }
  event_poll_votes {
    uuid id PK
    uuid poll_id FK
    uuid user_id FK
    timestamptz received_at
  }
  event_poll_vote_options {
    uuid vote_id PK
    uuid option_id PK
    uuid poll_id FK
  }
```

What the database itself enforces:

| Rule                                | How                                                                                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One open poll per event (EARS-3)    | Unique partial index on `event_polls (event_id) WHERE state = 'open'`                                                                                                                            |
| One vote per account (EARS-6)       | Unique `event_poll_votes (poll_id, user_id)`                                                                                                                                                     |
| A chosen option belongs to the poll | Composite foreign keys on `(poll_id, option_id)` and `(poll_id, vote_id)`                                                                                                                        |
| One choice for «Один ответ»         | Checked in the vote transaction: `kind` cannot change after the first opening                                                                                                                    |
| Nothing is deleted                  | Restrictive foreign keys. A deleted draft and a replaced option are `retired` with `deleted_at` and its CHECK (ADR-0003), apart from the poll's `state`. Votes and their options are append-only |

The migration only adds tables. They get their `agent_ro` views by the rule for every table, and a row in the migration register. The golden dataset gains, in a live event and an ended one, a draft, an open poll without a limit and closed polls of both kinds, one with no votes and one with 10 long options and several hundred votes. One of the two events shows its number of participants, the other hides it.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: create, copy of an event
  draft --> draft: change
  draft --> [*]: delete (retired)
  draft --> open: open (event live)
  open --> closed: staff, deadline, end of the event
  closed --> open: open again (event live)
```

- **Opening** runs in one transaction: lock the event row and check `live`; settle an expired open poll of the event (below); set `open`, `opened_at`, `closes_at`; `transitions + 1`; write the audit row. The partial index refuses a second open poll whatever the interleaving, and the refusal is a `409` that names the open one. Opening a poll that is already open returns it unchanged.
- **Closing** a poll that is already closed returns it unchanged, with no audit row and no message.
- **The end of the event** closes the open poll in the transaction that moves the event from `live` to `ended`. `CloseRoom` and the generic transition command (007) already share that step, and the poll closes there, not in either command. It takes the event row first, as an opening does, so the two cannot deadlock and a poll cannot be opened in a room that is closing.
- **Changing a draft** updates it only while it is a draft; a change that meets an opening is refused with `409` and the card reads the poll again.

**The deadline.** A poll is open when `state = 'open'` **and** (`closes_at` is null or in the future), and every read and command uses this rule, so an expired poll is never shown as open, timer or not. The row itself is settled by one conditional update (`WHERE state = 'open' AND closes_at <= now`), whose single winner writes `closed_at = closes_at`, `closed_by = deadline`, `transitions + 1` and the audit row, and publishes the message. It is called by:

1. a timer in the API process, armed at the opening for `closes_at` and armed again for every open poll when the process starts;
2. the read of the current poll, the heartbeat, the staff read, an opening, a closing and the end of the event, whenever they meet an expired poll.

The first gives the closing at once; the second makes it certain. The actor is always the system: the update runs in the system's audit context, not in that of the viewer or the member of staff whose request met the expired poll.

**Clock.** The API process's clock is used for `opened_at`, `closes_at`, `closed_at` and the arrival time of a vote. The browser's clock is never used: each answer carries `serverNow`, and the room counts down from the difference.

## A vote

```mermaid
sequenceDiagram
  participant B as Room (browser)
  participant API as apps/api
  participant PG as Postgres
  B->>API: POST vote {optionIds}, Idempotency-Key
  API->>API: receivedAt = the whole request is here; signed in and registered (006 gate without its live check)
  API->>PG: begin; lock the poll row FOR SHARE; look up the account's vote
  alt a vote exists, same choice
    API-->>B: 200 stored vote and results
  else a vote exists, another choice
    API-->>B: 409 already-voted with the stored vote and results
  else open, or closed by the deadline after receivedAt
    API->>PG: insert vote and options, on conflict (poll, user) do nothing; commit
    API-->>B: 200 own vote and results
    API->>API: where the number of participants is shown, mark results as changed (where it is hidden, the beat sends them)
  else closed
    API-->>B: 409 poll-closed
  end
  Note over B: no answer or 5xx: keep the choice, offer «Повторить» with the same key
```

- **The lock.** `FOR SHARE` conflicts with every change of the poll row, so a vote and a closing never overlap; votes share it and do not queue behind each other. An insert that meets a parallel vote of the same account reads that vote and answers as above.
- **What counts as in time.** `receivedAt` is the moment the API has the whole request, its body included. A request received whole is timed at once, before the session lookup, the gate and the database. A body that comes later than its headers is timed when it is read, after the session lookup and before the guards and the vote; the vote then counts as later than it came by at most that one lookup. The headers alone are not an arrival: a browser that held the body back could wait for the final results and then choose. Against the **deadline** it decides: a vote with `receivedAt` before `closes_at` is stored even if its transaction runs after the poll was settled, and the `poll-results` message after the closing carries the corrected final numbers («Publishing results»). Against **staff or the end of the event** the lock decides: a vote that got it first counts, a later one is refused. A vote that meets a poll opened again is stored, because the poll is open.
- **No separate check that the event is live.** An open poll proves it, because the end of the event closes the poll in the same transaction. An existing vote is looked up first, so repeating it succeeds after the closing and after the end of the broadcast.
- **The key.** ADR-0002 asks for `Idempotency-Key` on every mutation. It is reserved inside the vote's transaction, so a repeat waits for the first attempt; `IDEMPOTENCY_REQUEST_IN_PROGRESS`, should it arrive, means «not confirmed», not a refusal. The choice is locked while a vote is unconfirmed, so «Повторить» always sends the same body with the same key and `IDEMPOTENCY_KEY_REUSED` cannot follow. The record keeps no answer body: own vote and results are read anew, so a repeat never brings back a number that has been hidden since.

## Counting

Results are one grouped query over `event_poll_votes` and `event_poll_vote_options`; no table holds a counter. The API may keep the last computed result in memory for the one-second publication, never as the source of an answer after a restart.

Percent of an option = its votes divided by the number of voters, rounded to a whole number. With one answer allowed the rounded percents may add up to 99 or 101; they are not adjusted.

**What a viewer gets** is `{ asOf, percents, voters }`. `asOf` is the database's time at the snapshot the results were computed from. `percents` is empty when nobody has voted. `voters` is `null` while «Показывать зрителям число участников» (006 EARS-19) is off; the setting is read at each answer and each publication, so a change shows with the next one. It also decides when the live results are sent («Publishing results»). Votes per option are never sent to a viewer. Everybody in the room gets this form, staff included: the numbers of staff are on the admin screen.

**What the percents tell where the number is hidden.** They are exact everywhere: in the live results, the reads, the answer to a vote and the closing. They give a lower bound in a room of any size: 33% needs at least three voters, 1% at least 67. With very few voters they narrow the number down: the first result tells that somebody voted, and whoever follows the percents from one answer or message to the next can sometimes count the voters of a small room. This is accepted, beside «Ответов нет». Coarser rounding or a minimum number of voters would show a small room wrong results or none, and results after voting are what the feature promises.

**When a poll is opened again,** a viewer who has not voted gets no results until they vote or the poll closes, like everybody before a first vote. Results of the earlier closing that are already on such a screen are hidden.

## Keeping every room current

**The version** is the sum of `transitions` over the event's polls. An opened poll is never deleted, so the sum never goes down; no extra table or lock is needed. It does not change with votes. A message carries the version computed in the transaction of its transition.

**The read** `GET /v1/events/:idOrSlug/poll` answers `{ version, serverNow, poll, ownVote, results }`, all from one snapshot. `poll` is the open poll, otherwise the one closed last, otherwise `null`. `results` is `null` while the poll is open and the caller has not voted. After the end of the event the gate refuses the read, and the room takes that as it takes a refused heartbeat (006).

**Messages** go to `room:event:<id>` through the gateway of 006, with `skip_history`, so they neither push chat messages out nor reach a late client as stale news:

| Type           | When                                                                                                                                                              | Body                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `poll-state`   | an opening or closing, after the commit                                                                                                                           | `version`, `serverNow`, the whole poll and whether it was opened before; on closing also the results |
| `poll-results` | the number of participants is shown: votes came in, at most once a second per event; it is hidden: every 5 seconds while a poll is open, and once after a closing | `pollId`, the results                                                                                |

The poll of a viewer, in the read and in `poll-state`, says what closed it (`closedBy`): the message of a closing comes before the room learns that the broadcast is over, and only `event_end` tells it that this closing is that end. It reveals nothing about votes.

A failed publication is logged and never fails the command. The chat already tells its messages from others by `type`; a page loaded before this feature ignores a type it does not know. The channel is common to the room, so the percents also reach a browser whose viewer has not voted; the room does not show them (EARS-8).

**Publishing results.** The time of a message can tell as much as its body: in a small room one message after each vote is a count of the votes. The way of sending therefore follows the setting «Показывать зрителям число участников», read in the snapshot of each message.

- **The number is shown.** The first vote after a pause publishes at once; later ones wait until a second has passed since the last publication, and the last always goes out. A restart may lose the waiting one; the next vote, the closing or a read corrects it.
- **The number is hidden.** A vote publishes nothing. A beat of the API process, every 5 seconds, publishes the results of every open poll of such an event, votes or not, so a new vote reaches those who voted within about 5 seconds.
  - **After a closing** by staff or by the deadline the beat sends one more message, whether a late vote came or not. It waits for 5 seconds after the closing was recorded, so it comes 5 to 10 seconds after it: a vote that came in time and was still being stored is then in it. A vote stored even later is left to the next read. A failed message is sent again with the next beat, for a minute after the closing. A poll opened again before that message does not get it: the beat of the open poll carries its results.
  - **After the end of the event** there is no message: the room has no poll any more. Whether it is left out depends only on the end of the event, never on votes.
  - **A restart** changes nothing. The beat keeps no list of polls to serve and reads them from the database each time, by the partial index on open polls. The first beat comes at the start of the process and also looks for the closings of the last minute. A restart, or two processes side by side during a release, may send a message twice, which tells nothing about votes.
  - **A beat that hangs** is given up and logged after 9 seconds, so at most one beat after it is missed. It starts no publication later than 4 seconds after its start, and a publication is cut off after 5, so two beats never publish at once.
  - **The cost.** While no poll is open a beat is that one indexed read. For a minute after a poll was open, opened or closed it also looks for recent closings, which no index serves; the table holds a few rows per event.
- **A switch during an open poll** works from the next message on, in both directions. Votes that came after the last beat before a switch to «shown» wait for the next vote, the closing or a read.

Only the HTTP server starts the beat, as it does the timers of the deadlines.

**When the room reads** (EARS-10):

| Cause                                                                        | Delay                                                        |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Entry; return to the tab                                                     | none                                                         |
| The first subscription to the room channel after an entry read began         | none                                                         |
| The live channel connected again                                             | random, up to 3 s                                            |
| A message whose version is more than one ahead                               | random, up to 3 s                                            |
| Heartbeat answer with a newer version                                        | random, up to 3 s                                            |
| A message opens a poll again, and the room knows no own vote in it           | random, up to 3 s                                            |
| A message closes a poll, and the room knows no own vote in it                | random, up to 10 s                                           |
| The time ran out and no closing message came                                 | 2 s and random, up to 3 s                                    |
| The live channel is not connected or not configured, or the last read failed | every 30 s (ADR-0002 design §5.7), with a random first delay |

The live channel is up a moment after the entry read, and its messages have no history, so an opening or a closing in between is learnt only from the second read. The moment is the server-side subscription to the room channel, not the open socket. An ordinary entry therefore makes two reads; without a chat it makes one.

A first opening is complete in its message and is shown without a read, so it does not make a thousand rooms read at once.

**Which news wins.** Three parts of the screen, each with its own rule:

- **The state of the poll** — by `version`: an older one is ignored.
- **The results of one poll** — by `asOf`: older ones are ignored, and an answer without results removes none.
- **The own vote** — written once per poll. The room learns it only from the answer to a vote or from a read, and after that no message and no read clears or replaces it. Messages say nothing about it. Until the read that follows an opening again has answered, the room shows the question without the form; until the read that follows a closing, it does not say that the viewer has not voted.

**The worst case** is a live channel that looks connected and delivers nothing: a visible room then learns of a poll from its next beat, within 60 seconds (006, server setting). A hidden tab does not beat and reads on return.

## The room on the client

- `packages/room` gains a poll provider beside the presence provider: the poll model (pure functions over messages, reads and time), the calls in `client/room-api.ts`, and the view. The Centrifuge connection stays where it is, in the chat; the provider receives the messages it does not own and the connection state. With no chat configured the provider works by reads alone.
- The view's states: not voted; sending; not confirmed, with «Повторить»; voted, results live; another choice refused, the stored one shown; closed, voted; closed, not voted; closed, vote not counted; closed with no votes; opened again, own vote not known yet.
- **A vote not confirmed when the poll closes or the broadcast ends** is repeated once by the room itself. `200` gives «Голос принят»; `poll-closed` gives «Опрос закрыт, голос не принят», or «Эфир завершён, голос не принят». If the repeat gets no answer either, the vote stays unconfirmed with «Повторить», because the first attempt may have been stored. A closing by the end of the event is that end: the two get one repeat. When the next poll is on the screen already, the room repeats the vote of the earlier one all the same, but neither shows nor speaks the outcome: the next poll has replaced the closed one (EARS-5).
- **The end of the broadcast.** The poll block leaves the room with the end card of 006. Only the line about an unconfirmed vote stays beside the card.
- Radio buttons or checkboxes from `@ds/design-system`, in a group named by the question. One polite live region announces the opening, an accepted vote, a failure and the closing. An opening is announced in every case, also when an earlier poll is opened again after a later one; only a closed poll, or an open one the viewer has already answered, is silent when it is found on entry. Nothing calls `focus()` when the poll changes by itself. The viewer's own vote is not such a change: the focus stays on the button through the sending and «Повторить», and when the answer takes the button away, it goes to the question of the same block.
- The poll has a tab of its own: beside «Чат» on the desktop, between «Чат» and «О эфире» on the phone. While it is open and its tab is not, the tab carries a dot, and the line «Идёт опрос» calls to a viewer who has not answered. In the results each option has a bar under it.
- The look is the owner's pick ([#5026](https://github.com/doctor-school/ds-platform/issues/5026), 2026-12-24) on the canvases `design-source/unit-room-poll.dc.html` and `unit-room-frame.dc.html`; the view is built from them (ADR-0013). Long options, 10 options, both themes, and results with and without the number of voters are on them.

## The admin

A block «Опросы» in the event card: the polls in the order of creation, a form for a draft, «Открыть» with the duration (3 minutes offered, any whole number of minutes from 1 to 180, or «Без ограничения»), «Закрыть», the results. It is built from the design system and needs no owner's pick. While a poll is open and the tab is visible, the block reads the staff view every 3 seconds, and once more after the poll closes. Staff numbers go over no channel.

A question has up to 300 characters and an option up to 150. A question must not name a patient; the form says so.

## Endpoints and access

| Endpoint                                                               | Access                                                                            |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `GET /v1/events/:idOrSlug/poll`                                        | as `GET …/room` (006 §7): `authenticated`, the room's roles, `auth_check: policy` |
| `POST /v1/events/:idOrSlug/polls/:pollId/vote`                         | the same; the policy checks the registration, the poll's state stands for «live»  |
| `GET /v1/admin/events/:id/polls`                                       | `authenticated`, `platform_admin` or `broadcast_director`, `fast-path`            |
| `POST /v1/admin/events/:id/polls` · `PATCH` / `DELETE …/polls/:pollId` | the same                                                                          |
| `POST …/polls/:pollId/open` · `POST …/polls/:pollId/close`             | the same                                                                          |

All of them join the generated endpoint-authz matrix, and the admin rows join «Director reach» of 049. The heartbeat answer gains `pollVersion`. Refusals carry a machine-readable code: `poll-not-draft`, `poll-not-open` (closing a draft), `event-not-live`, `event-not-editable` (preparing a poll outside a platform event in draft, published or live), `another-poll-open`, `polls-disabled`, `already-voted`, `poll-closed`, `invalid-choice`. A refused vote is a `409`, an invalid choice a `400`; a draft or a poll of another event is a `404`.

**Limits.** Per account: 30 votes and 60 reads a minute, far above what the client does. None per address. The per-address limits of sign-in (ADR-0001 §7) are not touched.

**Audit.** `event_poll.created`, `.updated`, `.deleted`, `.opened`, `.closed` with the poll, the event, the actor and, for a closing, its cause: one event row beside the trigger rows of 010 on `event_polls` and `event_poll_options`. `event_poll_votes` and `event_poll_vote_options` join `AUDIT_CAPTURE_ALLOWLIST`: they are append-only, and each row is its own record of who voted, for what and when.

**Personal data.** A vote links an account to an answer. It is read only as totals or percents; the only per-person read is the viewer's own. The `agent_ro` views show the chosen options without the account and the time of the vote. An erasure request (ADR-0009) leaves the vote with the depersonalised account, and the totals do not change.

**The copy of an event** (007 EARS-22) copies the active polls, in their order, as drafts.

## Load test

**How many viewers.** The repository records no number of simultaneous viewers for any broadcast, and the production load run of [#873](https://github.com/doctor-school/ds-platform/issues/873) has not taken place. What is recorded: at most 76 people answered one poll on the old platform, and ADR-0002 (design §5.8) plans for 200 simultaneous users in the first phase and 2,000 in the second. The test takes 1,000: five times the first-phase plan and more than ten times the largest recorded poll.

**What it asks of the server.** 1,000 votes in 10 seconds are 100 requests a second, beside about 17 heartbeats a second and one publication a second to 1,000 connections. The event of the test shows its number of participants, because that is the heavier way of sending: a new event hides it and would publish every 5 seconds. That is twice the 50 requests a second ADR-0002 plans for the first phase, on purpose: a poll makes the whole room act at once.

**The scenario** `loadtest:room-polls` in `tools/loadtest` extends `room-fanout`, in an event that shows its number of participants: provisioned accounts sign in and register in advance, enter one live room, beat; a staff account opens a poll; each viewer votes at a random moment of the next 10 seconds; one in ten loses the first answer and repeats the vote; the poll closes. Afterwards the script compares the accepted answers with the stored votes and with the totals of the staff view, and checks that every viewer ends with the same final percents. The second run is the same with Centrifugo stopped and at least one heartbeat interval before the voting starts.

**Where.** On a staging slot, with the generator on another machine and no `stage-suite` running on the box. Today the harness treats every `stage.` name as production and refuses it; the slice lets this one scenario run against one pull-request slot named explicitly by the operator, and leaves every production refusal as it is. A slot always runs with raised `RATE_LIMIT_*` values, so nothing is changed for the test or put back after it. They do not raise the ceiling of 1,200 sign-ins in 15 minutes from one address, which has no setting: the generator has one address, so each account signs in once and keeps its session, as in `loadtest:room` (`tools/loadtest/README.md`).

**Pass** is the list of EARS-14. If a threshold is missed, the cause is fixed and the test is run again; the threshold is not lowered.

**The switch.** `ROOM_POLLS_ENABLED`, off by default, on for the dev stand and staging. It exists because every green `main` reaches production by itself. The pull request that carries the passed report turns polls on by removing the switch, so no setting is left behind.

## What this does not solve

- A viewer with no network at all cannot vote. The room says so and keeps the choice while the page is open.
- One person with two accounts can vote twice.

## Delivery slices

| Slice                                                        | Content                                                                                                                                                                                                      | Order                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| **1. Staff prepare and run polls** (EARS-1, 2, 3, 4, 12, 13) | All tables, commands, deadline, end of the event, the results, the admin block, the switch, V-1 and V-2                                                                                                      | First                                                         |
| **2. The poll in the room** (EARS-5, 6, 8, 11, 13)           | The read, the vote, `poll-state`, what a viewer gets, the room view on both storefronts, V-3, V-5, V-7, V-8 and V-11. The server part may go in a first pull request, since the switch keeps it out of sight | After 1: it needs the tables and the opening                  |
| **3. Live results and recovery** (EARS-7, 9, 10)             | `poll-results`, the version in the heartbeat, every read of the table above, the unconfirmed vote, V-4, V-6, V-9 and V-10                                                                                    | After 2: it extends the room's poll model and read            |
| **4. Load test and switching on** (EARS-14)                  | The scenario, both runs, the report, removing the switch, V-12                                                                                                                                               | After 3: the test must include the live results and the reads |

In slice 2 the room reads on entry, at the first subscription to the room channel and on return to the tab, and applies `poll-state`; slice 3 makes it live. Until slice 4 is done, nobody in production sees any of it.
