---
title: "triage-team-chat"
description: "Procedural skill (inline): triage the team Telegram chat from the private desk — group messages into requests, answer what the lead decides alone, bring wishes to the owner with a product analysis, record every reply."
name: triage-team-chat
mode: inline
---

# triage-team-chat

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** procedural · **Mode:** inline. Design: [team chat desk](../../specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md) §4.2 records, §4.5 triage, §4.6 replies, §4.8 live session, §6 data. Tools and configuration: `tools/team-chat/README.md`.

**When:** `pnpm bootstrap` prints `## Team chat` with untriaged messages or `awaiting-release` requests, or the owner leaves the session to watch the chat.

## Data rules (design §6) — before anything else

- **ds-platform is public.** Chat content (message text, colleagues' names, attachments) never enters a ds-platform Issue, PR, commit, comment or log. It lives only in Telegram, in the private desk `doctor-school/ds-team-desk` and in the session scratchpad.
- A ds-platform Issue opened from a request is written in product words. It never quotes a colleague and never names a person; it links back only as `Source: team chat request (private desk) #<desk N>`.
- Reply text files and fetched attachments go to the session scratchpad; the tools refuse a folder inside a git working tree.
- Screenshots in a reply come from a stand or a stage slot with golden data, never production: no real doctor in a picture. One command takes a highlighted one (details: `tools/public-notes/README.md` → Annotated shots); look at the image before sending it:
  `pnpm public-shot --slug <slug> --site academy|doctor|admin --path </route> --target "<css of the block>" --caption "<≤40 characters>" --at main --out <scratchpad>/shots`

## Desk records (design §4.2)

- **Day log** `log: YYYY-MM-DD` (label `log`): one comment per chat message or edit, header line `tg:<chat>:<message>[@<edit>] · …`. The `eyes` reaction of the lead's account on a comment marks it triaged.
- **Request** `request: <the need in our words>`: one Issue per thing a colleague actually asked; its body quotes (links) the log comments it groups. Exactly one state label at a time.

| Move                           | When                                                     | Label / state change                                                                |
| ------------------------------ | -------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| open                           | a new ask found in the log                               | create with `triage`                                                                |
| `triage` → `answered`          | question, already done/queued, or defect answered        | `--remove-label triage --add-label answered`, close (completed)                     |
| `triage` → `proposal`          | a wish: needs the owner                                  | `--remove-label triage --add-label proposal`                                        |
| `proposal` → `declined`        | the owner said no; reply sent with the reason            | swap label, close (not planned)                                                     |
| `proposal` → `accepted`        | the owner said yes; reply sent saying what happens       | swap label; open the ds-platform Issue in its track                                 |
| `accepted` → `in-work`         | the ds-platform Issue is being built                     | swap label; body line `ds-platform: #N`                                             |
| `in-work` → `awaiting-release` | its PR merged and the lead wrote the done reply          | swap label; body section `## Done reply` (text + `.github/ui-evidence/<PR>/` paths) |
| closed                         | the desk job sent the done reply once live (design §4.7) | closed by the job — never by hand                                                   |

**`## Done reply`** (what the desk job sends once the change is live, design §4.7): the reply text in the colleague's words, «ты», plain text; a line that is only a `.github/ui-evidence/<PR>/<file>.png|jpg` path (a list item or in backticks is fine) is a screenshot of that PR, read at its merge commit. The job replies in the thread of the request's first `sent:reply`, else of the first `tg:<chat>:<id>` key quoted in the body, so a request the lead never answered quotes the log header of the original ask. It checks every merged PR that closes the `ds-platform: #N` Issue; the request waits until all of them are live.

A defect takes the same path as an accepted wish without the owner step: `triage` → `in-work` (a `do-hotfix-pr` Issue) → `awaiting-release`.

All label edits run against the desk: `gh issue edit <N> -R doctor-school/ds-team-desk …`.

## Procedure

1. **Pull.** `pnpm team-chat:pull` (from the main tree). Read the open `log` Issues; work on the comments without your `eyes`.
2. **Group.** For each new message decide which request it belongs to: an existing open request (add the comment link to its body) or a new one. Several messages about one need are one request; one message with two needs is two.
3. **Classify and act** per kind:

   | Kind                                                  | Lead's action                                                                                                                            | Who decides |
   | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
   | Question («как сделать…», «где…»)                     | Answer in the thread: steps in plain words, screenshots from a stand or stage slot with golden data, never production, no internal names | lead        |
   | Defect (the platform departs from approved behaviour) | `team-chat:react --emoji 👀` + reply «взяли, чиним»; a `do-hotfix-pr` Issue in product words; done reply once live                       | lead        |
   | Wish (new or changed behaviour)                       | Product analysis (below), then one reasoned proposal to the owner                                                                        | owner       |
   | Already done / already queued                         | Answer with how it works or where it stands                                                                                              | lead        |
   | Not a request                                         | Mark triaged, no reply                                                                                                                   | lead        |

4. **Mark triaged.** Put `eyes` on every log comment you handled, request or not: `gh api -X POST repos/doctor-school/ds-team-desk/issues/comments/<comment id>/reactions -f content=eyes`.
5. **Close finished day logs.** A day log whose day is before yesterday (UTC) and whose every comment carries your `eyes` is closed: `gh issue close <N> -R doctor-school/ds-team-desk`. Nothing more can arrive in it (Telegram keeps an update 24 hours), and the bootstrap count reads open logs only. `log: history` closes the same way after its one-pass triage.

## Product analysis of a wish

Brought to the owner with full context and one recommendation, never a bare list of options. It states:

- what was literally asked;
- the job behind it: what the colleague is trying to get done, and for whom (doctor, expert, partner, editor);
- what already exists in the product, in specs or in the track queues;
- what it would contradict: the data model is canon and old-platform habits adapt to it; one-way doors; product decisions on record;
- the options actually considered, with their UX and cost;
- one recommendation.

The owner's answer moves the request to `accepted` (a ds-platform Issue in its track; the owner's track queue decides when) or to `declined`. Either way the colleague gets a reply in the thread saying what will happen and why.

## Replies and reactions (design §4.6)

- Write the reply to a scratchpad file, then `pnpm team-chat:reply --request <desk N> --to <message_id> --text-file <file> [--photo <png> …]`. Check the plan first with `--dry-run`. The bot replies in the thread and records a `sent:reply` comment on the request.
- **Voice:** «ты», as the team does; plain words, steps a colleague can follow, no internal names (no Issue numbers, PR numbers, module or tool names).
- Reactions: `pnpm team-chat:react --to <message_id> --emoji 👀` — taken into triage; 👌 — done and live (the done-reply job sets it). One reaction per message: a new one replaces the old.
- The bot posts only to the team chat and the public channel; the tools refuse any other chat.

## Live session (design §4.8)

When the owner leaves the session to watch the chat, run a self-paced `/loop` over:

1. `pnpm team-chat:pull`;
2. triage of the new log comments (Procedure 2–5);
3. sending what the lead decides alone (questions, defects, already done, not a request);
4. bringing requests that need the owner into the chat, each with its product analysis.

## Session report

The report to the owner (`report-task-outcome`) lists every reply the bot sent this session: request, kind, one line of what was said, and the requests now in `proposal` awaiting the owner. It goes in the chat with the owner, never into ds-platform.
