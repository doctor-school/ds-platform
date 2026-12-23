---
title: "Feature 052 — Polls in the broadcast room (PRD)"
description: "Product requirements for polls in the live room of both storefronts: staff prepare a poll, open and close it during the broadcast; every viewer sees it without a reload, votes once and watches the results build up; staff keep the results."
slug: 052-room-polls-product
status: Draft
surface: user-facing
storefronts: both
lang: en
---

> **EN (this)** · **RU:** [`052-product-ru.md`](./052-product-ru.md)
>
> Source: Issue [#4995](https://github.com/doctor-school/ds-platform/issues/4995); requirement REQ-139. Requirements: [`052-requirements-en.md`](./052-requirements-en.md).
>
> The owner's decision of 2026-12-23 is that polls go straight into work, without a separate discussion. The rules below are the technical lead's decisions under that word.

# 052 — Polls in the broadcast room (PRD)

## Feature summary

The team runs a poll in almost every broadcast. The old platform has polls; the room of the new one does not.

Feature 052 adds them to the live room of the doctor site and the Academy. Staff prepare questions in the event card, open one during the broadcast and close it, or let the time run out. A viewer sees the poll beside the broadcast, votes once and watches the results build up.

**What the old platform teaches.** Its records hold 436 polls in 175 broadcasts, usually two in a broadcast, each with about four options and three minutes to answer. Some doctors were in the broadcast and could not vote. Two causes are known: the page did not learn about a new poll until it was reloaded, and the player's full screen covered it. Some votes were counted twice. The new polls are built around these failures: a viewer never needs to reload the page, and a vote is counted exactly once.

## User stories

**Staff**

- **US-1** — As a **broadcast director**, I prepare polls before the broadcast or while it runs, so that I do not type a question on air.
- **US-2** — As a **broadcast director**, I open a poll with one button and close it with one button, or let it close by itself, so that it fits the lecture.
- **US-3** — As a **broadcast director**, I watch the results while people vote, so that I can tell the lecturer what the audience thinks.
- **US-4** — As a **member of staff**, I find the results in the event card after the broadcast.

**Viewer**

- **US-5** — As a **viewer in the room**, I see an opened poll without reloading the page, even if I came late or my connection dropped for a while.
- **US-6** — As a **viewer**, I vote once and know that my vote was counted.
- **US-7** — As a **viewer with a bad connection**, I am told when my vote did not get through and repeat it without choosing again.
- **US-8** — As a **viewer who has voted**, I watch how my colleagues answered.
- **US-9** — As a **viewer who is watching or writing in the chat**, I am not interrupted by a poll.
- **US-10** — As a **viewer on a phone, or one who uses a keyboard or a screen reader**, I can do all of this just as well.

**Team**

- **US-11** — As the **team that runs the broadcast**, we know before the first real poll that a full room can vote at once.

## Flows

**Staff prepare and run a poll (US-1, US-2, US-3, US-4)**

1. In the event card staff add a poll: a question, 2 to 10 options, one answer or several. It is a draft and can be changed or deleted.
2. During the broadcast staff press «Открыть». They may choose how long the poll stays open; without a choice it is 3 minutes. «Без ограничения» keeps it open until staff close it.
3. Only one poll is open at a time. If another is open, the card says which one.
4. Staff watch the votes, the percents, the number of voters and the share of those present.
5. The poll closes by the button, by its time, or together with the room. Staff can open it again to give more time; the votes stay.
6. An opened poll can no longer be changed or deleted. Its results stay in the event card.

**A viewer votes (US-5, US-6, US-8, US-9)**

1. The poll appears in the room beside the broadcast. The video goes on, and what the viewer is typing in the chat stays as it is.
2. The viewer reads the question, sees the time left and that the answer cannot be changed, chooses and votes.
3. The results appear with the viewer's own choice marked, and grow as others vote.
4. Someone who has not voted sees the question without results, so that others' answers do not steer theirs. After the closing everybody sees the results.
5. The last poll with its results stays available until the next one opens or the broadcast ends.

**Something goes wrong (US-5, US-7)**

1. The connection drops and returns: the room catches up by itself and shows the current poll.
2. The vote does not get through: the choice stays, the room says that the vote was not confirmed and offers «Повторить». Repeating never counts the vote twice.
3. The poll closed meanwhile: the room says so and shows the results.
4. The viewer watches in the player's own full screen: the site cannot draw over it. The poll waits and is there on return.

## Product acceptance criteria

- [ ] Every viewer in the room sees an opened poll without reloading the page, on both sites, including one who came later or lost the connection (US-5).
- [ ] A vote is counted once and is there after a reload; a vote that did not get through is shown as such and can be repeated (US-6, US-7).
- [ ] The results build up in front of those who voted, and never appear to someone who has not voted while the poll is open (US-8).
- [ ] A poll never covers the player with a window and never interrupts typing in the chat (US-9).
- [ ] The whole poll works on a phone, from the keyboard and with a screen reader (US-10).
- [ ] Staff prepare, open and close a poll without help from a developer and see its results after the broadcast (US-1…US-4).
- [ ] A full room voting at once was tested before the first real poll (US-11).

## Out of scope

Questions to the lecturer, chat history and presence check-ins ([#4577](https://github.com/doctor-school/ds-platform/issues/4577)); polls on the event page and the marking of advertising ([#1781](https://github.com/doctor-school/ds-platform/issues/1781)). Not decided: an export of who answered what, the chart on air, reports to sponsors, points for voting, the old platform's polls, right answers, images and free-text answers.

## Open questions

- **The look of the poll.** Its place in the room on desktop and phone and the form of the chart are the owner's pick on a canvas, before the screens are built.
- **The number of voters in events that hide the number of participants.** Viewers see how many people voted. In an event where «Показывать зрителям число участников» is off, that number gives an idea of the audience. The first version shows it everywhere.
