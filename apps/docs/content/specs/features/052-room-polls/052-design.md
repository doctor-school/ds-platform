---
title: "052 — Polls in the broadcast room (Design)"
description: "Tables and database rules of polls, votes and options; the lifecycle with a deadline kept by the server; how a vote is accepted once; the version, the read and the two channel messages that keep every room current; endpoints and access; the client's rules; the load test with the arithmetic behind its numbers; delivery slices."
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
  event_polls ||--o{ event_poll_openings : "was open during"
  event_polls ||--o{ event_poll_votes : receives
  users ||--o{ event_poll_votes : casts
  event_poll_votes ||--|{ event_poll_vote_options : chooses
  event_poll_options ||--o{ event_poll_vote_options : "is chosen in"
  event_polls {
    uuid id PK
    uuid event_id FK
    text question
    enum kind "single, multiple"
    enum status "draft, open, closed, deleted"
    timestamptz opened_at "last opening"
    timestamptz closes_at "null = no limit"
    timestamptz closed_at
    enum closed_by "staff, deadline, room"
    int transitions "openings and closings so far"
    timestamptz deleted_at
  }
  event_poll_options {
    uuid id PK
    uuid poll_id FK
    int position
    text label
    enum status "active, deleted"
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

`event_poll_openings` (`poll_id`, `opened_at`, `closed_at`) keeps every period a poll was open; the share of those present needs them all, and `event_polls` holds only the last one.

What the database itself enforces:

| Rule                                | How                                                                                                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One open poll per event (EARS-3)    | Unique partial index on `event_polls (event_id) WHERE status = 'open'`                                                                                                                          |
| One vote per account (EARS-6)       | Unique `event_poll_votes (poll_id, user_id)`                                                                                                                                                    |
| A chosen option belongs to the poll | Composite foreign keys on `(poll_id, option_id)` and `(poll_id, vote_id)`                                                                                                                       |
| One choice for «Один ответ»         | Checked in the vote transaction: `kind` cannot change after the first opening                                                                                                                   |
| Nothing is deleted                  | Restrictive foreign keys; a deleted draft and a replaced option are `deleted` with `deleted_at` (ADR-0003). Votes, their options and openings: votes are append-only, an opening is closed once |

The migration only adds tables. They get their `agent_ro` views by the rule for every table, and a row in the migration register. The golden dataset gains, in a live event and an ended one, a draft, an open poll without a limit and closed polls of both kinds, one with no votes and one with 10 long options and several hundred votes.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: create, copy of an event
  draft --> draft: change
  draft --> deleted: delete
  draft --> open: open (event live)
  open --> closed: staff, deadline, room closed
  closed --> open: open again (event live)
```

- **Opening** runs in one transaction: lock the event row and check `live`; settle an expired open poll of the event (below); set `open`, `opened_at`, `closes_at`; `transitions + 1`; add the opening; write the audit row. The partial index refuses a second open poll whatever the interleaving, and the refusal is a `409` that names the open one. Opening a poll that is already open returns it unchanged.
- **Closing the room** (007 `CloseRoom`) already updates the event row; in the same transaction it closes the open poll. Both take the event row first, so opening and closing the room cannot deadlock, and a poll cannot be opened in a room that is closing.
- **Changing a draft** updates it only while it is a draft; a change that meets an opening is refused with `409` and the card reads the poll again.

**The deadline.** A poll is open when `status = 'open'` **and** (`closes_at` is null or in the future), and every read and command uses this rule, so an expired poll is never shown as open, timer or not. The row itself is settled by one conditional update (`WHERE status = 'open' AND closes_at <= now`), whose single winner writes `closed_at = closes_at`, `closed_by = deadline`, `transitions + 1` and the audit row, and publishes the message. It is called by:

1. a timer in the API process, armed at the opening for `closes_at` and armed again for every open poll when the process starts;
2. the read of the current poll, the heartbeat, the staff read and any opening, whenever they meet an expired poll.

The first gives the closing at once; the second makes it certain.

**Clock.** The API process's clock is used for `opened_at`, `closes_at`, `closed_at` and the arrival time of a vote. The browser's clock is never used: each answer carries `serverNow`, and the room counts down from the difference.

## A vote

```mermaid
sequenceDiagram
  participant B as Room (browser)
  participant API as apps/api
  participant PG as Postgres
  B->>API: POST vote {optionIds}, Idempotency-Key
  API->>API: receivedAt = now; room gate (006)
  API->>PG: insert vote and options, on conflict (poll, user) do nothing
  alt stored now
    API-->>B: 200 own vote and results
    API->>API: mark results as changed
  else a vote exists, same choice
    API-->>B: 200 stored vote and results
  else a vote exists, another choice
    API-->>B: 409 already-voted with the stored vote and results
  else the poll was not open at receivedAt
    API-->>B: 409 poll-closed
  end
  Note over B: no answer or 5xx: keep the choice, offer «Повторить» with the same key
```

- **What counts as in time.** `receivedAt` is taken as the request enters the API, before any database work. The vote is accepted when `opened_at <= receivedAt` and `receivedAt` is before the end of that opening, whether the poll has been settled as closed or not. The transaction takes no lock on the poll row: a thousand votes at once do not queue behind each other, and the unique key alone decides between two votes of one account.
- **A vote stored just after the closing** marks the results as changed like any other, so one more `poll-results` message corrects the final numbers. The time between arrival and storage is bounded by the request timeout.
- **The room closing under a vote** needs no rule of its own: a poll is open only while the event is live, so an opening that contains `receivedAt` also proves that the broadcast was on. The rest of the gate, sign-in and registration, is checked as usual.
- **An existing vote is looked up before the time rule**, so repeating a stored vote succeeds even after the closing.
- **The key.** ADR-0002 asks for `Idempotency-Key` on every mutation, and «Повторить» sends the key of the first attempt. Losing the key's record is harmless: the unique key gives the same result.

## Counting

Results are one grouped query over `event_poll_votes` and `event_poll_vote_options`; no table holds a counter. The API may keep the last computed result in memory for the one-second publication, never as the source of an answer after a restart.

Percent of an option = its votes divided by the number of voters, rounded to a whole number. With one answer allowed the rounded percents may add up to 99 or 101; they are not adjusted.

**The share of those present** (EARS-12): the numerator is the participants who voted; the denominator is those participants together with the distinct participants who have an accepted beat inside one of the poll's openings, each opening counted from two heartbeat intervals before its start, because a poll can be shorter than the interval. Participants are the accounts `isParticipant` admits (006, amendment of 2026-09-30). A staff account that is registered for the event may vote like anybody else and is in the results, but not in this share.

## Keeping every room current

**The version** is the sum of `transitions` over the event's polls. An opened poll is never deleted, so the sum never goes down; no extra table or lock is needed. It does not change with votes.

**The read** `GET /v1/events/:idOrSlug/poll` answers `{ version, serverNow, poll, ownVote, results }`. `poll` is the open poll, otherwise the one closed last, otherwise `null`. `results` is `null` while the poll is open and the caller has not voted.

**Messages** go to `room:event:<id>` through the gateway of 006, with `skip_history`, so they neither push chat messages out nor reach a late client as stale news:

| Type           | When                                           | Body                                                                |
| -------------- | ---------------------------------------------- | ------------------------------------------------------------------- |
| `poll-state`   | an opening or closing, after the commit        | `version`, `serverNow`, the whole poll; on closing also the results |
| `poll-results` | votes came in, at most once a second per event | `pollId`, voters, votes per option                                  |

A failed publication is logged and never fails the command. The chat already tells its messages from others by `type`; a page loaded before this feature ignores a type it does not know.

**The numbers on the channel are not a secret.** The channel is common to the room, so `poll-results` also reaches a browser whose viewer has not voted. The room does not show them (EARS-8), which is what keeps the answers independent. They are totals with no account data; a channel per voter would add a second subscription to protect nothing.

**Publishing results.** The first vote after a pause publishes at once; later ones wait until a second has passed since the last publication, and the last always goes out. A restart may lose the waiting one; the next vote, the closing or a read corrects it.

**When the room reads** (EARS-10):

| Cause                                               | Delay                                                        |
| --------------------------------------------------- | ------------------------------------------------------------ |
| Entry; return to the tab                            | none                                                         |
| The live channel connected again                    | random, up to 3 s                                            |
| A message whose version is more than one ahead      | random, up to 3 s                                            |
| Heartbeat answer with a newer version               | random, up to 3 s                                            |
| The time ran out and no closing message came        | 2 s and random, up to 3 s                                    |
| The live channel is not connected or not configured | every 30 s (ADR-0002 design §5.7), with a random first delay |

A `poll-state` message that is exactly the next version is complete and is shown without a read, so an opening does not make a thousand rooms read at once.

**Which news wins.** The room applies an answer or message only if its version is not older than the shown one. Within one poll, results with more voters replace results with fewer: votes are never withdrawn, so more voters means newer.

**The worst case.** A visible room beats every 60 seconds (006, server setting), and the beat answers with `pollVersion`. A room whose live channel looks connected but delivers nothing therefore learns of a poll within that interval; a room that knows its channel is down learns within 30 seconds. A hidden tab does not beat and reads on return.

## The room on the client

- `packages/room` gains a poll provider beside the presence provider: the poll model (pure functions over messages, reads and time), the calls in `client/room-api.ts`, and the view. The Centrifuge connection stays where it is, in the chat; the provider receives the messages it does not own and the connection state. With no chat configured the provider works by reads alone.
- The view's states: not voted; sending; not confirmed, with «Повторить»; voted, results live; another choice refused, the stored one shown; closed, voted; closed, not voted; closed, vote not counted; closed with no votes. A poll opened again returns to one of the first or the fourth.
- «Повторить» follows EARS-7. A `409 poll-closed` leads to a read, and only that read decides between «голос учтён» and «голос не учтён».
- Radio buttons or checkboxes from `@ds/design-system`, in a group named by the question. One polite live region announces the opening, an accepted vote, a failure and the closing. Nothing calls `focus()` when the poll changes by itself.
- The phone room has the tabs «Чат» and «О эфире»; an open poll is signalled on the tabs whatever place the owner picks for it.
- The place, the size and the chart are the owner's Stage-A pick on a canvas; the canvas then goes to `design-source/` and the view is built from it (ADR-0013). Long options, 10 options and both themes are on that canvas.

## The admin

A block «Опросы» in the event card: the polls in the order of creation, a form for a draft, «Открыть» with the duration (3 minutes offered, any whole number of minutes from 1 to 180, or «Без ограничения»), «Закрыть», the results. It is built from the design system and needs no owner's pick. While a poll is open and the tab is visible, the block reads the staff view every 2 seconds; the admin gets no live channel for the few people who look at it.

A question has up to 300 characters and an option up to 150. A question must not name a patient; the form says so.

## Endpoints and access

| Endpoint                                                               | Access                                                                            |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `GET /v1/events/:idOrSlug/poll`                                        | as `GET …/room` (006 §7): `authenticated`, the room's roles, `auth_check: policy` |
| `POST /v1/events/:idOrSlug/polls/:pollId/vote`                         | the same                                                                          |
| `GET /v1/admin/events/:id/polls`                                       | `authenticated`, `platform_admin` or `broadcast_director`, `fast-path`            |
| `POST /v1/admin/events/:id/polls` · `PATCH` / `DELETE …/polls/:pollId` | the same                                                                          |
| `POST …/polls/:pollId/open` · `POST …/polls/:pollId/close`             | the same                                                                          |

All of them join the generated endpoint-authz matrix, and the admin rows join «Director reach» of 049. The heartbeat answer gains `pollVersion`. Refusals carry a machine-readable code: `poll-not-draft`, `event-not-live`, `another-poll-open`, `polls-disabled`, `already-voted`, `poll-closed`, `invalid-choice`.

**Limits.** Per account: 30 votes and 60 reads a minute, far above what the client does. None per address. The per-address limits of sign-in (ADR-0001 §7) are not touched.

**Audit.** `event_poll.created`, `.updated`, `.deleted`, `.opened`, `.closed` with the poll, the event, the actor and, for a closing, its cause. A closing by deadline has the system as the actor. Votes are not audited: the vote row is its own record.

**Personal data.** A vote links an account to an answer. It is read only as totals; the only per-person read is the viewer's own. An erasure request (ADR-0009) leaves the vote with the depersonalised account, and the totals do not change.

**The copy of an event** (007 EARS-22) copies the polls that are not deleted, in their order, as drafts.

## Load test

**How many viewers.** The repository records no number of simultaneous viewers for any broadcast, and the production load run of [#873](https://github.com/doctor-school/ds-platform/issues/873) has not taken place. What is recorded: at most 76 people answered one poll on the old platform, and ADR-0002 (design §5.8) plans for 200 simultaneous users in the first phase and 2,000 in the second. The test takes 1,000: five times the first-phase plan and more than ten times the largest recorded poll.

**What it asks of the server.** 1,000 votes in 10 seconds are 100 requests a second, beside about 17 heartbeats a second and one publication a second to 1,000 connections. That is twice the 50 requests a second ADR-0002 plans for the first phase, on purpose: a poll makes the whole room act at once.

**The scenario** `loadtest:room-polls` in `tools/loadtest` extends `room-fanout`: provisioned accounts sign in and register in advance, enter one live room, beat; a staff account opens a poll; each viewer votes at a random moment of the next 10 seconds; one in ten loses the first answer and repeats the vote; the poll closes. Afterwards the script compares the accepted answers with the stored votes and with the shown totals. The second run is the same with Centrifugo stopped and at least one heartbeat interval before the voting starts.

**Where.** On a staging slot, with the generator on another machine and no `stage-suite` running on the box. Today the harness treats every `stage.` name as production and refuses it; the slice lets this one scenario run against one pull-request slot named explicitly by the operator, and leaves every production refusal as it is. The sign-in limit per address is raised for the slot by its existing environment settings and put back afterwards.

**Pass** is the list of EARS-14. If a threshold is missed, the cause is fixed and the test is run again; the threshold is not lowered.

**The switch.** `ROOM_POLLS_ENABLED`, off by default, on for the dev stand and staging. It exists because every green `main` reaches production by itself. The pull request that carries the passed report turns polls on by removing the switch, so no setting is left behind.

## What this does not solve

- The provider's own full-screen mode hides the poll. The room cannot detect it reliably inside the provider's frame, so it does not pretend to.
- A viewer with no network at all cannot vote. The room says so and keeps the choice while the page is open.
- One person with two accounts can vote twice.

## Delivery slices

| Slice                                                            | Content                                                                                                                                                                                                                              | Order                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| **1. Prepare, open and vote** (EARS-1, 2, 3, 4, 5, 6, 8, 11, 13) | Tables, commands, deadline, read, vote, `poll-state`, the admin block, the room view on both storefronts, the switch, V-7 and V-8. One Issue; the server part may go in a first pull request, since the switch keeps it out of sight | Its room view waits for the owner's Stage-A pick; the server and the admin block do not |
| **2. Live results and recovery** (EARS-7, 9, 10, 12)             | `poll-results`, the version in the heartbeat, every read of the table above, the failed vote, staff results live and after the broadcast with the share of those present, V-9 and V-10                                               | After 1                                                                                 |
| **3. Load test and switching on** (EARS-14)                      | The scenario, both runs, the report, removing the switch                                                                                                                                                                             | After 2: the test must include the live results and the reads                           |

In slice 1 the room reads on entry and on return to the tab and applies `poll-state`, and the event card shows the votes of a poll when it is read; slice 2 makes both live. Until slice 3 is done, nobody in production sees any of it.
