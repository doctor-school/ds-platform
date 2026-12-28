---
title: "052 — Polls in the broadcast room (Requirements)"
description: "Requirements for polls in the live room of both storefronts: staff prepare a poll in the event card, open and close it during the broadcast; every viewer in the room sees it without a reload, votes once, and watches the results build up; staff keep the results. The server owns the state and the count, and polls work with the live channel down."
slug: 052-room-polls
status: In dev
issues: [5025, 5026, 5027, 5028]
surface: user-facing
storefronts: both
tracker: https://github.com/doctor-school/ds-platform/issues/4995
parent_issue: https://github.com/doctor-school/ds-platform/issues/4995
prior_decisions:
  - "Owner, 2026-12-23 (#4995) — polls go straight into work, without a separate discovery"
  - "Lead, 2026-12-23 (#4995) — the product rules of this spec, LD-1…LD-11"
  - "ADR-0001 §2 — every endpoint has a row in the endpoint-authz matrix; the room gate is a policy check"
  - "ADR-0002 §3 — REST with Zod contracts in `packages/schemas`; `Idempotency-Key` on every mutation; design §5.7 — without Centrifugo the client polls every 30 seconds"
  - "ADR-0003 — no row is physically deleted; soft deletion by `record_status` and `deleted_at`; restrictive foreign keys; the audit ledger"
  - "ADR-0004 — Next.js storefronts and admin; ADR-0013 — screens from `@ds/design-system`, one owner package per capability"
  - "ADR-0006 §4 — triplet layout, flat EARS numbering; ADR-0014 §2 — `realizes:` trace to the PRD"
  - "006 EARS-1, EARS-3, EARS-4, EARS-5, EARS-7, EARS-19 — the room gate, the live channel, the heartbeat, the presence rule, the closing of the room, the hidden participant count, which here hides the number of voters"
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
- After voting the viewer watches the results build up; staff see them with the numbers of votes and keep them after the broadcast.
- Every result shown is computed from the votes stored.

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
- Not decided: import of the old platform's polls and answers (they stay in the raw layer); an export of answers per person (the votes are stored with the account, so it can be added without losing data); the chart on air, inside the video; reports to a sponsor; points for voting (feature 025); right answers, images, free-text answers, a poll shared by several events.

## Constraints

- **The provider's full-screen mode covers the page.** When a viewer opens the player's own full screen, the provider draws over everything and the platform cannot show anything on top. The poll waits and is there on return, while it is open or until the next one opens. No text promises more.
- **The live channel is shared with the chat and keeps only 100 messages.** Polls never take a place in that history and never rely on it.
- **A vote is not anonymous.** It is stored with the account. No text tells viewers that it is.
- **The look is the owner's pick** ([#5026](https://github.com/doctor-school/ds-platform/issues/5026), 2026-12-24): a tab of the room on desktop and phone, and a bar under each option for the results. The canvases are `design-source/unit-room-poll.dc.html` and `unit-room-frame.dc.html`. This spec fixes behaviour, not the look.
- Every green `main` ships itself to production. Polls therefore stay switched off in production until the load test of EARS-14 has passed.

## Prior decisions

The owner's decision is that polls need no separate discussion. The rules below are the technical lead's decisions under that word.

- **LD-1.** A poll belongs to one event: a question, 2–10 options in the order staff gave them, one answer (the default) or several.
- **LD-2.** Draft, open, closed. At most one poll of an event is open. A closed poll may be opened again and keeps its votes; this is also how staff give more time.
- **LD-3.** The server closes a poll at its deadline: 3 minutes by default, another duration, or no limit.
- **LD-4.** One vote per account per poll, final. The viewer is told so before sending.
- **LD-5.** Counts are always computed from stored votes.
- **LD-6.** A viewer sees results after voting or after the closing, so that others' answers do not steer theirs. The room keeps this rule; the percents may reach a browser earlier over the common channel.
- **LD-7.** The live channel is a hint; the truth is a read from the server.
- **LD-8.** The poll never covers the player as a modal window and never takes the focus.
- **LD-9.** Staff see results per option, never who chose what. Their numbers are on the admin screen only.
- **LD-10.** The first real poll comes after a load test in which every viewer votes at once.
- **LD-11.** Where an event hides its number of participants (006 EARS-19), viewers get percents only, because the number of voters gives an idea of the audience. The times of the live results do not tell it either.

