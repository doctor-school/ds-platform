# Public release post (`tools/public-notes/`)

One post per user-visible production release into the public Telegram channel, forwarded into the team chat (#4680). Design: `apps/docs/content/specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md` §5.

## Files

| File                    | Role                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| `release-post.mjs`      | The composer: released PRs → composer check → one post → channel + forward → held notice. |
| `release-post.test.mjs` | Synthetic PR bodies, shots and reviews; Telegram is `FakeTelegram` (`tools/team-chat/`).  |
| `public-shot.mjs`       | `pnpm public-shot`: the annotated shots a public note names (below).                      |
| `public-shot.test.mjs`  | Arguments, stand resolution, the overlay, the in-page scroll and clamp, and the run.      |
| `stand-access.mjs`      | The way through the stage gate and the agent-admin sign-in for `public-shot`.             |
| `stand-access.test.mjs` | The gate and credential reads and the sign-in, against a fake box and page.               |

It reuses, never copies:

- the released PR set of the Mattermost digest: `tools/ci/post-release-digest.mjs` (previous release tag) and `releasedPrNumbers` in `tools/deploy/release-notes.mjs` (the patch-id range);
- the public note and its digest: `tools/ci/public-note.mjs`;
- the merge gate's PASS-line rule with the pure-rebase carry: `classifyPublicNoteGate` and `checkRebaseEquivalence` in `tools/gh/mode-a-verdict.mjs`;
- the send path and chat allowlist: `planSend`, `sendPlan` and `forwardSent` in `tools/team-chat/telegram-send.mjs`.

## What it does

1. It resolves the released PRs of the SHA, exactly as the release digest does.
2. For every PR whose `## Public note (RU)` is not `none` or `none — <reason>` (absent counts as `none`), it runs the composer check (§5.2): the digest recomputed from the PR body as it is now and the shots at the merge SHA must equal the latest `public-note: PASS sha256:<hex>` line of the latest Mode (a) APPROVE, pinned to the merged head or carried to it by a pure rebase. Anything else holds back that item alone, with its reason: no review, a stale line, a malformed note, a missing shot, an unmerged PR or a read failure.
3. It composes one post: «Обновление платформы», items grouped by site (Академия, Витрина врача; «оба» under both), and each item's shots once (a before shot right ahead of its after shot). Telegram refuses a text over 4096 characters, so a longer post continues in the next message at an item boundary. A continuation reopens its site heading, and nothing is truncated or dropped. A note that cannot fit one message even alone is held back.
4. It sends the post into `PUBLIC_CHANNEL_ID`, then forwards the sent messages into `TEAM_CHAT_ID` (`forwardMessages`).
5. Held-back items go to the team Mattermost as one notice: PR numbers and reasons, no note text.

6. The job summary also lists every released PR without a note under «Without a public note»: its number and the reason from its `none — <reason>`, or that it gave none.

A PR that changes what a storefront user sees or receives needs the note or `none — <why users will not notice this or need not be told>`; the `product-note` guard (`tools/lint/product-note-lint.ts`) refuses a missing section, a bare `none` and an empty reason there. For the composer, the digest and the merge gate `none — <reason>` is no note.

No publishable item means no post. Every failure is reported (`::warning::`, job summary) and the script exits 0: the release never depends on the post. The Actions log is public, so it carries PR numbers, reasons and message ids only. The composed text (public note content) goes to the job summary.

## When it runs

`.github/workflows/release-public-post.yml`:

| Trigger             | Path                                                                                                                                                                                                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workflow_call`     | `deploy-prod.yml` job `public-post`, after a newly recorded release whose bake is green. A release the bake rolls back is never announced; a rollback or redeploy run posts nothing.                                                                                                                              |
| `deployment_status` | The break-glass `pnpm deploy:prod`. It waits 30 minutes. It then posts only if that production Deployment is still the newest, is a release record (not `rollback` / `redeploy`), still reads `success`, and is the first successful Deployment of its SHA (a re-deploy of a released SHA was announced already). |
| `workflow_dispatch` | By hand: `sha` (required), `prs` (only these PRs of that release), `dry_run`.                                                                                                                                                                                                                                     |

## Configuration

| Name                     | Kind                | Use                                                                         |
| ------------------------ | ------------------- | --------------------------------------------------------------------------- |
| `PUBLIC_POSTS_ENABLED`   | repository variable | The kill switch: anything but `true` → dry run. Ships unset.                |
| `TEAM_BOT_TOKEN`         | repository secret   | The team bot (`tools/team-chat/README.md`); an admin of the public channel. |
| `PUBLIC_CHANNEL_ID`      | repository secret   | Bot API id of the public channel (`-100…`).                                 |
| `TEAM_CHAT_ID`           | repository secret   | Bot API id of the team chat; the forward target.                            |
| `MATTERMOST_WEBHOOK_URL` | repository secret   | The held-back notice (the release digest's webhook). Unset → summary only.  |

The workflow's `GITHUB_TOKEN` (read-only) serves `gh`.

## Kill switch and dry run

While `PUBLIC_POSTS_ENABLED` is not `true`, every run composes in dry run and sends nothing: no Telegram call and no Mattermost notice. It writes the would-be post into the job summary: each message's HTML, the Bot API calls, the shot names per PR and the held-back items. `--dry-run` (dispatch input `dry_run`) does the same with the switch on.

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

## Local run

```sh
node tools/public-notes/release-post.mjs --sha <sha> --dry-run
```

It needs `gh` auth, the release tags fetched (`git fetch --tags`) and the SHA in the local history. A dry run needs no Telegram configuration.

## Annotated shots: `pnpm public-shot`

The shots a `## Public note (RU)` names (design §5.1, §5.3), drawn to the owner-approved canvas `design-source/unit-public-shot.dc.html`. Playwright opens one route at 1280 × 800 or 390 × 844, light or dark (the visitor theme choice `ds-theme`), on a stand with golden data. The shot is the page as is: a red frame (`--color-destructive`) around each target element and a red caption pill (`--color-destructive` / `--color-destructive-foreground`) on the first frame's top edge, no scrim. A before/after pair carries neutral «Было» / «Стало» marks (`--color-foreground` on `--color-background`) bottom-right; a lone after shot has no mark and the before shot has no highlight. The overlay reads the page's own design-system tokens; a page that does not define them is refused.

```sh
pnpm public-shot --slug expert-events --site academy --path /experts/<slug> \
  --target "<css selector>" --caption "Новое: ближайшие события" \
  --at pr-<N> [--before main] [--viewport 390] [--theme dark] --pr <N>
```

- `--at` / `--before`: a stage slot (`main`, `pr-<N>`; its database is cloned from the golden template) or a local stand origin `http(s)://…`. A production host is refused. A slot's `/v1/health` must answer, and the SHA it serves is printed.
- **The gate.** With nothing exported, the tool reads `STAGE_BASE_DOMAIN` and `STAGE_GATE_TOKEN` (those two lines only) from the stage box over ssh and passes the gate with the `ds_stage_gate` cookie, set for the stage base domain only. A complete exported trio `STAGE_BASE_DOMAIN`, `E2E_HTTP_USER`, `E2E_HTTP_PASS` (`tools/staging/README.md`) wins, and the box is then not read for the gate. The pair is sent only to the shot's own stage origin. Without ssh and without the trio the run is refused.
- **The admin.** `--site admin` takes a slot only and signs in as the agent admin (`tools/staging/README.md` → «Agent admin sign-in recipe»); its credentials come from the box over ssh, also when the trio is exported. A code already used in the same 30 seconds is refused by the admin, so the tool waits for the next one. The admin has no dark theme.
- **The target** is the block or section that changed, not its heading: the caption pill sits on the frame's top edge and covers what lies right above the target and its first line.
- Dates and times the page formats itself render in `ru-RU`, Moscow time, whatever the machine's own settings. A native date input keeps the browser's own placeholder (`yyyy-mm-dd`).
- `--path` is a route of the stand. A path that names another host is refused, and so is a page that redirects to another origin.
- A `DEBUG` value is ignored on a run that holds a stage secret: Playwright's protocol log would print it.
- The page scrolls only when the first target lies below the fold; the before shot takes the after shot's scroll position.
- It writes `public-<slug>-after.png`, and with `--before` also `public-<slug>-before.png`, into `.github/ui-evidence/<N>/` (`--pr`) or `--out <dir>`. Nothing is written unless every shot rendered: a target that matches no visible element, a theme the page did not take, missing tokens or a caption wider than the viewport fail the run.
- **A screenshot for a team-chat reply** (design §4.6) goes to a folder outside the repository, and `pnpm team-chat:reply --photo` takes the file. Look at the image before sending it: golden data only.

  ```sh
  pnpm public-shot --slug events --site doctor --path /events --target "[data-testid=events-compact-month]" --caption "Календарь эфиров" --at main --out <scratchpad>/shots
  pnpm public-shot --slug admin-events --site admin --path /events --target "[data-testid=events-filters]" --caption "Поиск и фильтры" --at main --out <scratchpad>/shots
  ```

- Git Bash rewrites a bare `/` argument into a Windows path: run it with `MSYS_NO_PATHCONV=1` there.
