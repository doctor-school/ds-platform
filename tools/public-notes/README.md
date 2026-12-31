# Public release posts (`tools/public-notes/`)

A post is for a reader who has never seen the change. From one post they understand what they can do now, where it is and how it looks. Every rule below follows from that.

One post per changed feature of a production release into the public Telegram channel, each forwarded into the team chat (#4680, #4938). Design: `apps/docs/content/specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md` §5.

## Files

| File                    | Role                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| `release-post.mjs`      | The composer: released PRs → composer check → one post per note → channel + forward → notices. |
| `release-post.test.mjs` | Synthetic PR bodies, shots and reviews; Telegram is `FakeTelegram` (`tools/team-chat/`).       |
| `preview.mjs`           | `pnpm public-note:preview`: the post of one PR as the channel will show it (below).            |
| `preview.test.mjs`      | The printed post, the refusals and the arguments, without GitHub.                              |
| `png-text.mjs`          | The record inside a shot: how it was made.                                                     |
| `public-shot.mjs`       | `pnpm public-shot`: the annotated shots a public note names (below).                           |
| `public-shot.test.mjs`  | Arguments, stand resolution, the overlay, the in-page scroll and clamp, and the run.           |
| `stand-access.mjs`      | The way through the stage gate and the agent-admin sign-in for `public-shot`.                  |
| `stand-access.test.mjs` | The gate and credential reads and the sign-in, against a fake box and page.                    |

It reuses, never copies:

- the released PR set of the Mattermost digest: `resolveReleaseRange` in `tools/ci/post-release-digest.mjs` (from the previous release that was announced, read from the production Deployments) and `releasedPrNumbers` in `tools/deploy/release-notes.mjs` (the patch-id range);
- the public note and its digest: `tools/ci/public-note.mjs`;
- the merge gate's PASS-line rule with the pure-rebase carry: `classifyPublicNoteGate` and `checkRebaseEquivalence` in `tools/gh/mode-a-verdict.mjs`;
- the send path and chat allowlist: `planSend`, `sendPlan` and `forwardSent` in `tools/team-chat/telegram-send.mjs`.

## What it does

1. It resolves the released PRs of the SHA, exactly as the release digest does (`tools/deploy/README.md` → «Release digest»). After an automatic rollback the posts of the rolled-back release, which its red bake skipped, go out with the next release. After a rollback by hand they do not: they are in the channel already.
2. For every PR whose `## Public note (RU)` is not `none` or `none — <reason>` (absent counts as `none`), it runs the composer check (§5.2): the digest recomputed from the PR body as it is now and the shots at the merge SHA must equal the latest `public-note: PASS sha256:<hex>` line of the latest Mode (a) APPROVE, pinned to the merged head or carried to it by a pure rebase. Anything else holds back that item alone, with its reason: no review, a stale line, a malformed note, a missing shot, an unmerged PR or a read failure.
3. It composes one post per note, in the order in which the PRs were merged: the headline in bold, the text once, a closing line composed from `Сайт:` («Работает в Академии.», «Работает на сайте для врачей.» or «Работает и в Академии, и на сайте для врачей.»), and the note's shots (after shots in the note's order; a before shot right ahead of its after shot). A note over Telegram's 4096 characters is held back, never truncated.
4. It sends each post into `PUBLIC_CHANNEL_ID` and forwards its messages into `TEAM_CHAT_ID` (`forwardMessages`) before the next one. A failed post does not stop the next.
5. The team Mattermost gets at most two notices, with PR numbers, reasons and commands, no note text: the held-back items, and the posts that did not go out (below). A run that cannot resolve its range sends one notice instead (below).
6. The job summary also lists every released PR without a note under «Without a public note»: its number and the reason from its `none — <reason>`, or that it gave none.

A PR that changes what a storefront user sees or receives needs the note or `none — <why users will not notice this or need not be told>`; the `product-note` guard (`tools/lint/product-note-lint.ts`) refuses a missing section, a bare `none` and an empty reason there. For the composer, the digest and the merge gate `none — <reason>` is no note.

No publishable item means no post. Every failure is reported (`::warning::`, job summary, Mattermost for a post) and the script exits 0: the release never depends on the post. The Actions log is public, so it carries PR numbers, reasons and message ids only. The composed text (public note content) goes to the job summary.

## The note and its preview

```
Сайт: Академия | Витрина врача | оба
Заголовок: <what changed, up to 80 characters>
<1–3 short sentences to the user>
public-shot: <one to three public-<slug>-after.png | public-<slug>-after.png public-<slug>-before.png>
```

How to write it:

- The first picture answers «where is it»: the whole page or screen with its header and what stands around, and the red frame on the new part. The next one or two answer «what is it»: the new part close up, without a frame. One picture is enough only when the page shot already shows the new part readably, or when the change is the whole page. A page shot of a live room shows a running broadcast, not a black player.
- A picture for each thing the text promises: one to three after shots in this order and in the order of the reader's steps, or a before/after pair of page shots. A text that says «вы увидите, как отвечают коллеги» also shows the results.
- The shots of one post tell one story: the same question, the same choice, the same data from picture to picture.
- The headline and the first sentence do not say the same thing twice.

