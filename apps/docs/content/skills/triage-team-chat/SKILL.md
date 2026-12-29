---
title: "triage-team-chat"
description: "Procedural skill (inline), only on the owner's «проверь чат» / «разбери чат» / «дежурь в чате»: triage the team Telegram chat from the private desk — group messages into requests, answer what the lead decides alone, bring wishes to the owner with a product analysis, record every reply."
name: triage-team-chat
mode: inline
---

# triage-team-chat

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** procedural · **Mode:** inline. Design: [team chat desk](../../specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md) §4.2 records, §4.5 triage, §4.6 replies, §4.8 live session, §6 data. Tools and configuration: `tools/team-chat/README.md`.

**When:** the owner gave one of three commands in the current session. The command decides what the session may send:

| Command         | What the session does                                                                              | What it may send to the chat                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| «проверь чат»   | One pass of the Procedure; the owner gets a summary, a proposal on each wish and the draft replies | Nothing, reactions included                                                                                      |
| «разбери чат»   | One pass of the Procedure, the replies still unsent from earlier sessions included                 | Replies and 👀 on what the lead decides alone; on a wish, before the owner's decision only a clarifying question |
| «дежурь в чате» | The same as «разбери чат», repeated while the session is open (Live session)                       | The same as «разбери чат»                                                                                        |

- **No command in this session — the chat is not touched:** no pull, triage, reply or reaction. The counts in `pnpm bootstrap`, a handoff's "next step" and a command given in an earlier session are not commands.
- Unclear wording means the read-only «проверь чат».
- A direct command works at once, whatever else is planned or unfinished.
- The done reply (design §4.7) and the forward of the channel post (design §5.5) are jobs and need no command.
- Two desk records need no command either, because they send nothing: the owner's decision on a wish, with its reply as `## Draft reply`, and the `## Done reply` of a merged PR.

## Data rules (design §6) — before anything else