What the ADRs and live specs settle:

- **ADR-0002, ADR-0003** — every write carries an `Idempotency-Key`; a deleted draft is retired, its row stays.
- **049 EARS-7** — the director's reach is a closed list, so this spec amends it (049 → «Amendment — 2026-12-23 — polls»).
- **007 EARS-22** — the list of what a copy carries is closed too; it gains the polls, as drafts without votes.

## Event Model

**Commands** — `CreatePoll`, `UpdatePoll`, `DeletePoll` (draft only), `OpenPoll` (also opens a closed poll again), `ClosePoll`, `CastVote`.

**Events** — `PollCreated`, `PollUpdated`, `PollDeleted`, `PollOpened`, `PollClosed` (by staff, by deadline, by the end of the event), `VoteCast`.

**Read models** — `CurrentPoll` for a viewer: the poll, its state and deadline, the server time, the viewer's own vote, the results when the viewer may see them with the time they were computed, the poll version. `EventPolls` for staff: all polls of the event with their results.

**Policies** — «the server decides whether a poll is open»; «one open poll per event»; «one vote per account»; «the end of the event closes its poll»; «a known own vote never disappears»; «the count is the stored votes»; «a message on the channel is a hint, a read is the truth».

**Poll version** — a number per event that grows with every opening and closing and never goes back. A client that sees a number newer than its own knows that its screen is out of date.

## EARS requirements

**Staff: prepare and run**

- **EARS-1** _(realizes: US-1)_ — WHILE an event of the platform is in draft, published or live, THE SYSTEM SHALL let staff create a poll in the event card, with a question, 2 to 10 different options in the order staff set, and the kind «Один ответ» (the default) or «Несколько ответов», and SHALL keep it as a draft that staff can change or delete; an invalid poll SHALL be refused with the reason at the field. From the first opening the question, the options, their order and the kind SHALL be locked, and the poll SHALL NOT be deletable. WHEN an event is copied (007 EARS-22), THE SYSTEM SHALL copy its polls as drafts, without votes, states or deadlines.
- **EARS-2** _(realizes: US-2)_ — WHEN staff press «Открыть» at a draft or a closed poll of a live event, THE SYSTEM SHALL open it for the chosen duration, 3 minutes unless staff choose another or «Без ограничения», counted from the server's time of opening; a poll opened again SHALL keep its votes and get a new deadline. A repeated press, or a second member of staff pressing at the same moment, SHALL leave the poll open once, with the first deadline. Opening in an event that is not live SHALL be refused with a message that polls open only during the broadcast.
- **EARS-3** _(realizes: US-2)_ — THE SYSTEM SHALL allow at most one open poll per event, enforced by the database. WHEN staff open a poll while another of the same event is open, THE SYSTEM SHALL refuse, name the open poll and change nothing.
- **EARS-4** _(realizes: US-2)_ — WHEN staff press «Закрыть», or the deadline comes, or the event leaves «live» by any command (007 EARS-5), THE SYSTEM SHALL close the open poll; the end of the event SHALL close the poll in the same transaction. Closing a closed poll SHALL succeed and change nothing; a poll whose deadline has passed SHALL be recorded as closed by the deadline, whoever closes it later. The deadline SHALL hold by the server's time with no browser open and across a restart of the server: from the deadline on, no read SHALL show the poll as open.

**Viewer: see and vote**

