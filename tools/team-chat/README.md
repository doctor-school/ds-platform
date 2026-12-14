# tools/team-chat — the team chat desk

Collects the team's Telegram chat into a private inbox, so the lead triages what colleagues ask without anyone copying messages by hand. Design: [team chat desk and public release channel](../../apps/docs/content/specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md) (§4 chat desk, §6 data handling).

**This repository is public.** Chat content (message text, colleagues' names, attachments) never lands in it: the inbox is the private repo `doctor-school/ds-team-desk`, these tools print counts and ids only, and their tests use synthetic fixtures. Never paste a chat message into an Issue, PR, commit or log of ds-platform.

## Files

| File                | What it does                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `desk-records.mjs`  | The desk record formats (§4.2): the header line `tg:<chat_id>:<message_id>[@<edit_date>] · <ISO time> · <author> · reply-to:<id\|—> · media:<kind:ref,…\|—>`, the `log: YYYY-MM-DD` / `log: history` titles, the `log` label, the request state labels (`triage`, `answered`, `proposal`, `declined`, `accepted`, `in-work`, `awaiting-release`), the sent record (below). Every desk tool reads and writes through it. |
| `collect.mjs`       | Collection (§4.3): `getUpdates` → one comment per message or edit on the day log → offset confirmed only past what was written. Idempotent; a group upgrade fails the run naming the new id (exit 3).                                                                                                                                                                                                                   |
| `import.mjs`        | One-off history import from a Telegram Desktop export (§4.4) into `log: history`. Refusals exit 2 with nothing written.                                                                                                                                                                                                                                                                                                 |
| `whoami.mjs`        | The bot's id and the id and type of each chat it has pending updates from (no titles, no usernames); confirms nothing.                                                                                                                                                                                                                                                                                                  |
| `file.mjs`          | Downloads one attachment by `file_id` into a folder outside any git working tree.                                                                                                                                                                                                                                                                                                                                       |
| `telegram-send.mjs` | The one send path of the bot (reply, done reply, public post) — see below.                                                                                                                                                                                                                                                                                                                                              |
| `reply.mjs`         | `team-chat:reply` (§4.6): checks the request, the text file (outside any git tree) and the photos, sends into `TEAM_CHAT_ID` as a reply, then records a `sent:reply` comment on the request. A send failing part-way still records what reached the chat. When the record itself fails, the error names the sent ids: record them by hand, never send again.                                                            |
| `done-reply.mjs`    | The done reply once live (§4.7), the desk job's second step — see below.                                                                                                                                                                                                                                                                                                                                                |
| `react.mjs`         | `team-chat:react` (§4.6): one standard-emoji reaction in `TEAM_CHAT_ID` from the allowlist 👀 👌 — the two marks the chat allows (§4.1); a bot keeps one reaction per message, so another mark would replace 👀.                                                                                                                                                                                                        |
| `clients.mjs`       | Telegram and GitHub clients (injectable `fetch`), retry with capped backoff, configuration, the git-working-tree check.                                                                                                                                                                                                                                                                                                 |
| `fakes.mjs`         | In-process Telegram and desk doubles for the tests.                                                                                                                                                                                                                                                                                                                                                                     |
| `desk/desk.yml`     | Source of the `ds-team-desk` desk workflow (hourly collection, then done replies). It runs in ds-team-desk, not here.                                                                                                                                                                                                                                                                                                   |
| `timer/`            | The systemd timer, service and dispatch script that start the desk workflow hourly from the stage box, and their installer `install.mjs` — see «The hourly timer».                                                                                                                                                                                                                                                      |

The tools use Node built-ins only, so the desk workflow runs them from a bare checkout without `pnpm install`.

## Commands

```sh
pnpm team-chat:pull                                   # live session: long poll (≤25 s), then drain
pnpm team-chat:whoami                                 # bot id + chat ids (setup: find TEAM_CHAT_ID)
pnpm team-chat:file <file_id> <scratchpad-dir>        # fetch one attachment named in a log header
pnpm team-chat:import --export <folder>/result.json   # once: the history before the bot joined
pnpm team-chat:reply --request <N> --to <message_id> --text-file <f> [--photo <png|jpg> …] [--dry-run]
pnpm team-chat:react --to <message_id> --emoji 👀    # 👀 taken · 👌 done and live
pnpm team-chat:timer [--token-file <f>]               # install or refresh the hourly timer on the stage box
node tools/team-chat/collect.mjs                      # what the desk job runs: timeout=0, drain only
node tools/team-chat/done-reply.mjs                   # the desk job's second step (needs the git history)
node --test tools/team-chat/*.test.mjs                # tests (also part of pnpm test:tools)
```

A session runs `team-chat:pull`, `team-chat:reply` and `team-chat:react` only on the owner's command in that session; the commands, what each may send and the triage procedure are in the project skill [`triage-team-chat`](../../apps/docs/content/skills/triage-team-chat/SKILL.md). Run `team-chat:pull` from the main tree of a lead session; `pnpm bootstrap` prints `## Team chat` (untriaged messages of open logs, requests in `proposal`, in `awaiting-release`) when the desk is readable, and nothing otherwise. When the last successful desk run is older than 3 hours, or there is none, the section adds a warning naming the timer. «the last desk run could not be read» means the desk answered but its run list did not (a timeout, or a `gh` account without access to Actions there): check with `gh run list -R doctor-school/ds-team-desk`.

## Sending: `telegram-send.mjs`

Every message, photo, forward and reaction of the bot goes through this module; the done reply (§4.7) and the public post composer (§5.4) import it.

A highlighted screenshot for `--photo`: `pnpm public-shot` (`tools/public-notes/README.md` → Annotated shots), storefront or admin page of slot `main`, written outside the repository.

| Export                                                                | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assertAllowedChat(chatId, config)`                                   | Throws `SendError` unless `chatId` is `config.chatId` (`TEAM_CHAT_ID`) or `config.publicChannelId` (`PUBLIC_CHANNEL_ID`); an unset id matches nothing.                                                                                                                                                                                                                                                                                                     |
| `escapeHtml(text)`                                                    | Escapes `& < > "` for `parse_mode: HTML`.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `planSend({ text \| html, photos })`                                  | Pure. Ordered steps `sendMessage` / `sendPhoto` / `sendMediaGroup` by §5.4: one photo → `sendPhoto`, 2–10 → a media group, more → groups of 10 and a leftover `sendPhoto`; the text is the first photo call's caption when it fits 1024, else a `sendMessage` first. `text` is plain (escaped here); `html` is pre-built safe HTML, measured by its visible text (tags alone are no text). Over 4096 or empty → `SendError`; nothing truncated or dropped. |
| `sendPlan(telegram, plan, { chatId, replyTo, config })`               | Checks the chat, runs the plan with `reply_parameters` on the first call and HTML parse mode, returns every sent message id in order. Retries only a 429; a failure mid-plan throws `SendError` with `.sent` = the ids already in the chat.                                                                                                                                                                                                                |
| `forwardSent(telegram, { fromChatId, toChatId, messageIds, config })` | Checks both chats, forwards the ids in ascending order with `forwardMessages` (100 per call) and returns the ids of the copies. Retries only a 429; a failure throws `SendError` with `.sent` = the copies already forwarded. The public post's forward into the team chat (§5.5).                                                                                                                                                                         |
| `describePlan(plan)`                                                  | `["sendMessage", "sendMediaGroup(3)"]` for dry runs and logs.                                                                                                                                                                                                                                                                                                                                                                                              |
| `sentPhotoCount(plan, sentCount)`                                     | The photos among the first `sentCount` ids of a plan — the `photos:<n>` of a sent record counts what reached the chat.                                                                                                                                                                                                                                                                                                                                     |
| `recordSent(desk, request, body, ids)`                                | Writes the sent record; a failure throws `UnrecordedSendError` (a `SendError`) whose message names the sent ids, so they are recorded by hand, never sent again.                                                                                                                                                                                                                                                                                           |
| `TEXT_LIMIT`, `CAPTION_LIMIT`, `MEDIA_GROUP_MAX`, `SendError`         | 4096, 1024, 10; the error carries `sent` and exit code 2.                                                                                                                                                                                                                                                                                                                                                                                                  |

Photos are local file paths; the Telegram client uploads them as multipart (`FormData`, Node built-in).

**Sent record** (`desk-records.mjs` `buildSentRecord` / `parseSentRecord`): one comment on the request Issue per send — the header line `sent:<reply|done> · chat:<chat_id> · ids:<message_id,…> · reply-to:<message_id|—> · photos:<n> · <ISO time>`, then the text as written (before escaping). `done` is the done reply once live (§4.7).

## Done reply: `done-reply.mjs`

The desk job runs it after collection; it keeps no state of its own. Each run:

1. **Production SHA.** The newest `production` Deployment of ds-platform that ever reached `success` (`tools/deploy/deployment-record.mjs` `deploymentEverSucceeded`: GitHub marks a success `inactive` once a newer one succeeds) and that counts. Any record counts only when its SHA is the one production serves (`version` at `https://api.doctor.school/v1/health`) or an ancestor of it, so a release rolled off by a rollback recorded as `error` / `failure`, or by a break-glass one, which writes no record, is passed over. When health cannot be read or names no full SHA, nothing is checked or sent and the output says why. Within that, a rollback or redeploy record (payload `kind`) counts at once. A release written by Actions counts once its `deploy-prod.yml` run has completed with `bake` concluded `success` and `auto-rollback` `skipped`: a red bake also ends `bake` `success` (output `verdict=red`) and runs `auto-rollback`, which may only notify and write no newer record; a run in progress has not listed `bake` yet. The run is the newest release run of the SHA, automatic or manual, started before the record; its title (the workflow's `run-name`) is read by `tools/deploy/auto-deploy.mjs` `parseDeployRunTitle`; a run concluded `success` with no `bake` job comes from before the bake existed and counts as baked. A break-glass release (a record not written by `github-actions[bot]`) counts once it is 30 min old with no other record written in those 30 min. Until the newest release counts, the newest older record that does is used.
2. **Each open `awaiting-release` request.** The body line `ds-platform: #N` names the Issue. Its merged closing PRs (GraphQL `closedByPullRequestsReferences`) give the squash commits. The change is live when every one of them is an ancestor of the production SHA or has a patch-equivalent commit there (`git cherry`, parsed by `tools/deploy/release-notes.mjs` `parseCherryVerbose`).
3. **Live → reply.** The `## Done reply` section is the reply. A line that is only a `.github/ui-evidence/<PR>/<file>.png|jpg` path (a list item or in backticks is fine) is a screenshot, read at that PR's merge commit; every other line is the text. The reply goes into the thread of the request's first `sent:reply` record, else the first team-chat message key `tg:<chat>:<id>` in the body. It is sent through `telegram-send.mjs`, recorded as `sent:done`, then the step sets 👌 on that message and closes the request. A request that already carries a `sent:done` record is never sent again (a run that stopped between send and close); the step only sets 👌 and closes it. A failed `sent:done` write after a send is retried on any error (up to 4 attempts), since a duplicate record is harmless and a repeated chat message is not.

Output: the production SHA (or why there is none to judge by) and the counts checked / live / sent / finished-after-earlier-send / not-yet-live / failed / skipped by reason (`not-a-request`, `no-issue`, `no-done-reply`, `no-merged-pr`, `no-thread`, `screenshot-missing`). A failed request is named by its desk number with the error (ids and statuses only); the run then exits 1 and goes on with the other requests first.

## Configuration

| Variable            | Meaning                                                                           | Where it comes from                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `TEAM_BOT_TOKEN`    | The team bot's token (privacy mode off, member of the chat)                       | env; on a workstation else `~/.ds-platform/.env.local`                                                               |
| `TEAM_CHAT_ID`      | Bot API id of the team chat (`-100…` for a supergroup)                            | env; on a workstation else `~/.ds-platform/.env.local`                                                               |
| `PUBLIC_CHANNEL_ID` | Bot API id of the public release channel; the only other chat the bot may post to | env; on a workstation else `~/.ds-platform/.env.local` (optional)                                                    |
| `DESK_REPO`         | The private inbox repo                                                            | env; else `~/.ds-platform/.env.local`; default `doctor-school/ds-team-desk` (`pnpm bootstrap` reads it the same way) |
| `PLATFORM_REPO`     | The repo whose production Deployments and Issues the done reply reads             | default `doctor-school/ds-platform`                                                                                  |
| `GH_TOKEN`          | Issues read/write on the desk repo; public reads of ds-platform                   | the desk workflow's `GITHUB_TOKEN`; on a workstation else `gh auth token`                                            |

`DS_PLATFORM_ENV_FILE` points the tools at another env file.

## Installing the desk workflow

Once, set the desk repo's secrets:

```sh
gh secret set TEAM_BOT_TOKEN -R doctor-school/ds-team-desk
gh secret set TEAM_CHAT_ID -R doctor-school/ds-team-desk
```

Then install (or update) the workflow from a ds-platform checkout of `main`. The `gh` token needs the `workflow` scope:

```sh
sha=$(gh api repos/doctor-school/ds-team-desk/contents/.github/workflows/desk.yml --jq .sha 2>/dev/null); gh api -X PUT repos/doctor-school/ds-team-desk/contents/.github/workflows/desk.yml -f message="desk: workflow from ds-platform $(git rev-parse --short HEAD)" -f content="$(base64 -w0 tools/team-chat/desk/desk.yml)" ${sha:+-f sha="$sha"}
```

Re-run it whenever `desk/desk.yml` changes on `main`. The workflow itself always runs the collector and the done reply from ds-platform `main`.

## The hourly timer

`ds-team-desk-dispatch.timer` on the stage box `ds-stage-1` starts the desk workflow at minute 17 of every hour through the `workflow_dispatch` API; the workflow's own `schedule:` is only the fallback (design §4.3). The box holds no bot token and no chat content.

**Token.** A fine-grained GitHub token: resource owner `doctor-school`, only the repository `ds-team-desk`, repository permission Actions «Read and write» (Metadata «Read-only» comes with it), nothing else. Save the value as the only line of `~/.ds-platform/team-desk-dispatch.token` on the workstation. On the box it lives in `/etc/ds-platform/team-desk-dispatch.token` (root, 0600) and reaches the service as a systemd credential.

```sh
pnpm team-chat:timer --token-file ~/.ds-platform/team-desk-dispatch.token   # first install, and every token rotation
pnpm team-chat:timer                                                        # refresh the script and units after a change here
```

The command is repeatable and ends by starting the service once: exit 0 means GitHub accepted one start. Delete the workstation file afterwards. The token expires on the date chosen at creation; the sign is `refused (HTTP 401)` in the journal and the warning in `pnpm bootstrap`.

```sh
ssh ds-stage-1 'systemctl list-timers ds-team-desk-dispatch.timer; sudo journalctl -u ds-team-desk-dispatch -n 20 --no-pager'
```

To remove it, run `sudo systemctl disable --now ds-team-desk-dispatch.timer` on the box and delete the token file and the token itself on GitHub. A rebuilt box has neither the timer nor the token: install again with a new token (`infra/deploy/compose/stg-infra/README.md` → «Prerequisites» step 6).

## Token rotation

The bot token lives in three places (§3). Rotation updates all three:

1. BotFather → `/revoke` for the team bot → the new token.
2. `gh secret set TEAM_BOT_TOKEN -R doctor-school/ds-platform` — public release posts.
3. `gh secret set TEAM_BOT_TOKEN -R doctor-school/ds-team-desk` — hourly collection and done-replies.
4. `TEAM_BOT_TOKEN=` in the owner's workstation `~/.ds-platform/.env.local` — live pulls and replies.

Then run `pnpm team-chat:whoami` (workstation) and the desk workflow by hand (`gh workflow run desk -R doctor-school/ds-team-desk`) to confirm both answer.

## When the collector fails

- **No desk run for over 3 hours** (the `pnpm bootstrap` warning): read the timer's journal (above). `HTTP 401` — the token expired or was revoked: create a new one and install it. `HTTP 403` / `404` — its repository or permission is wrong. No entries — the box or the timer is down. If the journal shows accepted starts, the workflow itself fails: `gh run list -R doctor-school/ds-team-desk`.
- **Exit 3, «the chat was upgraded to a supergroup»:** the group's id changed. Set `TEAM_CHAT_ID` to the id the message names in the desk secrets and in `.env.local`, then run again. Nothing after the upgrade was written or confirmed.
- **A conflict (409):** another consumer polled at the same time; the collector retries with backoff and its writes are idempotent. A persisting 409 «webhook is active» means a webhook was set on the bot — remove it (`deleteWebhook`).
- **A failed write:** the update stays unconfirmed and the next run writes it; Telegram keeps it for 24 hours.