- **ds-platform is public.** Chat content (message text, colleagues' names, attachments) never enters a ds-platform Issue, PR, commit, comment or log. It lives only in Telegram, in the private desk `doctor-school/ds-team-desk` and in the session scratchpad.
- A ds-platform Issue opened from a request is written in product words. It never quotes a colleague and never names a person; it links back only as `Source: team chat request (private desk) #<desk N>`.
- Reply text files and fetched attachments go to the session scratchpad; the tools refuse a folder inside a git working tree.
- Screenshots in a reply come from a stand or a stage slot with golden data, never production: no real doctor in a picture. One command takes one (a small target gets a red frame, `--close-up` takes the block alone; details: `tools/public-notes/README.md` → Annotated shots); look at the image before sending it:
  `pnpm public-shot --slug <slug> --site academy|doctor|admin --path </route> --target "<css of the block>" [--caption "<≤40 characters>"] --at main --out <scratchpad>/shots`

## Desk records (design §4.2)

- **Day log** `log: YYYY-MM-DD` (label `log`): one comment per chat message or edit, header line `tg:<chat>:<message>[@<edit>] · …`. The `eyes` reaction of the lead's account on a comment marks it triaged.
- **Request** `request: <the need in our words>`: one Issue per thing a colleague actually asked; its body quotes (links) the log comments it groups. Exactly one state label at a time.

| Move                           | When                                                        | Label / state change                                                                                        |
| ------------------------------ | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| open                           | a new ask found in the log                                  | create with `triage`                                                                                        |
| `triage` → `answered`          | reply sent: question, or already done/queued                | `--remove-label triage --add-label answered`, close (completed)                                             |
| `triage` → `proposal`          | a wish: needs the owner                                     | `--remove-label triage --add-label proposal`                                                                |
| `triage` → `in-work`           | a proven defect: a `do-hotfix-pr` Issue opened              | swap label; body line `ds-platform: #N`                                                                     |
| `proposal` → `declined`        | the owner said no                                           | swap label; close (not planned) once the reply with the reason is sent                                      |
| `proposal` → `accepted`        | the owner said yes                                          | swap label; open a `track:requests` ds-platform Issue or take the existing one; body line `ds-platform: #N` |
| `accepted` → `in-work`         | the ds-platform Issue is being built                        | swap label                                                                                                  |
| `in-work` → `awaiting-release` | its PR merged, the lead wrote the done reply, no draft left | swap label; body section `## Done reply` (text + `.github/ui-evidence/<PR>/` paths)                         |
| closed                         | the desk job sent the done reply once live (design §4.7)    | closed by the job — never by hand                                                                           |

**`## Done reply`** (what the desk job sends once the change is live, design §4.7): the reply text in the colleague's words, «ты», plain text; a line that is only a `.github/ui-evidence/<PR>/<file>.png|jpg` path (a list item or in backticks is fine) is a screenshot of that PR, read at its merge commit. The job replies in the thread of the request's first `sent:reply`, else of the first `tg:<chat>:<id>` key quoted in the body, so a request the lead never answered quotes the log header of the original ask. It checks every merged PR that closes the `ds-platform: #N` Issue; the request waits until all of them are live.

**`## Draft reply`** (replies that wait for a sending command): the last section of the request body, one entry per reply: `to: <message_id>`, the text, and the `public-shot` command of each screenshot, because scratchpad files do not outlive the session. Labels follow the work, not the reply; a request with a draft stays open. Before `awaiting-release`, where the job closes the request, clear the section: the done reply replaces a draft about the same work («взяли, чиним»); a draft about anything else moves to its own `triage` request.

All label edits run against the desk: `gh issue edit <N> -R doctor-school/ds-team-desk …`.

## Procedure

The steps are the same for every command; only the sending in step 4 differs.

1. **Pull.** `pnpm team-chat:pull` (from the main tree). Read the open `log` Issues; work on the comments without your `eyes`.
2. **Group.** For each new message decide which request it belongs to: an existing open request (add the comment link to its body and correct its draft, if any) or a new one. A follow-up to an `awaiting-release` request is always a new one. Several messages about one need are one request; one message with two needs is two.
3. **Classify and act** by kind, whatever the command; only replies and reactions go through step 4:

   | Kind                                                                                 | Lead's action                                                                                                                            | Who decides |
   | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
   | Question («как сделать…», «где…»)                                                    | Answer in the thread: steps in plain words, screenshots from a stand or stage slot with golden data, never production, no internal names | lead        |
   | Defect (breaks a cited clause of approved behaviour)                                 | `team-chat:react --emoji 👀` + reply «взяли, чиним»; a `do-hotfix-pr` Issue in product words; done reply once live                       | lead        |
   | Wish (any other request to change how the product behaves, even one worded as a bug) | Label `proposal`; product analysis (below), then one reasoned proposal to the owner                                                      | owner       |
   | Already done / already queued                                                        | Answer with how it works or where it stands                                                                                              | lead        |
   | Not a request                                                                        | Mark triaged, no reply                                                                                                                   | lead        |

   What proves a defect: `analyze-product-request` → Rules. Write the clause into the request before the 👀 and the reply.

   Already queued = accepted by the owner: a track-queue item, an approved spec or a recorded owner decision; an open Issue alone is not a promise.

4. **Send or draft.**
   - «проверь чат»: send nothing; save each reply as `## Draft reply`.
   - «разбери чат», «дежурь в чате»: answer every open request that is in `triage` or has a `## Draft reply`, whatever its label, not only those with new messages:
     `gh issue list -R doctor-school/ds-team-desk --state open --limit 1000 --json number,title,labels,body --jq '.[] | select(any(.labels[]; .name == "triage") or (.body | contains("## Draft reply")))'`
     Check an old draft against the thread and the product as they are now; save a correction in the section before sending. After sending, remove the entry (the `sent:reply` comment keeps the text); if a `sent:reply` already carries the answer, do not send again, only remove the entry and finish the label move. Before the owner's decision a wish gets only a clarifying question, never an answer.
5. **Mark triaged.** Put `eyes` on every log comment you handled, request or not, whether its reply was sent or drafted; this private mark is not a chat reaction: `gh api -X POST repos/doctor-school/ds-team-desk/issues/comments/<comment id>/reactions -f content=eyes`.
6. **Close finished day logs.** A day log whose day is before yesterday (UTC) and whose every comment carries your `eyes` is closed: `gh issue close <N> -R doctor-school/ds-team-desk`. Nothing more can arrive in it (Telegram keeps an update 24 hours), and the bootstrap count reads open logs only. `log: history` closes the same way after its one-pass triage.

## Product analysis of a wish

Run [`analyze-product-request`](../analyze-product-request/SKILL.md) on each wish. Its record is the `## Analysis` section of the desk request, after the quoted log comments and before `## Draft reply`.

The owner's answer moves the request to `accepted` (a `track:requests` ds-platform Issue, or the planned one that covers it, which keeps its own track; the owner sets its place in the queue) or to `declined`, at once and in any session. Either way the colleague gets a reply in the thread saying what will happen and why. With no sending command, or once its pass has ended, that reply is saved as `## Draft reply` for the next one.

## Replies and reactions (design §4.6)

Only under «разбери чат» or «дежурь в чате» (When).

- Write the reply to a scratchpad file, then `pnpm team-chat:reply --request <desk N> --to <message_id> --text-file <file> [--photo <png> …]`. Check the plan first with `--dry-run`. The bot replies in the thread and records a `sent:reply` comment on the request.
- **Voice:** «ты», as the team does; plain words, steps a colleague can follow, no internal names (no Issue numbers, PR numbers, module or tool names).
- Reactions: `pnpm team-chat:react --to <message_id> --emoji 👀` — taken into triage; 👌 — done and live (the done-reply job sets it). One reaction per message: a new one replaces the old.
- The bot posts only to the team chat and the public channel; the tools refuse any other chat.

## Live session (design §4.8)

On «дежурь в чате», run a self-paced `/loop` over:

1. `pnpm team-chat:pull`;
2. triage of the new log comments (Procedure 2–6);
3. sending what the lead decides alone (questions, defects, already done);
4. bringing requests that need the owner into the chat, each with its product analysis.

## Session report

The report to the owner (`report-task-outcome`) lists every reply the bot sent this session: request, kind, one line of what was said; every draft still waiting, with its text and the command that sends it («разбери чат»); and the requests now in `proposal` awaiting the owner. It goes in the chat with the owner, never into ds-platform.