- **EARS-5** _(realizes: US-5)_ — WHEN a poll is opened, THE SYSTEM SHALL show it in the room of both storefronts to every viewer without a reload: at once over the live channel, and on entry to a viewer who comes later. The room SHALL show the question, the options, whether one or several answers are allowed, and the time left when there is a limit, counted from the server's time rather than from the clock of the device. WHEN the poll closes, the room SHALL show it as closed with its results; the last closed poll SHALL stay available until the next one opens or the broadcast ends. WHEN the broadcast ends, the poll SHALL leave the room with the end card (006 EARS-7), and the server SHALL serve no poll read.
- **EARS-6** _(realizes: US-6)_ — WHEN a signed-in viewer registered for the event sends a valid choice to a poll, THE SYSTEM SHALL store it with the account and SHALL confirm it only after it is stored. A vote that reached the server before the deadline SHALL count even if it is stored a moment after; a closing by staff or by the end of the event SHALL refuse every vote that has not begun to be stored before it, with the answer that the poll is closed. The database SHALL allow one vote per account per poll. The same choice sent again SHALL return the stored vote as success, after the poll or the broadcast has ended too; a different choice SHALL be refused, and the room SHALL show the stored one. Once the room knows the viewer's vote in a poll, no message and no read SHALL remove it. The room SHALL say before sending that the answer cannot be changed. An empty choice, several options where one is allowed, or an option of another poll SHALL be refused.
- **EARS-7** _(realizes: US-7)_ — WHEN a vote gets no answer or a temporary failure, THE SYSTEM SHALL keep the choice on the screen, say that the vote was not confirmed and offer «Повторить» with the same choice, without ever showing it as accepted. WHEN the poll closes or the broadcast ends with a vote not confirmed, the room SHALL repeat it once by itself and say «Голос принят» if it is stored, and otherwise «Опрос закрыт, голос не принят» or «Эфир завершён, голос не принят»; without an answer to that repeat the vote SHALL stay not confirmed. WHERE the next poll is on the screen already, the room SHALL still repeat the vote of the earlier one, and SHALL neither show nor speak its outcome while that next poll is there.
- **EARS-8** _(realizes: US-8)_ — WHEN a viewer has voted, or the poll is closed, THE SYSTEM SHALL show the results: the percent of every option, with the viewer's own choice marked. A percent SHALL be the share of voters who chose the option, in whole numbers; for several answers the room SHALL say that percents are of voters and may add up to more than 100. WHERE the event shows viewers its number of participants (006 EARS-19), the results SHALL also give the number of people who voted; WHERE it does not, no answer and no message to a viewer SHALL carry that number, and a change of the setting SHALL take effect with the next answer or message. Viewers SHALL NOT get the votes per option in either case. While the poll is open and the viewer has not voted, the server's answer to that viewer SHALL carry no results and the room SHALL show none. A closed poll that nobody answered SHALL say «Ответов нет» instead of showing zeros.
- **EARS-9** _(realizes: US-8)_ — WHILE a poll is open in an event that shows its number of participants (006 EARS-19), THE SYSTEM SHALL send the new results to the open rooms over the live channel after votes come in, at most once a second per event, the last of a series of votes always included. WHERE the event hides that number, THE SYSTEM SHALL send the results every 5 seconds while the poll is open, whether votes came or not, SHALL send nothing because of a vote, and SHALL send the results once more after every closing, whether a late vote came or not, unless the event has ended; a restart of the server SHALL NOT end this rhythm. The setting SHALL be read at each message.

**Delivery and recovery**

- **EARS-10** _(realizes: US-5, US-7)_ — THE SYSTEM SHALL serve the current poll, with the viewer's own vote and the poll version, as an ordinary read, and the room SHALL make that read on entry, at the first subscription of the live channel, after every reconnection of the live channel, on return to the tab, when the time runs out with no closing message, when a message skips a version, when a message closes a poll or opens it again and the room knows no own vote in it, and when the heartbeat answer carries a version newer than the one on the screen; WHILE the live channel is not connected, the room SHALL also read every 30 seconds. Reads that a common cause sets off in many rooms SHALL be spread over a few seconds. An older state SHALL never replace a newer one, by the poll version; older results SHALL never replace newer ones, by the time the server computed them. Neither SHALL reveal how many people voted. With the live channel down, a visible room SHALL show an opened poll within one heartbeat interval at the latest, and voting and results SHALL work. A failed poll read SHALL never affect the player, the chat or the heartbeat.
- **EARS-11** _(realizes: US-9, US-10)_ — THE SYSTEM SHALL show a poll inside the room and never as a modal window over the player, SHALL NOT move the focus or interrupt typing in the chat when a poll opens, updates or closes, and SHALL NOT stop the player or the chat. The whole poll SHALL work from the keyboard. Opening, an accepted or failed vote and closing SHALL be announced politely to assistive technology; the changing numbers SHALL NOT be. On a phone, a viewer who has another tab of the room open SHALL see that a poll is open.