The `product-note` guard refuses a note without a headline, and «Обновление платформы» or «Витрина врача» in the headline or the text. A PR merged before the headline was required is held back and named in the notice.

The lead reads the post before the merge, exactly as the channel will show it:

```sh
pnpm public-note:preview <PR>                      # the body and shots of the PR head
pnpm public-note:preview <PR> --body-file <file>   # a draft body
```

It numbers the pictures in sending order and says what each one is (page or close-up, with or without the red frame), from the record `public-shot` leaves in the PNG file. A close-up in the first place and a picture without such a record are pointed out. It sends nothing. A note that the composer would hold back for its shape, length or a missing shot prints the reason and exits 1; the review line is not checked here.

## The message for the staff

When the change also has a side for the staff (a new tab, button or setting in the admin), the lead sends a separate message into the team chat right after the forwarded post: where it is in the admin, the steps, one or two pictures (`public-shot --site admin`). The author prepares its text in the PR body, in the Summary, under the line «Message for the staff (RU)». It is not part of the public note and never goes into the public channel; the release job does not send it.

## When it runs

`.github/workflows/release-public-post.yml`:

| Trigger             | Path                                                                                                                                                                                                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workflow_call`     | `deploy-prod.yml` job `public-post`, after a newly recorded release whose bake is green, on the second machine (`bake-again`) when the first one lost its path. A release the bake rolls back is never announced; a rollback or redeploy run posts nothing.                                                       |
| `deployment_status` | The break-glass `pnpm deploy:prod`. It waits 30 minutes. It then posts only if that production Deployment is still the newest, is a release record (not `rollback` / `redeploy`), still reads `success`, and is the first successful Deployment of its SHA (a re-deploy of a released SHA was announced already). |
| `workflow_dispatch` | By hand: `sha` (required), `prs` (only these PRs of that release), `dry_run`.                                                                                                                                                                                                                                     |

## Configuration

| Name                     | Kind                | Use                                                                         |
| ------------------------ | ------------------- | --------------------------------------------------------------------------- |
| `PUBLIC_POSTS_ENABLED`   | repository variable | The kill switch: anything but `true` → dry run. Ships unset.                |
| `TEAM_BOT_TOKEN`         | repository secret   | The team bot (`tools/team-chat/README.md`); an admin of the public channel. |
| `PUBLIC_CHANNEL_ID`      | repository secret   | Bot API id of the public channel (`-100…`).                                 |
| `TEAM_CHAT_ID`           | repository secret   | Bot API id of the team chat; the forward target.                            |
| `MATTERMOST_WEBHOOK_URL` | repository secret   | The notices (the release digest's webhook). Unset → summary only.           |

The workflow's `GITHUB_TOKEN` (read-only) serves `gh`.

## Kill switch and dry run

While `PUBLIC_POSTS_ENABLED` is not `true`, every run composes in dry run and sends nothing: no Telegram call and no Mattermost notice. It writes the would-be posts into the job summary: each post's HTML, Bot API calls and shot names, and the held-back items. `--dry-run` (dispatch input `dry_run`) does the same with the switch on.

The lead switches it on after the owner has seen the first real composed post in a dry-run summary:

```sh
gh variable set PUBLIC_POSTS_ENABLED --body true    # on
gh variable set PUBLIC_POSTS_ENABLED --body false   # off again
```

## Re-posting held-back items

A held-back item is fixed on its PR: correct the note or the shot, then a fresh Mode (a) review posts a new `public-note: PASS` line for the corrected text (`pnpm public-note:digest <PR>`). Then post only those items of the release:

```sh
gh workflow run release-public-post.yml -f sha=<released sha> -f prs=<N>,<M>
gh workflow run release-public-post.yml -f sha=<released sha> -f prs=<N> -f dry_run=true   # look first
```

A PR number that is not in that release is ignored and logged.

## Posts that did not go out

The Mattermost notice names each PR and gives the command for that PR alone. The job repeats a send only when Telegram refused it for its rate limit.

| The notice says        | The channel                         | What to do                                                                                                                         |
| ---------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| «не опубликован»       | The post is not there.              | Fix the reason, run the command.                                                                                                   |
| «Telegram не ответил»  | The post may be there.              | Look at the channel. There: forward it to the team chat by hand. Not there: run the command.                                       |
| «опубликован частично» | The named messages are there.       | Delete them from the channel and their copies from the team chat (photos may be there too if the notice says so), run the command. |
| «опубликован в канале» | The post is there, the copy may not | Forward it by hand if the team chat has no copy; do not re-post.                                                                   |

## When the range is unknown

If the production Deployments cannot be read after the retries, or a commit of the range is not in the local history, nothing is sent: a guessed range would publish a post twice or lose it. The notice «ничего не отправлено» gives the reason and the command that posts this release later (`gh workflow run release-public-post.yml -f sha=<sha>`); a later release does not change its range. After an unread break-glass check it asks to make sure first that the release is live and not yet announced, because a run by hand skips that check.

The Actions log names the message ids of each post and of its copies in the team chat, so a wrong post can be found and deleted in both.

## Local run

```sh
node tools/public-notes/release-post.mjs --sha <sha> --dry-run
```

It needs `gh` auth and the full local history with the SHA in it (a shallow clone gives a wrong range). A dry run needs no Telegram configuration.

## Annotated shots: `pnpm public-shot`

The shots a `## Public note (RU)` names (design §5.1, §5.3), drawn to the owner-approved canvas `design-source/unit-public-shot.dc.html`. Playwright opens one route at 1280 × 800 or 390 × 844, light or dark (the visitor theme choice `ds-theme`), on a stand with golden data. The shot is the page as is, no scrim. When the change is a small part of it, a red frame (`--color-destructive`) goes around each target element and a red caption pill (`--color-destructive` / `--color-destructive-foreground`) on the first frame's top edge. A before/after pair carries neutral «Было» / «Стало» marks (`--color-foreground` on `--color-background`) bottom-right; a lone after shot has no mark and the before shot has no highlight. The overlay reads the page's own design-system tokens; a page that does not define them is refused.

