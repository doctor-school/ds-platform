---
title: Team chat desk and public release channel — every colleague's remark triaged into an answer, a fix or a product decision; every user-visible release announced in user language
status: Accepted — request and product decisions owner-stated 2026-12-10 (chat); architecture lead decision (AGENTS.md §7)
date: 2026-12-10
kind: engineering-task plan (owner-requested)
issue: 4671
---

# Team chat desk and public release channel

Epic: [#4669](https://github.com/doctor-school/ds-platform/issues/4669); this document lands under [#4671](https://github.com/doctor-school/ds-platform/issues/4671). This document is the single place the plan lives; a session working on the epic reads it first and keeps it current.

## 1. Request and owner decisions

The owner's request of 2026-12-10 (chat) has two linked parts.

1. **Chat desk.** Colleagues post remarks and wishes about the platform in a team Telegram chat. They write in lay terms and often lean on how the old platform worked. A bot in that chat gives the lead every message. The lead triages each one: a question gets a plain-language answer with screenshots, a defect gets fixed, and a wish gets a product analysis with the owner before any work starts. The colleague's wording is never the spec: the right answer may be a different function, an existing one, or nothing. Work starts only after the owner confirms. Once the change is live, the bot replies in the thread with how it now works and marks the message with a reaction.
2. **Public release channel.** A public Telegram channel of platform updates. Posts are short, in user language, with annotated screenshots (the new thing highlighted, before/after for a change), and are forwarded automatically into the team chat. Nothing in a post reveals vulnerabilities or internal technology.

Owner decisions in the same exchange:

- One short post per production release that carries a user-visible change. There is no periodic digest: «регулярные дайджесты читать скучно и регулярность как раз залог игнора… Получить краткий апдейт в моменте — норм».
- Audience: every user of DS Platform, the Academy included («для всех пользователей Платформы DS, включая Академию»). Posts address the reader as «вы» and say which site an item is about.
- The existing `## Product note (RU)` → Mattermost stream is a technical log, far from the wanted voice. The public note is a new layer written for users, not a reformat of that stream. The Mattermost log stays as the team's internal log, unchanged.
- The bot is a new one, unrelated to the 048 feed bot (`TELEGRAM_BOT_TOKEN` in the production API).

## 2. Constraints that shape the design

- **This repository is public.** Its Issues, PR bodies and Actions logs are readable by anyone. Chat content (message text, colleagues' names, attachments) must never land in any of them. The chat inbox lives in a private store (§4.2). Code that touches chat content prints counts only.
- **The Bot API has no history read.** A bot receives only updates that arrive after it joins (`getUpdates`); no method fetches older messages. History before the bot joined comes once from a Telegram Desktop export (§4.4).
- **Privacy mode.** With the default privacy mode a bot in a group sees only commands, mentions and replies to itself. The bot runs with privacy mode disabled in BotFather, set _before_ it is added to the chat (the setting applies on join).
- **One consumer per bot, 24 h retention.** `getUpdates` serves one consumer at a time (a parallel call gets `409 Conflict`) and Telegram keeps unconfirmed updates for 24 hours. Collection therefore needs a durable consumer that runs well inside 24 hours, whether or not a lead session is alive (§4.3).
- **Webhooks are not used.** The RF hosting network cannot receive a Telegram webhook (#4165). The collector runs on GitHub-hosted runners and on the owner's workstation, both outside that network, and polls.
- **Bot reactions are a fixed set.** A bot sets reactions only from Telegram's standard reaction emoji (`ReactionTypeEmoji`); ✅ is not among them as far as the lead knows. The implementation checks the current list. The marks are 👀 «taken into triage» and 👌 «done and live»; if 👌 is unavailable, use the closest listed «done» emoji and update this line.
- **Message limits.** Text is at most 4096 characters, a media caption at most 1024, and a media group holds 2–10 items. The composer (§5.4) plans for these limits and never truncates silently.

## 3. Architecture

| Piece                                                                              | Where it lives                                                              | Owner of the piece           | Holds chat content     |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------- | ---------------------- |
| The bot (token, privacy off, chat member, channel admin)                           | Telegram, created in BotFather                                              | owner's Telegram account     | —                      |
| Code: collector, import, reply/react, done-reply, public composer, screenshot tool | `tools/team-chat/`, `tools/public-notes/` in this repo                      | lead                         | no (code only)         |
| Inbox: message log, request records, desk state                                    | private repo `doctor-school/ds-team-desk` (Issues)                          | lead (created under the org) | **yes**                |
| Durability cron + done-reply job                                                   | `ds-team-desk` Actions, checks out this repo's `main` to run the code       | lead                         | yes (private logs)     |
| Public post at release                                                             | this repo's Actions, on the production Deployment success                   | lead                         | no (public notes only) |
| Public note + its screenshots                                                      | the PR body `## Public note (RU)` + `.github/ui-evidence/<PR>/public-*.png` | PR author, Mode (a) reviewer | no (golden data)       |
| Team log of releases                                                               | Mattermost «DS Платформа: Релизы» (BBM infra), `release-digest.yml`         | unchanged                    | no                     |

The bot token lives in three places: Actions secrets of this repo (public posts), Actions secrets of `ds-team-desk` (collection, done-replies) and the owner's workstation `~/.ds-platform/.env.local` (live session pulls and replies). Rotation updates all three (`tools/team-chat/README.md` carries the procedure).

## 4. Chat desk

### 4.1 Bot setup (owner, once)

1. BotFather: create the bot; `/setprivacy` → Disable; `/setjoingroups` stays enabled until the bot has joined, then Disable so nobody adds it elsewhere.
2. Add the bot to the team chat. Tell the colleagues once that the bot reads the chat so the lead can sort their wishes. They are informed, not surprised.
3. Create the public channel; add the bot as an administrator with the «post messages» right only.
4. Store the token: `gh secret set TEAM_BOT_TOKEN -R doctor-school/ds-platform`, the same in `doctor-school/ds-team-desk`, and the `TEAM_BOT_TOKEN=` line in `~/.ds-platform/.env.local`. The owner types the value; it never passes through the chat with the agent.
5. Export the chat history (Telegram Desktop → «Экспорт истории чата», JSON, with photos) to a local folder and give the lead the path.

The lead then runs `pnpm team-chat:whoami`, which prints the bot name, the chat id and the channel id seen in pending updates (ids only). It stores the ids as `TEAM_CHAT_ID` / `PUBLIC_CHANNEL_ID` secrets in both repos.

### 4.2 Inbox in `ds-team-desk`

The inbox is a private GitHub repository: it is private, the lead already works through `gh`, and its Actions bring their own `GITHUB_TOKEN`. Records:

- **Message log** — one Issue per UTC day, `log: YYYY-MM-DD`. Each chat message is one comment, with a machine header line followed by the text:
  `tg:<chat_id>:<message_id> · <ISO time> · <author display name> · reply-to:<message_id|—> · media:<kind:file_id,…|—> · edit-of:<message_id|—>`.
  The lead marks a comment triaged with the `eyes` reaction (this mark is the triage cursor).
- **Request** — one Issue per thing a colleague actually asked, `request: <the need in our words>`. It quotes the log comments it groups and carries exactly one state label:
  `triage` → `answered` (closed) | `proposal` (awaiting the owner) → `declined` (closed, with the reason given in the chat) | `accepted` → `in-work` (body line `ds-platform: #N`) → `awaiting-release` (body section `## Done reply` filled) → closed by the done-reply job.
- **Desk state** — one pinned Issue `state: desk` whose body is a JSON block: the last release tag processed by the done-reply job, and the bot's last confirmed update id (for diagnostics only).

A request is the unit the owner discusses. A ds-platform Issue opened from it is written in product words. It never quotes a colleague and never names a person; it links back only as `Source: team chat request (private desk)` with the private Issue number.

### 4.3 Collection

`tools/team-chat/collect.mjs` calls `getUpdates` (long poll ≤ 25 s), appends each new `message` / `edited_message` from `TEAM_CHAT_ID` to the day's log, then confirms the offset. It confirms only past updates it has written. Updates from other chats and channel posts are dropped (counted). It is idempotent: before appending it reads the headers of the current and previous day's logs and skips a `tg:` id already present, so two consumers racing on one update write it once. A `409 Conflict` from a parallel consumer is retried with backoff. Output is counts only: read / written / skipped-duplicate / dropped-by-reason.

It runs in two places:

- **Durability:** a `ds-team-desk` workflow, `cron: '17 * * * *'` (hourly, 23 h inside the retention window) plus `workflow_dispatch`. It checks out `doctor-school/ds-platform@main` and runs the collector. About 720 runs a month, inside the org's free private-repo Actions minutes.
- **Live:** `pnpm team-chat:pull` from the main tree of a lead session, with the token from `.env.local`. A session that watches the chat runs it under a self-paced `/loop`, so a new message reaches the lead within minutes, not within the hour.

Attachments are not copied. The log keeps the `file_id`; `pnpm team-chat:file <file_id> <out-dir>` downloads one on demand into the scratchpad for the lead to look at. A `file_id` stays valid for the bot.

### 4.4 History import (once)

`pnpm team-chat:import --export <folder>/result.json` reads the Telegram Desktop group export. It refuses, with nothing written, an unparsable file, a channel export, or a group whose id is not `TEAM_CHAT_ID`. It writes each text message into `log: history` in the same header format, oldest first. A message already logged by the collector is skipped. It prints counts. The lead triages the history in one pass and brings the owner one summary: what is already done, what is answered, which wishes need a decision.

### 4.5 Triage procedure

Canon: project skill `apps/docs/content/skills/triage-team-chat/SKILL.md` (delivered in this epic). Per request:

| Kind                                                  | Lead's action                                                                                                                                                          | Who decides                                                                                 |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Question («как сделать…», «где…»)                     | Answer in the thread: steps in plain words, screenshots from a stand or stage slot with golden data, never production (no real doctor in a picture), no internal names | lead; for the first two weeks the draft is shown to the owner in the session before sending |
| Defect (the platform departs from approved behaviour) | 👀 + «взяли, чиним»; a `do-hotfix-pr` Issue in product words; done-reply on release                                                                                    | lead                                                                                        |
| Wish (new or changed behaviour)                       | Product analysis, then one reasoned proposal to the owner                                                                                                              | owner                                                                                       |
| Already done / already queued                         | Answer with how it works or where it stands                                                                                                                            | lead                                                                                        |
| Not a request                                         | Mark triaged, no reply                                                                                                                                                 | lead                                                                                        |

The product analysis of a wish states:

- what was literally asked;
- the job behind it (what the colleague is trying to get done, and for whom: doctor, expert, partner, editor);
- what already exists in the product, in specs or in the track queues;
- what it would contradict (the data model is canon and old-platform habits adapt to it; one-way doors; product decisions on record);
- the options actually considered, with their UX and cost;
- one recommendation.

The owner's answer turns the request into `accepted` (a ds-platform Issue in its track; the owner's track queue decides when) or `declined`. Either way the colleague gets a reply in the thread saying what will happen and why. Replies use «ты», as the team does.

### 4.6 Replies and reactions

- `pnpm team-chat:reply --request <N> --to <message_id> --text-file <f> [--photo <png> …]` sends `sendMessage` or `sendMediaGroup` with `reply_parameters` to the message, using HTML parse mode with escaping. It then records the sent message id and text on the request.
- `pnpm team-chat:react --to <message_id> --emoji <e>` calls `setMessageReaction`.
- The bot never posts outside `TEAM_CHAT_ID` and `PUBLIC_CHANNEL_ID`; both scripts refuse any other chat id.

### 4.7 Done reply on release

A request reaches `awaiting-release` when its ds-platform Issue's PR merges. A merge reaches only the DEV stand; done means live. At that point the lead writes `## Done reply` on the request: the reply text and screenshot paths under `.github/ui-evidence/<PR>/` at the PR's merge SHA.

The `ds-team-desk` done-reply job runs in the same hourly workflow and on `workflow_dispatch`. It reads the newest `release-*` tag of this repo. If that tag is newer than the desk state, it resolves the released PRs by the same range rule as the release digest (`tools/ci/post-release-digest.mjs` anchors + `tools/deploy/release-notes.mjs` patch-id range, reused, not copied). It maps them to their closing Issues. For every `awaiting-release` request linked to one of them, it sends the done reply in the original thread, sets 👌, and closes the request. Then it advances the desk state. A rollback release is a release tag too; a request whose PR was rolled off is not in that range, so it stays open.

### 4.8 A live session on the desk

When the owner leaves a lead session to watch the chat, the session runs `/loop` (self-paced) over: `team-chat:pull` → triage new log comments → send what the lead decides alone → bring requests that need the owner into the chat with the analysis. Without a live session nothing is lost: the hourly job collects, and the next session's `pnpm bootstrap` prints `## Team chat` with the counts of untriaged messages, requests in `proposal` and requests in `awaiting-release`. It reads `ds-team-desk` and prints nothing when the repo is unreachable.

## 5. Public release channel

### 5.1 The public note

Every PR template gains `## Public note (RU)` next to `## Product note (RU)`. It holds either `none` or:

```
Сайт: Академия | doctor.school | оба
<1–3 short sentences to the user, «вы»: what changed for you and where to find it>
public-shot: public-<slug>-after.png  [public-<slug>-before.png]
```

The section is written by the PR author when the PR is opened. The `product-note` guard family gains a structural check: the section is present; `none` or the three-part shape; every named shot exists under `.github/ui-evidence/<PR>/`. Wording is not machine-guarded; it is a Mode (a) review item (§5.2). For a change with an owner-visible difference, the public note and its shots sit in the Stage-B request, so the owner's GO covers the post. No separate approval step exists.

### 5.2 What a public note never says

The `request-mode-a-review` skill gains this check list:

- No defect, vulnerability, attack, abuse, access-control or authentication-internals wording. A security fix gets `none` or a neutral user-visible effect («вход стал стабильнее»), never what was exploitable.
- No infrastructure, providers, incidents, volumes, internal names, PR/Issue numbers or people.
- Nothing that is not yet visible to every user of the named site (flags, staged rollouts).
- The standing copy rules: address the user; no «бесплатно» or money framing.

### 5.3 Annotated screenshots

`pnpm public-shot` (Playwright) renders one route at a given viewport (1280 and 390) and theme on a stand or PR slot with the golden seed. It draws the highlight as an overlay: an outline around the target element(s) and a short caption pill, in design-system tokens. It writes `public-<slug>-after.png`, and with `--before <ref>` the same shot from the base ref as `public-<slug>-before.png`. A new feature gets an «after» with the highlight; a change gets the before/after pair. Real production data is never used.

The look of the overlay and of a post (frame, highlight colour, caption pill, before/after layout) is a new public visual. The owner picks it once (Stage A), from variants the lead draws on the design board; the tool implements the pick.

### 5.4 The post at release

The new workflow `release-public-post.yml` runs on the same trigger as `release-digest.yml`: `deployment_status` success for `production`, plus `workflow_dispatch -f sha=`. It reuses the same range resolution. It collects every released PR whose public note is not `none`. None → no post, exit green. Otherwise it composes one post:

- Heading «Обновление платформы».
- Items grouped by site, Academy and doctor.school, «оба» under both; one line or short paragraph each.
- Photos: all `-after` shots, with the before/after pairs as adjacent items. ≤ 10 photos → `sendMediaGroup` with the text as the first item's caption when it fits 1024 characters. Otherwise the text goes as `sendMessage` and the photos follow as a media group. More than 10 photos → several groups. Nothing is dropped silently.

A rollback or an env-change redeploy posts nothing (no new range). A release whose public note is malformed fails the job loudly (red run, Mattermost notice) and posts nothing; the lead fixes the note through a follow-up PR.

The kill switch is the repo variable `PUBLIC_POSTS_ENABLED`: unset or `false` → the job logs and skips green. It ships `false`. The lead switches it on after the owner has seen the first real composed post in a dry run (`--dry-run` renders the post into the job summary without sending).

### 5.5 Forward into the team chat

After a successful channel post, the job forwards each sent message into `TEAM_CHAT_ID` (`forwardMessages`), so colleagues see the same post with its channel attribution. The channel's linked discussion group is deliberately not used: a public channel's discussion group admits any reader, which would open the internal chat to the public.

## 6. Data handling

- Chat content lives only in Telegram, in `ds-team-desk` and in the owner's workstation scratchpad. A ds-platform artifact refers to a request only as `Source: team chat request (private desk)`.
- `ds-team-desk` stays private. Its Actions logs print counts and ids only.
- Screenshots in any answer or post come from golden data, never production.
- The colleagues know the bot reads the chat (§4.1 step 2).

## 7. Delivery

Sub-issues of #4669, opened after this document merges:

1. **Desk inbox and collection:** `ds-team-desk` repo, log/request/state records, `collect.mjs` (+ hourly workflow), `team-chat:pull`, `team-chat:whoami`, `team-chat:file`, `team-chat:import`.
2. **Replies, reactions and triage:** `team-chat:reply`, `team-chat:react`, skill `triage-team-chat`, bootstrap `## Team chat`. Blocked by 1 (reads its record format).
3. **Done reply on release:** the done-reply job. Blocked by 2 (sends through its reply path).
4. **Public note and screenshots:** the PR-template section, the structural guard, the Mode (a) check list, `public-shot`, and the owner's Stage-A pick of the look.
5. **Release public post:** `release-public-post.yml`, the composer, the forward, the kill switch. Blocked by 4 (reads its section and shots).

Tracks 1–3 and 4–5 are independent. The bot setup (§4.1) gates the live verification of 1, 2, 3 and 5, not their implementation: the code is tested against a fake Bot API in the pattern of `apps/api/src/materials/telegram/telegram-bot-api.fake.ts`.

## 8. Considered and not taken

- **Inbox in this repository's Issues** — public; chat content would be published.
- **A long-running bot process on a box** — the RF network refuses webhooks, and a polling daemon on the DS boxes would add an always-on component and Telegram egress from RF (#4173 shows that egress is lossy). Hourly Actions polling plus live session pulls already meet the 24-hour retention with a wide margin.
- **Messages pushed straight into a Claude Code session** — a session ends (restart, memory reaper, night) and its messages would be lost; the session reads the durable inbox instead.
- **Periodic digest** — rejected by the owner (§1).
- **Channel linked to the team chat as its discussion group** — opens the internal chat to the public (§5.5).