**Staff: results, access, load**

- **EARS-12** _(realizes: US-3, US-4)_ — THE SYSTEM SHALL show staff, on the same place of the event card, for every opened poll the votes and percent of each option and the number of voters, whatever the event shows its viewers; WHILE a poll is open the card SHALL read them again every 3 seconds, and once more after it closes, and after the broadcast the final ones SHALL stay there. These numbers SHALL go over no channel. No screen or answer of this feature SHALL show which account chose what.
- **EARS-13** _(realizes: US-1, US-2, US-6)_ — THE SYSTEM SHALL admit to the poll commands and results of the admin only `platform_admin` and `broadcast_director`, to the viewer's read only a caller the room gate admits (006 EARS-1), to the vote only a signed-in viewer registered for the event, and SHALL refuse everybody else on the server. Every creation, change, deletion, opening and closing of a poll SHALL append one `audit_ledger` event with the actor; a closing by deadline SHALL name the system and the reason, whoever's request met the expired poll. A viewer SHALL never receive another person's vote or any account data. Request limits on poll reads and votes SHALL be per account and SHALL NOT be per network address, so that a hospital behind one address can vote.
- **EARS-14** _(realizes: US-11)_ — THE SYSTEM SHALL keep polls switched off in production until a recorded load test has passed on a staging slot with at least 1,000 viewers in one live room, all voting within 10 seconds of the opening: every accepted vote stored once and the final count staff see equal to it; the vote answered within 1 second and the opened poll on the screen within 2 seconds for 95% of viewers; no heartbeat refused or failed because of the poll and 95% of heartbeats answered within 1 second. The same test with the live channel stopped SHALL lose no vote, and every viewer SHALL get the poll within one heartbeat interval. WHILE polls are switched off, the admin SHALL NOT offer them and the server SHALL refuse to open one.

## Invariants

- Every number on every screen can be computed again from the stored votes (EARS-8, EARS-9, EARS-12).
- In an event that hides its number of participants, nothing sent to a viewer tells how many voted, neither by what it says nor by when it comes (EARS-8, EARS-9, EARS-10). Two exceptions are accepted. «Ответов нет» on a closed poll tells that the number is zero. And the percents are exact, so they give a lower bound in a room of any size (33% needs at least three voters, 1% at least 67), and with very few voters they narrow the number down: the first result tells that somebody voted, and whoever follows the percents from one answer or message to the next can sometimes count the voters of a small room.
- A vote is never shown as accepted before it is stored, and once shown never disappears (EARS-6, EARS-7).
- Nothing about polls is needed for the room to play, chat or count presence (EARS-10, EARS-11).

## Verification

