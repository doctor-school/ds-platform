# tools/team-chat — the team chat desk

Collects the team's Telegram chat into a private inbox, so the lead triages what colleagues ask without anyone copying messages by hand. Design: [team chat desk and public release channel](../../apps/docs/content/specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md) (§4 chat desk, §6 data handling).

**This repository is public.** Chat content (message text, colleagues' names, attachments) never lands in it: the inbox is the private repo `doctor-school/ds-team-desk`, these tools print counts and ids only, and their tests use synthetic fixtures. Never paste a chat message into an Issue, PR, commit or log of ds-platform.

## Files

| File               | What it does                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `desk-records.mjs` | The desk record formats (§4.2): the header line `tg:<chat_id>:<message_id>[@<edit_date>] · <ISO time> · <author> · reply-to:<id\|—> · media:<kind:ref,…\|—>`, the `log: YYYY-MM-DD` / `log: history` titles, the `log` label, the request state labels (`triage`, `answered`, `proposal`, `declined`, `accepted`, `in-work`, `awaiting-release`). Every desk tool reads and writes through it. |
| `collect.mjs`      | Collection (§4.3): `getUpdates` → one comment per message or edit on the day log → offset confirmed only past what was written. Idempotent; a group upgrade fails the run naming the new id (exit 3).                                                                                                                                                                                          |
| `import.mjs`       | One-off history import from a Telegram Desktop export (§4.4) into `log: history`. Refusals exit 2 with nothing written.                                                                                                                                                                                                                                                                        |
| `whoami.mjs`       | The bot's id and the ids/titles of chats it has pending updates from; confirms nothing.                                                                                                                                                                                                                                                                                                        |
| `file.mjs`         | Downloads one attachment by `file_id` into a folder outside any git working tree.                                                                                                                                                                                                                                                                                                              |
| `clients.mjs`      | Telegram and GitHub clients (injectable `fetch`), retry with capped backoff, configuration, the git-working-tree check.                                                                                                                                                                                                                                                                        |
| `fakes.mjs`        | In-process Telegram and desk doubles for the tests.                                                                                                                                                                                                                                                                                                                                            |
| `desk/desk.yml`    | Source of the `ds-team-desk` desk workflow (hourly collection). It runs in ds-team-desk, not here.                                                                                                                                                                                                                                                                                             |

The tools use Node built-ins only, so the desk workflow runs them from a bare checkout without `pnpm install`.

## Commands

```sh
pnpm team-chat:pull                                   # live session: long poll (≤25 s), then drain
pnpm team-chat:whoami                                 # bot id + chat ids (setup: find TEAM_CHAT_ID)
pnpm team-chat:file <file_id> <scratchpad-dir>        # fetch one attachment named in a log header
pnpm team-chat:import --export <folder>/result.json   # once: the history before the bot joined
node tools/team-chat/collect.mjs                      # what the desk cron runs: timeout=0, drain only
node --test tools/team-chat/*.test.mjs                # tests (also part of pnpm test:tools)
```

Run `team-chat:pull` from the main tree of a lead session. A session that watches the chat runs it under a self-paced `/loop`.

## Configuration

| Variable         | Meaning                                                     | Where it comes from                                                       |
| ---------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| `TEAM_BOT_TOKEN` | The team bot's token (privacy mode off, member of the chat) | env; on a workstation else `~/.ds-platform/.env.local`                    |
| `TEAM_CHAT_ID`   | Bot API id of the team chat (`-100…` for a supergroup)      | env; on a workstation else `~/.ds-platform/.env.local`                    |
| `DESK_REPO`      | The private inbox repo                                      | default `doctor-school/ds-team-desk`                                      |
| `GH_TOKEN`       | Issues read/write on the desk repo                          | the desk workflow's `GITHUB_TOKEN`; on a workstation else `gh auth token` |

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

Re-run it whenever `desk/desk.yml` changes on `main`. The workflow itself always runs the collector from ds-platform `main`.

## Token rotation

The bot token lives in three places (§3). Rotation updates all three:

1. BotFather → `/revoke` for the team bot → the new token.
2. `gh secret set TEAM_BOT_TOKEN -R doctor-school/ds-platform` — public release posts.
3. `gh secret set TEAM_BOT_TOKEN -R doctor-school/ds-team-desk` — hourly collection and done-replies.
4. `TEAM_BOT_TOKEN=` in the owner's workstation `~/.ds-platform/.env.local` — live pulls and replies.

Then run `pnpm team-chat:whoami` (workstation) and the desk workflow by hand (`gh workflow run desk -R doctor-school/ds-team-desk`) to confirm both answer.

## When the collector fails

- **Exit 3, «the chat was upgraded to a supergroup»:** the group's id changed. Set `TEAM_CHAT_ID` to the id the message names in the desk secrets and in `.env.local`, then run again. Nothing after the upgrade was written or confirmed.
- **A conflict (409):** another consumer polled at the same time; the collector retries with backoff and its writes are idempotent. A persisting 409 «webhook is active» means a webhook was set on the bot — remove it (`deleteWebhook`).
- **A failed write:** the update stays unconfirmed and the next run writes it; Telegram keeps it for 24 hours.
