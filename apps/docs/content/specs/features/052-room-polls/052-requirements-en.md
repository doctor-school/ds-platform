---
title: "052 — Polls in the broadcast room (Requirements)"
description: "Requirements for polls in the live room of both storefronts: staff prepare a poll in the event card, open and close it during the broadcast; every viewer in the room sees it without a reload, votes once, and watches the results build up; staff keep the results. The server owns the state and the count, and polls work with the live channel down."
slug: 052-room-polls
status: Draft
# The lead opens the child Issues on this branch before the merge (open-ears-issues).
issues: []
surface: user-facing
storefronts: both
tracker: https://github.com/doctor-school/ds-platform/issues/4995
parent_issue: https://github.com/doctor-school/ds-platform/issues/4995
prior_decisions:
  - "Owner, 2026-12-23 (#4995) — polls go straight into work, without a separate discovery"
  - "Lead, 2026-12-23 (#4995) — the product rules of this spec, LD-1…LD-10"
  - "ADR-0001 §2 — every endpoint has a row in the endpoint-authz matrix; the room gate is a policy check"
  - "ADR-0002 §3 — REST with Zod contracts in `packages/schemas`; `Idempotency-Key` on every mutation; design §5.7 — without Centrifugo the client polls every 30 seconds"
  - "ADR-0003 — no row is physically deleted; soft deletion by status and `deleted_at`; restrictive foreign keys; the audit ledger"
  - "ADR-0004 — Next.js storefronts and admin; ADR-0013 — screens from `@ds/design-system`, one owner package per capability"
  - "ADR-0006 §4 — triplet layout, flat EARS numbering; ADR-0014 §2 — `realizes:` trace to the PRD"
  - "006 EARS-1, EARS-3, EARS-4, EARS-5, EARS-7, EARS-19 — the room gate, the live channel, the heartbeat, the presence rule, the closing of the room, the hidden participant count"
  - "007 EARS-5, EARS-7, EARS-22; 049 EARS-7 — the event lifecycle, copying an event, the reach of the broadcast director"
lang: en
---