| #    | Type                                                                 | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V-1  | Vitest e2e — `apps/api`                                              | Drafts: bounds, order, kind, change and soft deletion; the lock after the first opening; the copy of an event; opening only in a live event, twice, by two people at once, and with another poll open (EARS-1, EARS-2, EARS-3)                                                                                                                                                                                                                                                                                      |
| V-2  | Vitest e2e — `apps/api`                                              | Closing by staff, by the deadline, and in one transaction with the end of the event through each of its two commands; closing twice; an expired poll reads as closed after a restart with no timer, and stays closed by the deadline when the event ends; opening again keeps the votes; staff results of an ended event (EARS-2, EARS-4, EARS-12)                                                                                                                                                                  |
| V-3  | Vitest e2e — `apps/api`                                              | Votes: the gate in each refusal; parallel votes of one account leave one row; the same and a different second vote, the same one also after the event ended; a vote received before the deadline and stored after it; a vote against a closing by staff and by the end of the event, in both orders; invalid choices (EARS-6)                                                                                                                                                                                       |
| V-4  | Vitest e2e — `apps/api`                                              | With the number of participants shown, one publication a second with the last vote included; with it hidden, the same messages at the same times for no vote, one and several, one message after every closing, a switch of the setting in both directions, a restart; messages without history; the version in the heartbeat answer, unchanged by votes (EARS-9, EARS-10)                                                                                                                                          |
| V-5  | Vitest e2e — `apps/api`                                              | Results: percents for both kinds, no voters, nothing before voting; with the number of participants hidden, no number of voters in the read, the vote's `200` and `409` and every message, a repeat under the same key after the setting changed included; no account data. The authz matrix rows for each role, a guest, an unregistered doctor and an event that is not live; one audit event per change, by the system for a deadline met in a viewer's read; many accounts behind one address (EARS-8, EARS-13) |
| V-6  | Vitest — `packages/room`                                             | The client's rules on messages and reads: a skipped version, an older state, older results, the wait of 30 seconds, the spread, the end of time with no message; the own vote kept through a read that started before it, an opening again and a closing, and read when a message opens again or closes a poll without it; an unconfirmed vote kept, repeated, and repeated once at the end; the chat ignores poll messages and the poll ignores chat (EARS-6, EARS-7, EARS-10)                                     |
| V-7  | Playwright on a slot — doctor storefront and Academy, with the admin | **Key journey**, run by `stage-suite` on each storefront: staff prepare and open a poll in the admin; a viewer already in the room sees it without a reload, votes, sees the results and finds the vote after a reload; staff see the vote, close the poll and the room, and find the results in the card of the ended event (EARS-1, EARS-2, EARS-4, EARS-5, EARS-6, EARS-8, EARS-12)                                                                                                                              |
| V-8  | Playwright — both storefronts                                        | Late entry: a viewer who enters after the opening sees the poll and votes (EARS-5)                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| V-9  | Playwright — both storefronts                                        | Reconnection: a viewer whose network drops before the opening sees the poll after it returns; with the live channel blocked for good, the poll appears within one heartbeat interval and the vote is accepted (EARS-10)                                                                                                                                                                                                                                                                                             |
| V-10 | Playwright — both storefronts                                        | A vote whose answer is lost: the choice stays, «Повторить» gives one stored vote; the same with the poll closed or the broadcast ended meanwhile, for a stored and for a lost vote (EARS-7)                                                                                                                                                                                                                                                                                                                         |
| V-11 | Playwright and axe — both storefronts, 1280 and 390, both themes     | Typing in the chat goes on while a poll opens; keyboard voting; the announcements; no modal window; the sign of an open poll on another tab of the phone room; clean axe runs of every state, admin included (EARS-11)                                                                                                                                                                                                                                                                                              |
| V-12 | Load test on a staging slot                                          | The two runs of EARS-14 with their thresholds; the report with the commit, the numbers and the slot is linked from the Issue (EARS-14)                                                                                                                                                                                                                                                                                                                                                                              |

V-7 enters the register of key journeys (`2026-09-08-staging-previews-and-regression-contour-en.md` §6.7), one row per storefront, in the pull request that ships the room part.

## Work-package map

The order and its reasons: `052-design.md` («Delivery slices»).

| Slice | EARS                            | Work package                                                                                |
| ----- | ------------------------------- | ------------------------------------------------------------------------------------------- |
| 1     | EARS-1, 2, 3, 4, 12, 13 (staff) | **Staff prepare and run polls** — the event card with its results, and everything behind it |
| 2     | EARS-5, 6, 8, 11, 13 (viewers)  | **The poll in the room** — seen, answered and shown with results on both storefronts        |
| 3     | EARS-7, 9, 10                   | **Live results and recovery** — results building up, lost connection, unconfirmed vote      |
| 4     | EARS-14                         | **The load test and switching polls on in production**                                      |
