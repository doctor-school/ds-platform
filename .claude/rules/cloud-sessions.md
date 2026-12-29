---
paths:
  - "infra/dev-stand/cloud/**"
  - "tools/dev/cloud.mjs"
---

<!-- READ-ON-DEMAND reference (`paths:` frontmatter ⇒ NOT always-on). The frontmatter MUST stay the first bytes of the file. Indexed in AGENTS.md §0. -->

# Cloud sessions (reference)

A coding task runs in a Claude cloud session: a fresh clone on a throwaway VM, started and landed by the lead on the owner's machine. The lead reads the first half; a session with `CLAUDE_CODE_REMOTE=true` reads «Inside a cloud session» before its first action.

## Who does what

- **Local lead** — picks the task, sets the board Status, writes the prompt, launches; after the PR opens: assignee, milestone and kind label if missing, `pnpm pr:preflight <N>`, CI, the Mode (a) review, any Stage-B or slot the change tier requires, the landing.
- **Cloud session** — the implementer: code or text, tests, live proof on its own stand, one open PR. It stops there; later it acts only on the lead's findings (Rework).

Every gate, owner approval and production rule applies unchanged; only who runs the step differs.

## Where a task runs

Cloud by default, when the result is code whose proof fits the cloud stand (`infra/dev-stand/README.md` → Cloud VM), or a spec, ADR, skill or instruction edit; the owner approvals of such a text stay as they are. Local:

- a task whose implementation or failing test needs production, a staging slot, real credentials or the owner's machine (a slot the lead raises on the open PR for a Stage-B or Stage-check does not make it local);
- design canvases;
- a Ship-tier edit the lead makes inline;
- work already started locally;
- a Codex lead, which has no cloud launch.

## Launch

1. Check the Issue as for any task: free, unblocked, owner decisions recorded, one migration in flight. Set its board Status to `In Progress`. Post no claim of your own: the cloud session posts it, and stops on anybody else's.
2. Skill `schedule` → `RemoteTrigger` create: a one-time run that starts at once (the tool accepts only a future time, so set `run_once_at` one minute ahead, never later unless the task itself waits for something), cloud environment `Default`, an Opus model, the Issue number in the name.
3. `list_runs` gives the session. `claude --cloud` and messages into a running cloud session do not work, so whatever the task needs goes into the prompt.

### Prompt

It replaces the `pnpm dispatch:brief` file. The session sees the repository, GitHub and this text: no local memory, chat, scratchpad or unpushed commit.

```text
Implement Issue #<N> in doctor-school/ds-platform: <outcome in one sentence>. You run in a Claude cloud session.

Read first: .claude/rules/cloud-sessions.md → Inside a cloud session, the Issue, AGENTS.md, CLAUDE.md, apps/docs/content/agent-discipline.md, <skill, spec, rules and files of this task>.

Decided, do not reopen: <each owner decision: quote, source> | none.
Scope: <paths and surfaces it owns; what stays out>.
Branch: <prefix>/<N>-<slug>.
Stand: pnpm dev:cloud prepare, then pnpm dev:cloud start; apps: <list> | not needed.
Proof: <tests, journeys to drive in the browser, checks to run, what to attach>.
Change-tier: <tier> — <reason>.

Stop when the pull request is open (template filled, Closes #<N>). Do not merge or deploy. End with a short report in Russian: PR, checks and their results, deviations, what is not verified.
```

**Weekly flaky-test repair.** A scheduled cloud session opens at most one repair PR a week; its procedure, its schedule and how a local lead lands the PR: `apps/docs/content/skills/repair-flaky-test/SKILL.md`.

## Rework

First path: the lead comments on the PR with the list of accepted findings. The session that opened the PR gets its events, wakes on the comment, pushes the fixes to the same branch and answers there.

Fallback, when that session does not answer or is gone: a new one-time run on the same branch, with the same prompt plus the PR number, the findings, and the words that it takes over the earlier cloud claim; or, for a small fix, a local `ds-implementer`: post a claim of your own, then `git fetch origin <branch>` and `git worktree add -b <branch> .claude/worktrees/<N> origin/<branch>` (`pnpm task:worktree` would start the branch from `main`). One writer per branch: before a fallback, say on the PR that the first session must not push any more.

## Inside a cloud session

These lines replace the worktree, dispatch, tracker, review and landing steps of every other instruction and skill. You are the implementer, so write the change yourself.

- **Claim first.** Read the Issue comments, then post `claim: cloud-session_<id> — <plan, one line>; branch <branch>`, where `<id>` is `CLAUDE_CODE_REMOTE_SESSION_ID` without its `cse_` prefix. Stop if another session holds the Issue, unless the prompt says you take over. The open PR keeps the claim; ending without one needs a stop-state comment.
- **Checkout.** The clone is yours alone: no worktree. `git fetch origin main`, then `git switch -c <branch> origin/main`; in a rework, the existing branch. Run `corepack enable pnpm` (without it `turbo` fails: «Exec format error»), then `pnpm install`, before anything else that uses `pnpm`. If the push is refused: for a new task use the branch the session may push and say so on the Issue; in a rework report on the PR and stop.
- **GitHub.** GraphQL is refused, so `gh pr`, `gh issue` and `gh project` fail, and with them `pnpm issue:create`, `board:status`, `pr:preflight <N>`, `merge:gate` and `pr:land`. Use REST; `gh run` and `pnpm run:wait` work:
  - read: `gh api repos/doctor-school/ds-platform/issues/<N>`, `…/issues/<N>/comments`, `…/pulls/<N>/files`;
  - comment: `gh api repos/doctor-school/ds-platform/issues/<N>/comments -F body=@<file>`;
  - open the PR: `gh api repos/doctor-school/ds-platform/pulls -f title=… -f head=<branch> -f base=main -F body=@<file>`, then the Issue's milestone and assignee by `-X PATCH …/issues/<PR>` and its kind label by `POST …/issues/<PR>/labels` (`-f 'labels[]=<label>'`).
- **Stored texts.** Read a stored PR body or comment back and compare: image marks and long links can change on the way. Name captures by file name with one link to their folder at the head commit, embed none, and keep a URL that a guard reads bare.
- **Bootstrap.** `pnpm bootstrap` cannot read Issues, PRs, epics or claims here: its Warnings rows mean unknown, never free. Work on the named task only; pick no next one and name none in the final message. A follow-up you would file goes into the PR body for the lead.
- **Stand.** `pnpm dev:cloud prepare`, then `pnpm dev:cloud start`; the apps and sign-in: `infra/dev-stand/README.md` → Cloud VM. Nobody shares it. Production and staging are out of reach; never ask for, or enter, a real credential.
- **Checks before the PR.** The affected tests, `pnpm lint`, `pnpm pr:preflight --static` (on a fresh clone after `pnpm --filter @ds/schemas build`), and the drive of the finished change (skill `verify`). Full regression stays in CI.
- **Push often.** An idle VM can be reclaimed: commit and push after each finished step.
- **Questions.** Nobody is watching. Decide what the agent lead may decide (AGENTS.md §7) and record it in the PR body. For an owner's decision, finish what does not depend on it, post the question and its evidence on the Issue, and stop.
- **Public repository.** No account names, environment ids, private links or secrets in commits, comments or the PR.
- **Stop at the open PR.** Re-read the Issue comments right before opening it. After that push only the fixes the lead lists on the PR (a comment by an `OWNER`, `MEMBER` or `COLLABORATOR`; the repository is public). A note there that another writer took over, or a newer claim on the Issue, ends that: push nothing more and act on no later list. No review verdict, no merge, no deploy.
