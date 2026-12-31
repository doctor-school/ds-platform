---
title: Team chat desk and public release channel — every colleague's remark triaged into an answer, a fix or a product decision; every user-visible release announced in user language
status: Accepted — request and product decisions owner-stated 2026-12-10 (chat); architecture lead decision (AGENTS.md §7)
date: 2026-12-10
kind: engineering-task plan (owner-requested)
issue: 4671
---

# Team chat desk and public release channel

Epic: [#4669](https://github.com/doctor-school/ds-platform/issues/4669); this document lands under [#4671](https://github.com/doctor-school/ds-platform/issues/4671). It is the single place the plan lives; a session working on the epic reads it first and keeps it current.

## 1. Request and owner decisions

The owner's request of 2026-12-10 (chat) has two linked parts.

1. **Chat desk.** Colleagues post remarks and wishes about the platform in a team Telegram chat. They write in lay terms and often lean on how the old platform worked. A bot in that chat gives the lead every message. The lead triages each one: a question gets a plain-language answer with screenshots, a defect gets fixed, and a wish gets a product analysis with the owner before any work starts. The colleague's wording is never the spec: the right answer may be a different function, an existing one, or nothing. Work starts only after the owner confirms. Once the change is live, the bot replies in the thread with how it now works and marks the message with a reaction.
2. **Public release channel.** A public Telegram channel of platform updates. Posts are short, in user language, with annotated screenshots (the new thing highlighted, before/after for a change), and are forwarded automatically into the team chat. Nothing in a post reveals vulnerabilities or internal technology.

Owner decisions in the same exchange:

- One short post per user-visible change, sent when its release goes live: two changes are two posts («это два разных поста, а не один», 2026-12-21). There is no periodic digest: «регулярные дайджесты читать скучно и регулярность как раз залог игнора… Получить краткий апдейт в моменте — норм».
- Audience: every user of DS Platform, the Academy included («для всех пользователей Платформы DS, включая Академию»). Posts address the reader as «вы» and say where the change works; a change on both sites is told once («Зачем ты написал один и тот же текст в двух абзацах для каждой платформы?», 2026-12-21).
- The existing `## Product note (RU)` → Mattermost stream is a technical log, far from the wanted voice. The public note is a new layer written for users, not a reformat of that stream. The Mattermost log stays as the team's internal log, unchanged.
- The bot is a new one, unrelated to the 048 feed bot (`TELEGRAM_BOT_TOKEN` in the production API).

## 2. Constraints that shape the design

- **This repository is public.** Its Issues, PR bodies, Actions logs and committed files are readable by anyone. Chat content (message text, colleagues' names, attachments) never lands in any of them:
  - the chat inbox lives in a private store (§4.2);
  - code in this repository that touches chat content prints counts and ids only;
  - its tests use synthetic fixtures;
  - the history import refuses an export folder inside a git working tree (§4.4).
- **The Bot API has no history read.** A bot receives only updates that arrive after it joins (`getUpdates`); no method fetches older messages. History before the bot joined comes once from a Telegram Desktop export (§4.4). Deletions are not delivered either: a message deleted in the chat stays in the desk log until the lead deletes its comment, which the lead does when a colleague asks.
- **Privacy mode.** With the default privacy mode a bot in a group sees only commands, mentions and replies to itself. The bot runs with privacy mode disabled in BotFather, set _before_ it is added to the chat (the setting applies on join).
- **One consumer per bot, 24 h retention.** Telegram keeps unconfirmed updates for 24 hours. Collection needs a durable consumer that runs well inside that window whether or not a lead session is alive (§4.3). Parallel `getUpdates` calls from two consumers conflict; the documented behaviour is not exhaustive, so the collector treats any conflict error as retryable and its writes are idempotent.
- **Group upgrades.** When a group is upgraded to a supergroup, its id changes and the old chat delivers `migrate_to_chat_id`. The collector then stops writing, fails the run naming the new id, and the lead updates `TEAM_CHAT_ID`.
- **Webhooks are not used.** The RF hosting network cannot receive a Telegram webhook (#4165). The collector runs on GitHub-hosted runners and on the owner's workstation, both outside that network, and polls.
- **Reactions.** A bot sets reactions only from Telegram's standard emoji (`ReactionTypeEmoji`). 👀 and 👌 are in that list and ✅ is not. A non-premium bot sets one reaction per message, so a new mark replaces the old: 👀 «taken into triage», then 👌 «done and live». The chat's allowed-reactions setting must include both (§4.1).
- **Message limits.** Text is at most 4096 characters, a media caption at most 1024, and a media group holds 2–10 items; a single photo goes through `sendPhoto`. The composer (§5.4) plans for these limits and never truncates silently.
- **Forwarding.** A channel with «restrict saving content» on cannot have its posts forwarded. The public channel keeps that setting off (§4.1).

## 3. Architecture

| Piece                                                                              | Where it lives                                                              | Owner of the piece             | Holds chat content     |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------ | ---------------------- |
| The bot (token, privacy off, chat member, channel admin)                           | Telegram, created in BotFather                                              | owner's Telegram account       | —                      |
| Code: collector, import, reply/react, done-reply, public composer, screenshot tool | `tools/team-chat/`, `tools/public-notes/` in this repo                      | lead                           | no (code only)         |
| Inbox: message log and request records                                             | private repo `doctor-school/ds-team-desk` (Issues)                          | lead (created under the org)   | **yes**                |
| Desk job: collection + done-replies, hourly                                        | `ds-team-desk` Actions, checks out this repo's `main` to run the code       | lead                           | yes (private logs)     |
| Hourly start of the desk job                                                       | systemd timer on the stage box `ds-stage-1`, `tools/team-chat/timer/`       | lead                           | no                     |
| Public post at release                                                             | a `public-post` job of this repo's `deploy-prod.yml` (§5.4)                 | lead                           | no (public notes only) |
| Public note + its screenshots                                                      | the PR body `## Public note (RU)` + `.github/ui-evidence/<PR>/public-*.png` | PR author; checked by Mode (a) | no (golden data)       |
| Team log of releases                                                               | Mattermost «DS Платформа: Релизы» (BBM infra), `release-digest.yml`         | unchanged                      | no                     |

The bot token lives in three places:

- Actions secrets of this repo, for public posts;
- Actions secrets of `ds-team-desk`, for collection and done-replies;
- the owner's workstation `~/.ds-platform/.env.local`, for live session pulls and replies.

Rotation updates all three; `tools/team-chat/README.md` carries the procedure.

The hourly start has its own credential, a fine-grained GitHub token limited to `ds-team-desk` with the Actions permission only. It lives in a root-only file on the stage box. It can start or stop the desk job and read its logs (counts and ids only); it cannot read the inbox.

## 4. Chat desk

### 4.1 Setup (once)

Owner:

1. BotFather: create the bot; `/setprivacy` → Disable; after the bot has joined the chat, `/setjoingroups` → Disable so nobody adds it elsewhere.
2. Add the bot to the team chat. Make sure the chat's allowed reactions include 👀 and 👌. Tell the colleagues once that the bot reads the chat so the lead can sort their wishes.
3. Create the public channel with «restrict saving content» off; add the bot as an administrator with the «post messages» right only.
4. Store the token: `gh secret set TEAM_BOT_TOKEN -R doctor-school/ds-platform`, the same in `doctor-school/ds-team-desk` once it exists, and the `TEAM_BOT_TOKEN=` line in `~/.ds-platform/.env.local`. The owner types the value; it never passes through the chat with the agent.
5. Export the chat history: Telegram Desktop → «Экспорт истории чата», JSON, with photos. Save it to a folder outside any repository and give the lead the path.

Lead:

1. Create the private repo `doctor-school/ds-team-desk`.
2. Run `pnpm team-chat:whoami`. It prints the bot name and the chat and channel ids seen in pending updates, ids only.
3. Store the ids as `TEAM_CHAT_ID` / `PUBLIC_CHANNEL_ID` secrets in both repos.

This setup is tracked as its own sub-issue (§7).

### 4.2 Inbox in `ds-team-desk`

The inbox is a private GitHub repository: it is private, the lead already works through `gh`, and its Actions bring their own `GITHUB_TOKEN`. Records:

- **Message log** — one Issue per UTC day, `log: YYYY-MM-DD`. Each chat message, and each edit of one, is one comment: a machine header line followed by the text. The header is
  `tg:<chat_id>:<message_id>[@<edit_date>] · <ISO time> · <author display name> · reply-to:<message_id|—> · media:<kind:file_id,…|—>`.
  The key `tg:<chat_id>:<message_id>@<edit_date>` identifies an edit, so a corrected text is never mistaken for the original. The lead marks a comment triaged with the `eyes` reaction; this mark is the triage cursor. The lead closes a day log once every comment in it is triaged and its day is before yesterday (UTC). A comment lands in the log of the day its message or edit was sent, and Telegram keeps an update for at most 24 hours, so a closed log receives nothing more. The untriaged count therefore reads open logs only (§4.8). `log: history` closes the same way once its one-pass triage is done.
- **Request** — one Issue per thing a colleague actually asked, `request: <the need in our words>`. It quotes the log comments it groups and carries exactly one state label:
  - `triage` → `answered` (closed);
  - `triage` → `proposal` (awaiting the owner) → `declined` (closed once the reason is given in the chat);
  - `proposal` → `accepted` (body line `ds-platform: #N`) → `in-work` → `awaiting-release` (body section `## Done reply` filled) → closed by the done-reply step (§4.7).
  - `triage` → `in-work` for a proven defect, which the lead fixes without the owner (§4.5), then on as above.

  A reply that waits for the owner's command (§4.5) is kept in the body section `## Draft reply`. Labels follow the work, not the reply; a request with a draft stays open and does not reach `awaiting-release`.

A request is the unit the owner discusses. A ds-platform Issue opened from it is written in product words. It never quotes a colleague and never names a person; it links back only as `Source: team chat request (private desk)` with the private Issue number.

### 4.3 Collection

`tools/team-chat/collect.mjs` works in this order:

1. Calls `getUpdates`: `timeout=0` from the desk job, which only drains what is pending, and a long poll of up to 25 s from a live session.
2. Appends each new `message` / `edited_message` from `TEAM_CHAT_ID` to the day's log.
3. Confirms the offset, only past updates it has written.

Updates from other chats and channel posts are dropped and counted. An edit whose text and media equal the last logged version of the message is skipped and counted; Telegram also sends edit updates for changes such as a link preview. The collector is idempotent: right before each append it reads the target day's log again and skips a key already present, so a key that another consumer handling the same unconfirmed batch logged before that read is never written twice. Both consumers write one key only when both finish that read before either posts. In that case the copy carries the same header key. An edit is compared with the last version logged on its own day or the day before. A conflict error from a parallel consumer is retried with backoff. Output is counts only: read / written / skipped-duplicate / dropped-by-reason.

It runs in two places:

- **Durability:** the `ds-team-desk` desk workflow. It runs as **one** job that checks out `doctor-school/ds-platform@main` and runs collection and then the done-reply step (§4.7). With `timeout=0` the run does not wait on Telegram; a measured comparable job takes about 41 s, so each run bills one minute. A second job would double the bill, so the two steps share one job. Two triggers start it:
  - **The timer, hourly.** GitHub starts scheduled workflows late or not at all: an hourly `schedule:` was started 4 times in three days, with gaps up to about 16 hours, too close to the 24-hour retention. So `ds-team-desk-dispatch.timer` on the always-on stage box starts the workflow at minute 17 of every hour through the `workflow_dispatch` API, and once after the box was down. The box holds no chat content and no bot token. The service runs unprivileged, retries transient failures and fails with the HTTP status otherwise.
  - **The fallback, `schedule: '47 */3 * * *'`.** It covers a dead box or an expired token as far as GitHub's scheduler allows. `pnpm bootstrap` reports the fault itself (§4.8).
  - **Minutes.** The timer gives at most 24 × 31 = 744 runs a month and the fallback 8 × 31 = 248, together 992 billed minutes of the 2,000 free private-repo minutes of the org's Free plan, where `ds-team-desk` is the only private repository. Even at two billed minutes a run the sum (1,984) stays inside.
- **Live:** `pnpm team-chat:pull` from the main tree of a lead session, with the token from `.env.local`. A session that watches the chat runs it under a self-paced `/loop`, so a new message reaches the lead within minutes, not within the hour.

Attachments are not copied. The log keeps the `file_id`, and `pnpm team-chat:file <file_id> <out-dir>` downloads one on demand into the scratchpad for the lead to look at. A `file_id` stays valid for the bot.

### 4.4 History import (once)

`pnpm team-chat:import --export <folder>/result.json` reads the Telegram Desktop group export. It reuses the export facts already established in `apps/api/src/materials/telegram/telegram-history-export.ts`: the export carries the bare chat id, while the Bot API id of the same chat carries a prefix: `-100<id>` for a supergroup, `-<id>` for a basic group. It refuses, with nothing written:

- an unparsable file;
- a channel export;
- a group whose id does not match `TEAM_CHAT_ID`;
- an export folder inside a git working tree.

It writes the history into `log: history`, oldest first. One comment holds one day of messages, each in the header format above, and comments are posted about a second apart. Both keep the import well under GitHub's content-creation rate limits, and a secondary-rate-limit refusal is retried after GitHub's wait. A message whose key is already logged is skipped. A basic group's export numbers messages per account, so its ids cannot match the keys the bot logged. From such an export only the days before the earliest collected `log: YYYY-MM-DD` are imported, and later messages are counted as skipped after the collection start. A day longer than GitHub's 65,536-character comment limit is split into several comments at message boundaries. Exported photos are not uploaded. The header names them as `media:export:<relative path>`, and the lead opens them from the local export folder during the one-off triage. It prints counts. The lead triages the history in one pass and brings the owner one summary: what is already done, what is answered, which wishes need a decision.

### 4.5 Triage procedure

Canon: project skill `apps/docs/content/skills/triage-team-chat/SKILL.md` (delivered in this epic). Triage starts only on one of the owner's three commands in the current session; the skill's **When** defines them and what each may send. Where the command allows no sending, the replies below wait as drafts on their requests. Per request:

| Kind                                                                                 | Lead's action                                                                                                                                                          | Who decides |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Question («как сделать…», «где…»)                                                    | Answer in the thread: steps in plain words, screenshots from a stand or stage slot with golden data, never production (no real doctor in a picture), no internal names | lead        |
| Defect (breaks a cited clause of approved behaviour)                                 | 👀 + «взяли, чиним»; a `do-hotfix-pr` Issue in product words; done-reply once live                                                                                     | lead        |
| Wish (any other request to change how the product behaves, even one worded as a bug) | Product analysis, then one reasoned proposal to the owner                                                                                                              | owner       |
| Already done / already queued                                                        | Answer with how it works or where it stands                                                                                                                            | lead        |
| Not a request                                                                        | Mark triaged, no reply                                                                                                                                                 | lead        |

Already queued = accepted by the owner: a track-queue item, an approved spec or a recorded owner decision; an open Issue alone is not a promise.

The product analysis and the test that separates a defect from a wish: project skill `apps/docs/content/skills/analyze-product-request/SKILL.md`. The analysis is stored in the desk request, never in ds-platform.

The owner's answer moves the request to `accepted` (a `track:requests` ds-platform Issue, or the planned one that covers it, which keeps its own track; the owner sets its place in the queue) or to `declined`. Either way the colleague gets a reply in the thread saying what will happen and why. Replies use «ты», as the team does. The session report to the owner lists every reply the lead sent.

### 4.6 Replies and reactions

A session sends a reply or a reaction only under an owner's command that allows it (§4.5). The done reply (§4.7) and the forward of the post (§5.5) are jobs and need no command.

- `pnpm team-chat:reply --request <N> --to <message_id> --text-file <f> [--photo <png|jpg> …]` sends one of `sendMessage`, `sendPhoto` or `sendMediaGroup` with `reply_parameters` to the message, using HTML parse mode with escaping. It then records on the request one sent record: the header `sent:<reply|done> · chat:<chat_id> · ids:<message_id,…> · reply-to:<message_id|—> · photos:<n> · <ISO time>`, then the text. A send that fails part-way still records the messages that reached the chat, and `photos:<n>` counts the photos that did. A record that fails after the send names the sent ids, so the lead records them by hand instead of sending again. The request, the text file (outside any git working tree) and the photos are checked before anything is sent.
- A reply's screenshots come from `pnpm public-shot` (§5.3) on slot `main`, storefront or admin, written with `--out` to a folder outside the repository.
- `pnpm team-chat:react --to <message_id> --emoji <👀|👌>` calls `setMessageReaction`. Only the two marks of §4.1 are allowed: a non-premium bot keeps one reaction per message, so any other mark would replace the triage mark.
- The bot never posts outside `TEAM_CHAT_ID` and `PUBLIC_CHANNEL_ID`; both scripts refuse any other chat id.
- One module, `tools/team-chat/telegram-send.mjs`, plans and sends for the reply, the done reply (§4.7) and the public post (§5.4): the chat allowlist, the message limits and the photo rules of §5.4 have one definition.

### 4.7 Done reply once live

A request reaches `awaiting-release` when its ds-platform Issue's PR merges and the lead has written `## Done reply` on it: the reply text, plus screenshot paths under `.github/ui-evidence/<PR>/` at the PR's merge SHA, each on a line of its own. A merge reaches only the DEV stand; done means live in production.

The done-reply step runs in the desk job after collection, and is stateless. On every run it reads the production SHA from the newest `production` Deployment that ever reached `success` and counts by the rules below. GitHub marks a success `inactive` once a newer one succeeds, so an `inactive` record that once succeeded is still a candidate; one that only failed never is:

- Any record counts only when its SHA is the one production serves (`version` at `/v1/health`) or an ancestor of it; otherwise the step goes on to older records. The records alone do not tell what was rolled off: a rollback recorded as `error` or `failure` may have moved production back, and the break-glass `--rollback` writes no Deployment. When health cannot be read or names no full SHA, nothing is sent and the output says why.
- A rollback or redeploy record (`deploy-prod.yml` modes `rollback` / `redeploy`) counts as soon as it succeeds. It ships no new code and must immediately stop replies for what it rolled off.
- A release record counts only after its bake:
  - through `deploy-prod.yml` (a record written by `github-actions[bot]`), once that run has completed with its `bake` job concluded `success` and its `auto-rollback` job `skipped`. A red bake also ends the `bake` job `success` (with the output `verdict=red`), and `auto-rollback` then runs: it dispatches a rollback, or, with a migration in range, only notifies the owner and writes no newer Deployment, so the red release stays the newest `success` record and must not count. A run still in progress does not count, since the Deployment is written inside its `deploy` job, before `bake` is even listed. The run is the newest release run of the SHA, automatic or manual, started before the record, its title (the workflow's `run-name`) read by the trigger's own parser (`tools/deploy/auto-deploy.mjs`); a run concluded `success` with no `bake` job comes from before the bake existed and counts as baked;
  - for a break-glass `pnpm deploy:prod` (a record written by a person), which has no bake job, once the record is 30 minutes old with no other Deployment written within those 30 minutes.
- Until the newest release record passes, the step uses the newest record before it that does.

Then, for **every** open `awaiting-release` request:

- It resolves the request's ds-platform Issue (`ds-platform: #N`), the merged PRs that close it, and their squash commits; the request waits until every one of them is live.
- The change is live when that commit is an ancestor of the production SHA, or when a patch-equivalent commit is. The second case covers a `--ref` hotfix, using the same patch-id rule as `tools/deploy/release-notes.mjs` (`git cherry`), with the logic reused, not copied.
- If it is live, the step sends the done reply in the original thread, records `sent:done` on the request, sets 👌 and closes the request. The original thread is the message the request's first `sent:reply` answered, else the first team-chat message key quoted in the request body. A request that already carries a `sent:done` record (a run stopped between send and close) is only marked and closed, never sent again; so the step retries a failed `sent:done` write after a send, since a duplicate record is harmless and a repeated chat message is not.

A rollback moves the production SHA back, so a rolled-off change stays unanswered until it ships again. Because every open request is checked on every run, several releases inside one hour lose nothing, and a `## Done reply` written after the release went out is sent on the next run.

### 4.8 A live session on the desk

On the owner's command to watch the chat («дежурь в чате», §4.5), the session runs `/loop` (self-paced) over:

1. `team-chat:pull`;
2. triage of new log comments;
3. sending what the lead decides alone;
4. bringing requests that need the owner into the chat, with the analysis.

Without a live session nothing is lost: the hourly job collects, and the next session's `pnpm bootstrap` prints `## Team chat`. Its counts inform and are not a command to triage (§4.5). That section reads `ds-team-desk` in one bounded GraphQL call and gives the counts of untriaged messages (comments of open logs without the session account's `eyes`), requests in `proposal` and requests in `awaiting-release`; it prints nothing when the repo is unreachable. A second bounded call reads the last successful desk run; when it is older than 3 hours, or there is none, the section carries a warning naming the timer, so a dead timer or an expired token is noticed at the next session start. When the desk answers but its run list does not, the section says that the last desk run could not be read: the age is unknown, not good.

## 5. Public release channel

A post is for a reader who has never seen the change. From one post they understand what they can do now, where it is and how it looks. Every rule below follows from that. (Owner, 2026-12-29.)

### 5.1 The public note

Every PR template gains `## Public note (RU)` next to `## Product note (RU)`. It holds `none`, `none — <reason>`, or:

```
Сайт: Академия | Витрина врача | оба
Заголовок: <what changed, up to 80 characters>
<1–3 short sentences to the user, «вы»: what changed for you and where to find it>
public-shot: <one to three public-<slug>-after.png | public-<slug>-after.png public-<slug>-before.png>
```

The PR author writes the section when the PR is opened. The `product-note` guard family gains a structural check: the section is `none`, `none — <reason>` or has the four-part shape, and every named shot exists under `.github/ui-evidence/<PR>/`. An absent section reads as `none`. The shots are one to three `public-<slug>-after.png` in the order of the reader's steps, or one before/after pair. The first picture answers «where is it»: the whole page or screen with its header and what stands around, and the red frame on the new part. The next one or two answer «what is it»: the new part close up, without a frame. One picture is enough only when the page shot already shows the new part readably, or when the change is the whole page. A page shot of a live room shows a running broadcast, not a black player. (Owner, 2026-12-29.) Each thing the text promises has its picture, so a text that says «вы увидите, как отвечают коллеги» also shows the results. A note without a headline is refused with the form shown. «Обновление платформы» and «Витрина врача» are refused in the headline and the text, in any case form: a reader does not know these names, and `Сайт:` is a value for the composer, never printed.

A PR that changes what a storefront user sees or receives has to decide whether users are told. It writes the full note or `none — <why users will not notice this or need not be told>`; the guard refuses an absent section, a bare `none` and an empty reason there, and its refusal blocks the merge (a BLOCK step of `pr-body-guards.yml`, re-run by a body edit). The guard's older finding, a `feature`/`bug` PR without a real `## Product note (RU)`, stays a warning and blocks nothing. The files that count are the runtime of `apps/doctor`, `apps/portal` and `apps/login`, every runtime source of the shared UI packages without their admin and server parts, and the e-mail, SMS and legal texts (`isStorefrontVisiblePath` in `tools/lint/lib/change-tier.ts`). Any other PR keeps `none` or no section. `none — <reason>` is no note for the merge gate and the composer.

### 5.2 The gate: no public note ships unchecked

A note goes public within minutes of a release, and releases follow every green `main` (#4645). Neither tier-based review timing nor the owner's Stage-B covers every note: a Ship PR has no Mode (a), a Show PR has it only after the merge, and Stage-B exists only for an owner-visible difference. So the gate sits on the note itself:

- **What the verdict binds.** The note lives in the PR body, which can change without a new commit, before or after the merge. A head pin alone would not cover it. The reviewer's line therefore carries a digest of the checked text: `public-note: PASS sha256:<hex>`. The digest is the SHA-256 of the section text after normalisation (line endings to LF, trailing whitespace trimmed) together with the SHA-256 of every named shot at the head. Exactly: SHA-256 over the normalised text, a newline, then one `<name> <sha256>` line per named shot in the note's order. One shared helper (`tools/ci/public-note.mjs`; `pnpm public-note:digest <PR>` for the reviewer) computes it for the reviewer, the merge gate and the composer.
- **Merge gate.** A PR whose public note is not `none` needs a pre-merge, head-pinned Mode (a) verdict carrying that line, **whatever its tier**. The digest must match the note and shots as they stand at merge. A pure rebase carries the line exactly as it carries the verdict, on every path (ship, show and exempt included). `pnpm merge:gate` enforces it; for a Ship or Show PR, that one review is the only addition to its tier's procedure. When the PR has an owner-visible difference, the note and its shots also sit in the Stage-B request.
- **Composer check.** At release time the composer recomputes the digest from the PR body as it is then and from the shots at the merge SHA. It publishes an item only when the digest matches the latest `public-note: PASS` line on the merged head or carried to it by a pure rebase (the merge gate's range-diff probe). An item edited after the review, or without the line, is held back and reported (§5.4), never posted. A post-merge correction is published only after a fresh review posts a new line for the corrected text.

The `request-mode-a-review` skill gains the check list behind `public-note: PASS`:

- No defect, vulnerability, attack, abuse, access-control or authentication-internals wording. A security fix gets `none` or a neutral user-visible effect («вход стал стабильнее»), never what was exploitable.
- No infrastructure, providers, incidents, volumes, internal names, PR/Issue numbers or people.
- Nothing that is not yet visible to every user of the named site (flags, staged rollouts).
- The standing copy rules: address the user; no «бесплатно» or money framing.
- The shots, opened and looked at, show golden data only. The first shows the page with the new part framed, the next ones that part close up; a live room is on air, not a black player. Each thing the text promises has its picture; the pictures of one post tell one story (the same question, the same choice, the same data); a red frame only points at a small place on a page (§5.3).
- The headline names the change, and the first sentence does not say the same thing again; the text does not say on which site the change works.

The lead reads the composed post before the merge: `pnpm public-note:preview <PR>` prints it for an open PR through the composer's own functions, as the channel will show it, and names each picture in order: page or close-up, framed or not.

On a storefront change without a note, the reviewer checks the `none — <reason>` against the diff and the Product note: a user-visible improvement marked `none` is a finding.

### 5.3 Annotated screenshots

`pnpm public-shot` (Playwright) renders one route at a given viewport (1280 and 390) and theme on a stand or a stage slot (`main`, `pr-<N>`) with the golden seed: a public page of either storefront, or an admin page signed in as the stage agent admin. From a workstation it passes the stage gate with the gate cookie read from the box over ssh. It draws the highlight as an overlay in design-system tokens: an outline around the target element(s) and a short caption pill.

**The red frame only points at a place.** It is drawn when the shot shows a page and the change is a small part of it. When the new element itself fills the shot, a frame says nothing: from one third of the shot up (the visible area of all targets together) there is no frame and no caption pill, `--caption` is not needed, and the tool prints which of the two it did and why.

The tool makes both kinds of picture (§5.1). The page shot starts at the top of the page and grows downwards, up to two screens, so that the page's heading and the new part are in one picture. `--close-up` takes the new part alone, without a frame, at a scale that stays sharp in Telegram. It records in the PNG file which kind it made, and the preview reads that record. A page behind a visitor's sign-in, the live room included, is shot in a browser drive of the stand by the same rules.

It writes `public-<slug>-after.png`, and with `--before <slot|origin>` the same page on a stand that serves the state before the change (usually slot `main`) as `public-<slug>-before.png`. A new feature gets the page and its close-ups; a change on one page may get the before/after pair of page shots. Real production data is never used.

The look of the overlay and of a post is a public visual the owner picked on the design board (Stage A): `design-source/unit-public-shot.dc.html` and `design-source/public-post.dc.html`. The text of a post in the second canvas (one heading, items grouped by site) is replaced by the owner's later model of a post (§5.4); its photos stay as drawn. The frame rule above is the owner's (2026-12-29) and is newer than the canvas. The shot is the page as is, in a neutral frame with no brand field. A framed element gets a red frame (`--color-destructive`) and a red caption pill (`--color-destructive` / `--color-destructive-foreground`) on the frame's top edge, with no scrim. Neutral «Было / Стало» marks (`--color-foreground` / `--color-background`) sit bottom-right, only on a before/after pair: a lone «after» carries no mark, and the «before» carries no highlight. The tool implements that canvas; its usage is in `tools/public-notes/README.md`.

### 5.4 The post at release

A normal release reaches the team digest through `workflow_call` from `deploy-prod.yml`. The `GITHUB_TOKEN`-created Deployment of that run starts no `deployment_status` workflow, so a `deployment_status` trigger alone would miss every normal release. The public post follows the digest's wiring:

- **Workflow.** `release-public-post.yml` triggers on `workflow_call` (with `sha` and the bot secrets), `deployment_status` (the break-glass `pnpm deploy:prod` path, the same guard as `release-digest.yml`) and `workflow_dispatch -f sha=`.
- **Caller.** `deploy-prod.yml` gains a `public-post` job with the digest's condition (`mode == 'release'`, a newly recorded success), placed after the health watch (`needs: [deploy, bake, bake-again]`): `bake` succeeded with verdict `green`, or it lost its path (`unreachable`) and `bake-again` succeeded with verdict `green` on a second machine (#5267; release-cycle spec §10.12 item 2). A red or unconfirmed watch ends its job green too and starts the job `auto-rollback`, so the verdict is read, not the job result. A release the health check rolls back is therefore never announced. It passes `TEAM_BOT_TOKEN`, `PUBLIC_CHANNEL_ID`, `TEAM_CHAT_ID` and `MATTERMOST_WEBHOOK_URL` (for both notices) explicitly. GitHub accepts no `continue-on-error` on a job that calls another workflow, so the called workflow keeps itself non-fatal: its steps catch Telegram and composition failures, report them, and end green. The release outcome never depends on the post.
- **Break-glass.** The `deployment_status` path has no bake job. It waits 30 minutes, the same rule as the done-reply (§4.7), then posts only if the production Deployment is still the newest one, is a release record (a `rollback` / `redeploy` record posts nothing), still reads `success`, and is the first successful Deployment of its SHA: no earlier Deployment of that SHA ever reached `success`, including one GitHub has since marked `inactive` because a newer Deployment succeeded (a break-glass re-deploy of a released SHA was announced already). A public post is harder to take back than a chat reply, so its wait is never the shorter of the two.
- **Range.** It is resolved exactly as the digest resolves it, reused, not copied: `resolveReleaseRange` in `tools/ci/post-release-digest.mjs` + the patch-id range of `tools/deploy/release-notes.mjs`. It starts from the previous release that was announced, read from the production Deployments only (release-cycle design §D3a). A release without a tag is therefore not announced twice. The posts of an automatically rolled-back release, which its red bake skipped, go out with the next release. A rollback by hand comes after the posts, so the next release starts from the release that was rolled back and does not repeat them. When the Deployments cannot be read after the retries, or a commit of the range is missing, nothing is sent and the team Mattermost gets the reason and the command that posts this release later.

The composer collects every released PR whose public note is not `none`. It holds back any item that fails the composer check (§5.2) or is malformed; one bad note drops only its own item. No publishable item → no post, exit green. Otherwise it composes one post per item and sends them one after another, in the order in which the PRs were merged. The owner approved this model of a post (2026-12-21):

- The note's headline in bold; it names the change.
- The note's text, once.
- One closing line composed from `Сайт:`: «Работает в Академии.», «Работает на сайте для врачей.» or, for «оба», «Работает и в Академии, и на сайте для врачей.»
- Photos: the `-after` shots in the note's order, or the before/after pair with the before shot first. One photo → `sendPhoto`. 2–10 photos → `sendMediaGroup`, with the text as the first item's caption when it fits 1024 characters; otherwise the text goes as `sendMessage` and the photos follow. More than 10 → several groups, a leftover single photo by `sendPhoto`. Nothing is dropped silently.
- A note whose post is over Telegram's 4096 characters is held back.

A note without a headline (a PR merged before the headline was required) is held back like any malformed one; no headline is invented for it.

**A post that does not go out.** A failed send does not stop the next post. A send without an answer is not repeated by the job: the message may have arrived, and a repeat would publish it twice; only a rate-limit refusal is retried. After the last post the team Mattermost gets one notice that names each such PR with what is known (not published; no answer, so check the channel first; published in part, with the message ids to delete) and the command that posts that PR alone. A post that is in the channel but was not forwarded is named without a command. The job stays green.

The job summary also lists every released PR without a note and the reason its body gives.

Releases with only `none` notes post nothing, so the cadence follows user-visible changes, not deploys. A rollback or an env-change redeploy posts nothing. Held-back items go to the team Mattermost as a notice naming the PR and the reason. The lead posts them with `workflow_dispatch -f sha= -f prs=` once fixed.

The kill switch is the repo variable `PUBLIC_POSTS_ENABLED`: anything but `true` → the job composes in dry run, renders the would-be posts (text, calls, shot names, held-back items) into the job summary and sends nothing, neither the post nor the Mattermost notice. It ships unset. The lead switches it on after the owner has seen the first real composed post in that summary; `--dry-run` (dispatch input `dry_run`) does the same with the switch on. Code and commands: `tools/public-notes/`.

### 5.5 Forward into the team chat

After each channel post, the job forwards its messages into `TEAM_CHAT_ID` (`forwardMessages`), so colleagues see the same posts with its channel attribution. The job log names the message ids of the post and of its copies, so that a wrong post can be removed from both. The channel's linked discussion group is deliberately not used: comments on a public channel's posts land in its discussion group, so linking the team chat would open it to any reader.

**The message for the staff.** When the change also has a side for the staff (a new tab, button or setting in the admin), the lead sends a separate message into the team chat right after the forwarded post: where it is in the admin, the steps, one or two pictures. Its text is ready in the PR body before the merge. It is not part of the public note and never goes into the public channel. (Owner, 2026-12-29.)

## 6. Data handling

- Chat content lives only in Telegram, in `ds-team-desk` and in the owner's workstation scratchpad or export folder. A ds-platform artifact refers to a request only as `Source: team chat request (private desk)`.
- `ds-team-desk` stays private. Its Actions logs print counts and ids only. This repo's workflows print public note content and ids only.
- Screenshots in any answer or post come from golden data, never production.
- The colleagues know the bot reads the chat (§4.1).

## 7. Delivery

Sub-issues of #4669, opened after this document merges:

0. **Setup:** the owner's and the lead's one-time steps of §4.1. Gates the live verification of 1, 2, 3 and 5, not their implementation: the code is tested against a fake Bot API in the pattern of `apps/api/src/materials/telegram/telegram-bot-api.fake.ts`.
1. **Desk inbox and collection:**
   - the log and request records;
   - `collect.mjs` and the desk workflow;
   - `team-chat:pull`, `team-chat:whoami`, `team-chat:file`, `team-chat:import`.
2. **Replies, reactions and triage:** `team-chat:reply`, `team-chat:react`, skill `triage-team-chat`, bootstrap `## Team chat`. Blocked by 1, because it reads 1's record format.
3. **Done reply once live:** the done-reply step. Blocked by 2, because it sends through 2's reply path.
4. **Public note and its gate:**
   - the PR-template section and the structural guard;
   - the merge-gate rule and the Mode (a) check list (§5.2);
   - `public-shot`;
   - the owner's Stage-A pick of the look.
5. **Release public post:** `release-public-post.yml`, the `public-post` job in `deploy-prod.yml`, the composer, the forward, the kill switch. Blocked by 4, because it reads 4's section, shots and `public-note: PASS` line.

Lines 1–3 and 4–5 are independent of each other.

## 8. Considered and not taken

- **Inbox in this repository's Issues** — public; chat content would be published.
- **Plane** (`doctor-school`, self-hosted, private, with an intake queue) — the collector still needs compute, and Plane's intake turns an accepted item into a Plane work item. A code-level outcome would then also become a GitHub Issue, against «code-level → GitHub Issues, never both». A private GitHub repo keeps the inbox in the lead's existing `gh` tooling.
- **Reusing the production API's Telegram poller** (`telegram-update-poller.service.ts`, 048) — it is product code for the feed, inside the production API, and it consumes the feed bot's updates. Team chat content would enter the product database and the production egress from RF (#4173 shows that egress is lossy), for an internal tool.
- **A long-running bot process on a box** — the RF network refuses webhooks, and a polling daemon would add an always-on component and the same RF egress. Hourly Actions polling plus live session pulls meet the 24-hour retention with a wide margin.
- **Collection itself on the stage box** — it would put the bot token and chat content on a box shared by every PR slot. The timer there only starts the workflow (§4.3).
- **GitHub's `schedule:` alone** — it does not start hourly (§4.3).
- **Messages pushed straight into a Claude Code session** — a session ends (restart, memory reaper, night) and its messages would be lost; the session reads the durable inbox instead.
- **Periodic digest** — rejected by the owner (§1).
- **Channel linked to the team chat as its discussion group** — opens the internal chat to the public (§5.5).