> **EN (this)** · **RU:** [`052-requirements-ru.md`](./052-requirements-ru.md)
>
> PRD: [`052-product.md`](./052-product.md) (US-1…US-11) · Design: [`052-design.md`](./052-design.md) · Scenarios: [`052-scenarios.feature`](./052-scenarios.feature) · Source: Issue [#4995](https://github.com/doctor-school/ds-platform/issues/4995).

# 052 — Polls in the broadcast room (Requirements)

## Outcomes

- Staff prepare polls before the broadcast or during it, and open and close one with a single button.
- Everybody in the room sees an opened poll without reloading the page: a viewer who came late, one who lost the connection for a while, and one whose live channel does not work at all.
- A vote is counted once. A vote that did not get through is shown to the viewer as not sent, with a way to repeat it.
- After voting the viewer watches the results build up; staff see the same results live and keep them after the broadcast.
- The number of votes shown always equals the number of votes stored.

On the old platform a doctor could be in the broadcast and unable to vote: the page did not learn about a launched poll until it was reloaded, the player's full-screen mode covered the poll, and the one-vote check ran in the browser, so votes were doubled. The requirements below answer those causes.

## Scope

- Polls of one event, authored in the event card of the admin.
- Opening, closing, a time limit kept by the server, and opening again.
- The poll in the live room of both storefronts: question, vote, results, recovery after a lost connection.
- Results for staff, during and after the broadcast.
- A load test with a full room before the first real poll.

**One implementation for both storefronts.** The poll lives in `packages/room` beside the chat; host-config diff: none beyond the room route each storefront already has.

### Out of scope

- Questions to the lecturer, chat history, announcements and presence check-ins — [#4577](https://github.com/doctor-school/ds-platform/issues/4577).
- Page-level polls outside the room, and the advertising marking with its vote — [#1781](https://github.com/doctor-school/ds-platform/issues/1781) (020 EARS-13).
- The line of the event page that promises polls before they exist — [#4804](https://github.com/doctor-school/ds-platform/issues/4804).
- Import of the old platform's polls and answers. They stay in the raw layer; whether to bring them over is not decided.
- An export of answers per person — not decided. The votes are stored with the account, so it can be added without losing data.
- Showing the chart on air, inside the video — not decided.
- Reporting poll results to a sponsor — not decided.
- Points for voting (feature 025) — not decided.
- Right answers, images, free-text answers, a poll shared by several events — not decided; no poll of this feature has them.

## Constraints

- **The provider's full-screen mode covers the page.** When a viewer opens the player's own full screen, the provider draws over everything and the platform cannot show anything on top. The poll waits and is there on return, while it is open or until the next one opens. No text promises more.
- **The live channel is shared with the chat and keeps only 100 messages.** Polls never take a place in that history and never rely on it.
- **A vote is not anonymous.** It is stored with the account. No text tells viewers that it is.
- **The look is the owner's pick.** The place of the poll in the room on desktop and phone and the form of the chart are chosen on a canvas (Stage A, `do-product-discovery` / AGENTS.md §7) before the room screens are built. This spec fixes behaviour, not the look.
- Every green `main` ships itself to production. Polls therefore stay switched off in production until the load test of EARS-14 has passed.

## Prior decisions

The owner's decision is that polls need no separate discussion. The rules below are the technical lead's decisions under that word.

- **LD-1.** A poll belongs to one event and has a question and 2–10 options in the order staff gave them, with one answer (the default) or several.
- **LD-2.** The states are draft, open and closed. At most one poll of an event is open. A closed poll may be opened again and keeps its votes; this is also how staff give more time.
- **LD-3.** The server closes a poll at its deadline: 3 minutes by default, another duration, or no limit.
- **LD-4.** One vote per account per poll, final. The viewer is told so before sending.
- **LD-5.** Counts are always computed from stored votes.
- **LD-6.** A viewer sees the results after voting or after the poll closes, never before voting in an open one, so that others' answers do not steer theirs.
- **LD-7.** The live channel is a hint; the truth is a read from the server.
- **LD-8.** The poll never covers the player as a modal window and never takes the focus.
- **LD-9.** Staff see results per option, never who chose what, on any screen of this feature.
- **LD-10.** The first real poll comes after a load test in which every viewer votes at once.

What the ADRs settle:

- **ADR-0003** — a deleted draft is a soft deletion: the row stays with its status and `deleted_at`.
- **ADR-0002** — the client without a live channel reads every 30 seconds, more often than the 60-second heartbeat; every write carries an `Idempotency-Key`. One vote per account rests on the database key, not on that header.
- **049 EARS-7** — the director's reach is a closed list, so this spec amends it (049 → «Amendment — 2026-12-23 — polls»).
- **007 EARS-22** — the list of what a copy carries is closed too; it gains the polls, as drafts without votes.

## Event Model

**Commands** — `CreatePoll`, `UpdatePoll`, `DeletePoll` (draft only), `OpenPoll` (also opens a closed poll again), `ClosePoll`, `CastVote`.

**Events** — `PollCreated`, `PollUpdated`, `PollDeleted`, `PollOpened`, `PollClosed` (by staff, by deadline, by the room closing), `VoteCast`.

**Read models** — `CurrentPoll` for a viewer: the poll, its state and deadline, the server time, the viewer's own vote, the results when the viewer may see them, the poll version. `EventPolls` for staff: all polls of the event with their results.

**Policies** — «the server decides whether a poll is open»; «one open poll per event»; «one vote per account»; «the closing room closes its poll»; «the count is the stored votes»; «a message on the channel is a hint, a read is the truth».

**Poll version** — a number per event that grows with every opening and closing and never goes back. A client that sees a number newer than its own knows that its screen is out of date.

## EARS requirements

**Staff: prepare and run**

- **EARS-1** _(realizes: US-1)_ — WHILE an event of the platform is in draft, published or live, THE SYSTEM SHALL let staff create a poll in the event card, with a question, 2 to 10 different options in the order staff set, and the kind «Один ответ» (the default) or «Несколько ответов», and SHALL keep it as a draft that staff can change or delete; an invalid poll SHALL be refused with the reason at the field. From the first opening the question, the options, their order and the kind SHALL be locked, and the poll SHALL NOT be deletable. WHEN an event is copied (007 EARS-22), THE SYSTEM SHALL copy its polls as drafts, without votes, states or deadlines.
- **EARS-2** _(realizes: US-2)_ — WHEN staff press «Открыть» at a draft or a closed poll of a live event, THE SYSTEM SHALL open it for the chosen duration, 3 minutes unless staff choose another or «Без ограничения», counted from the server's time of opening; a poll opened again SHALL keep its votes and get a new deadline. A repeated press, or a second member of staff pressing at the same moment, SHALL leave the poll open once, with the first deadline. Opening in an event that is not live SHALL be refused with a message that polls open only during the broadcast.
- **EARS-3** _(realizes: US-2)_ — THE SYSTEM SHALL allow at most one open poll per event, enforced by the database. WHEN staff open a poll while another of the same event is open, THE SYSTEM SHALL refuse, name the open poll and change nothing.
- **EARS-4** _(realizes: US-2)_ — WHEN staff press «Закрыть», or the deadline comes, or the room is closed (007 EARS-5), THE SYSTEM SHALL close the open poll; closing the room SHALL close the poll in the same transaction. The deadline SHALL hold by the server's time with no browser open and across a restart of the server: from the deadline on, no read SHALL show the poll as open.

**Viewer: see and vote**

- **EARS-5** _(realizes: US-5)_ — WHEN a poll is opened, THE SYSTEM SHALL show it in the room of both storefronts to every viewer without a reload: at once over the live channel, and on entry to a viewer who comes later. The room SHALL show the question, the options, whether one or several answers are allowed, and the time left when there is a limit, counted from the server's time rather than from the clock of the device. WHEN the poll closes, the room SHALL show it as closed with its results; the last closed poll SHALL stay available until the next one opens or the broadcast ends.
- **EARS-6** _(realizes: US-6)_ — WHEN a viewer admitted by the room gate (006 EARS-1) sends a valid choice to a poll, THE SYSTEM SHALL accept it if the request reached the server while the poll was open, even if it is stored a moment after the closing, SHALL store it with the account, and SHALL confirm it only after it is stored. The database SHALL allow one vote per account per poll. The same choice sent again SHALL return the stored vote as success; a different choice SHALL be refused, and the room SHALL show the stored one. The room SHALL say before sending that the answer cannot be changed. An empty choice, several options where one is allowed, or an option of another poll SHALL be refused.
- **EARS-7** _(realizes: US-7)_ — WHEN a vote gets no answer or a temporary failure, THE SYSTEM SHALL keep the choice on the screen, say that the vote was not confirmed and offer «Повторить», without ever showing it as accepted. WHEN the poll has closed meanwhile, THE SYSTEM SHALL read the current poll and show the results, with the viewer's vote if it had been stored, and otherwise say that the poll closed and the vote was not counted.
- **EARS-8** _(realizes: US-8)_ — WHEN a viewer has voted, or the poll is closed, THE SYSTEM SHALL show the results: for every option its percent, and the number of people who voted, with the viewer's own choice marked. A percent SHALL be the share of voters who chose the option, in whole numbers; for several answers the room SHALL say that percents are of voters and may add up to more than 100. While the poll is open and the viewer has not voted, the server's answer to that viewer SHALL carry no results and the room SHALL show none. A poll that nobody answered SHALL say so instead of showing zeros.
- **EARS-9** _(realizes: US-3, US-8)_ — WHILE a poll is open, THE SYSTEM SHALL send the new results to the open rooms over the live channel after votes come in, at most once a second per event, the last of a series of votes always included. A shown number of voters SHALL never go down within one poll.

**Delivery and recovery**

- **EARS-10** _(realizes: US-5, US-7)_ — THE SYSTEM SHALL serve the current poll, with the viewer's own vote and the poll version, as an ordinary read, and the room SHALL make that read on entry, after every reconnection of the live channel, on return to the tab, when the time runs out with no closing message, when a message skips a version, and when the heartbeat answer carries a version newer than the one on the screen; WHILE the live channel is not connected, the room SHALL also read every 30 seconds. Reads that a common cause sets off in many rooms SHALL be spread over a few seconds. An older answer or message SHALL never replace a newer state. With the live channel down, a visible room SHALL show an opened poll within one heartbeat interval at the latest, and voting and results SHALL work. A failed poll read SHALL never affect the player, the chat or the heartbeat.
- **EARS-11** _(realizes: US-9, US-10)_ — THE SYSTEM SHALL show a poll inside the room and never as a modal window over the player, SHALL NOT move the focus or interrupt typing in the chat when a poll opens, updates or closes, and SHALL NOT stop the player or the chat. The whole poll SHALL work from the keyboard. Opening, an accepted or failed vote and closing SHALL be announced politely to assistive technology; the changing numbers SHALL NOT be. On a phone, a viewer who has another tab of the room open SHALL see that a poll is open.

**Staff: results, access, load**

- **EARS-12** _(realizes: US-3, US-4)_ — THE SYSTEM SHALL show staff, on the same place of the event card, for every opened poll the votes and percent of each option, the number of voters and the share of those present who voted; WHILE the poll is open the numbers SHALL be no more than 3 seconds old, and after the broadcast the final ones SHALL stay there. «Those present» SHALL be the participants with an accepted heartbeat while the poll was open, together with the participants who voted; staff accounts SHALL be left out of this share. No screen or answer of this feature SHALL show which account chose what.
- **EARS-13** _(realizes: US-1, US-2, US-6)_ — THE SYSTEM SHALL admit to the poll commands and results of the admin only `platform_admin` and `broadcast_director`, and to the viewer's read and vote only a caller the room gate admits, and SHALL refuse everybody else on the server. Every creation, change, deletion, opening and closing of a poll SHALL append one `audit_ledger` row with the actor, or with the system and the reason for a closing by deadline. A viewer SHALL never receive another person's vote or any account data. Request limits on poll reads and votes SHALL be per account and SHALL NOT be per network address, so that a hospital behind one address can vote.
- **EARS-14** _(realizes: US-11)_ — THE SYSTEM SHALL keep polls switched off in production until a recorded load test has passed on a staging slot with at least 1,000 viewers in one live room, all voting within 10 seconds of the opening: every accepted vote stored once and the final count equal to it; the vote answered within 1 second and the opened poll on the screen within 2 seconds for 95% of viewers; no heartbeat refused or failed because of the poll and 95% of heartbeats answered within 1 second. The same test with the live channel stopped SHALL lose no vote, and every viewer SHALL get the poll within one heartbeat interval. WHILE polls are switched off, the admin SHALL NOT offer them and the server SHALL refuse to open one.

## Invariants

- An event never has two open polls (EARS-3).
- An account never has two votes in one poll, whatever the number of tabs, devices and repeats (EARS-6).
- Every number on every screen can be computed again from the stored votes (EARS-8, EARS-9, EARS-12).
- A poll that has been opened never changes its question, options or kind and never disappears (EARS-1).
- A vote is never shown as accepted before it is stored (EARS-6, EARS-7).
- Nothing about polls is needed for the room to play, chat or count presence (EARS-10, EARS-11).

## Verification

| #    | Type                                                                 | What it proves                                                                                                                                                                                                                                                                                                          |
| ---- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V-1  | Vitest e2e — `apps/api`                                              | Drafts: bounds, order, kind, change and soft deletion; the lock after the first opening; the copy of an event; opening only in a live event, twice, by two people at once, and with another poll open (EARS-1, EARS-2, EARS-3)                                                                                          |
| V-2  | Vitest e2e — `apps/api`                                              | Closing by staff, by the deadline, by the closing room in one transaction; an expired poll reads as closed after a restart with no timer; opening again keeps the votes (EARS-2, EARS-4)                                                                                                                                |
| V-3  | Vitest e2e — `apps/api`                                              | Votes: the gate in each refusal; parallel votes of one account leave one row; the same and a different second vote; a vote received before the deadline and stored after it; invalid choices (EARS-6)                                                                                                                   |
| V-4  | Vitest e2e — `apps/api`                                              | Results: percents for both kinds, no voters, nothing before voting; one publication a second with the last vote included; messages without history; the version in the heartbeat answer; share of those present without staff (EARS-8, EARS-9, EARS-10, EARS-12)                                                        |
| V-5  | Vitest e2e — `apps/api`                                              | The authz matrix rows for each role, a guest, an unregistered doctor and an event that is not live; one audit row per change; no account data in a viewer's answer or message; many accounts behind one address (EARS-13)                                                                                               |
| V-6  | Vitest — `packages/room`                                             | The client's rules on messages and reads: a skipped version, an older answer, the wait of 30 seconds, the spread, the end of time with no message; a failed vote kept and repeated; the chat ignores poll messages and the poll ignores chat (EARS-7, EARS-10)                                                          |
| V-7  | Playwright on a slot — doctor storefront and Academy, with the admin | **Key journey**, run by `stage-suite` on each storefront: staff prepare and open a poll in the admin; a viewer already in the room sees it without a reload, votes, sees the results and finds the vote after a reload; staff see the vote and close the poll (EARS-1, EARS-2, EARS-4, EARS-5, EARS-6, EARS-8, EARS-12) |
| V-8  | Playwright — both storefronts                                        | Late entry: a viewer who enters after the opening sees the poll and votes (EARS-5, EARS-10)                                                                                                                                                                                                                             |
| V-9  | Playwright — both storefronts                                        | Reconnection: a viewer whose network drops before the opening sees the poll after it returns; with the live channel blocked for good, the poll appears within one heartbeat interval and the vote is accepted (EARS-10)                                                                                                 |
| V-10 | Playwright — both storefronts                                        | A vote whose answer is lost: the choice stays, «Повторить» gives one stored vote; the same with the poll closed meanwhile (EARS-7)                                                                                                                                                                                      |
| V-11 | Playwright and axe — both storefronts, 1280 and 390, both themes     | Typing in the chat goes on while a poll opens; keyboard voting; the announcements; no modal window; the sign of an open poll on another tab of the phone room; clean axe runs of every state, admin included (EARS-11)                                                                                                  |
| V-12 | Load test on a staging slot                                          | The two runs of EARS-14 with their thresholds; the report with the commit, the numbers and the slot is linked from the Issue (EARS-14)                                                                                                                                                                                  |

V-7 enters the register of key journeys (`2026-09-08-staging-previews-and-regression-contour-en.md` §6.7), one row per storefront, in the pull request that ships the room part.

## Work-package map

The lead opens the Issues; the order and its reasons: `052-design.md` («Delivery slices»).

| Slice | EARS                             | Work package                                                                                                                                  |
| ----- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | EARS-1, 2, 3, 4, 5, 6, 8, 11, 13 | **Prepare, open and vote** — end to end on both storefronts, results after voting. Needs the owner's Stage-A pick of the look for its screens |
| 2     | EARS-7, 9, 10, 12                | **Live results and recovery** — results building up for viewers and staff, lost connection, failed vote, results after the broadcast          |
| 3     | EARS-14                          | **The load test and switching polls on in production**                                                                                        |