```sh
pnpm public-shot --slug expert-events --site academy --path /experts/<slug> \
  --target "<css selector>" --caption "Новое: ближайшие события" \
  --at pr-<N> [--before main] [--viewport 390] [--theme dark] --pr <N>      # 1. where is it
pnpm public-shot --slug expert-events-card --site academy --path /experts/<slug> \
  --target "<css selector>" --close-up --at pr-<N> --pr <N>                  # 2. what is it
```

- `--at` / `--before`: a stage slot (`main`, `pr-<N>`; its database is cloned from the golden template) or a local stand origin `http(s)://…`. A production host is refused. A slot's `/v1/health` must answer, and the SHA it serves is printed.
- **The gate.** With nothing exported, the tool reads `STAGE_BASE_DOMAIN` and `STAGE_GATE_TOKEN` (those two lines only) from the stage box over ssh and passes the gate with the `ds_stage_gate` cookie, set for the stage base domain only. A complete exported trio `STAGE_BASE_DOMAIN`, `E2E_HTTP_USER`, `E2E_HTTP_PASS` (`tools/staging/README.md`) wins, and the box is then not read for the gate. The pair is sent only to the shot's own stage origin. Without ssh and without the trio the run is refused.
- **The admin.** `--site admin` takes a slot only and signs in as the slot's agent admin (`tools/staging/README.md` → «Agent admin sign-in recipe»); its credentials come from the box over ssh, also when the trio is exported. A code already used in the same 30 seconds is refused by the admin, so the tool waits for the next one. The admin has no dark theme.
- **The red frame only points at a place.** When the targets together cover a third of the shot or more, the new element is the shot itself: no frame, no pill, and `--caption` is not needed. Under a third both are drawn, and a run without `--caption` is refused. The tool prints which it did and why.
- **The page shot** starts at the top of the page and grows downwards, up to two screens, so that the page's heading and the target are in one picture. A target further down is scrolled to, and the tool says that the heading is not in the picture.
- **`--close-up`** takes the target alone with a small margin, without a frame, a pill or `--caption`, at two to four device pixels per pixel, so that it stays sharp at Telegram's 1280 px. A target too tall for one picture is refused; so is `--before`.
- **A page behind a visitor's sign-in**, the live room included, is out of this tool's reach: it signs in to the admin only. Take such a shot in a browser drive of the stand by the same rules and look at it.
- **Several shots of one note**: one run per shot, each with its own `--slug`.
- **The target** is the block or section that changed, not its heading: the caption pill sits on the frame's top edge and covers what lies right above the target and its first line.
- Dates and times the page formats itself render in `ru-RU`, Moscow time, whatever the machine's own settings. A native date input keeps the browser's own placeholder (`yyyy-mm-dd`).
- `--path` is a route of the stand. A path that names another host is refused, and so is a page that redirects to another origin.
- A `DEBUG` value is ignored on a run that holds a stage secret: Playwright's protocol log would print it.
- The before shot takes the after shot's height and scroll position.
- It writes `public-<slug>-after.png`, and with `--before` also `public-<slug>-before.png`, into `.github/ui-evidence/<N>/` (`--pr`) or `--out <dir>`. Nothing is written unless every shot rendered: a target that matches no visible element, a theme the page did not take, missing tokens or a caption wider than the viewport fail the run.
- **A screenshot for a team-chat reply** (design §4.6) goes to a folder outside the repository, and `pnpm team-chat:reply --photo` takes the file. Look at the image before sending it: golden data only.

  ```sh
  pnpm public-shot --slug events --site doctor --path /events --target "[data-testid=events-compact-month]" --caption "Календарь эфиров" --at main --out <scratchpad>/shots
  pnpm public-shot --slug admin-events --site admin --path /events --target "[data-testid=events-filters]" --caption "Поиск и фильтры" --at main --out <scratchpad>/shots
  ```

- Git Bash rewrites a bare `/` argument into a Windows path: run it with `MSYS_NO_PATHCONV=1` there.
