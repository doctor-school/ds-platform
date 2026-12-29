## Summary

<!-- 1-3 sentences: what changed and why -->

## Product note (RU)

<!--
2-4 sentences of the USER-VISIBLE change, in plain product Russian — what a person
would actually notice, naming the product entity (the webinar, the doctor's
registration, the admin's event form), no engineering jargon. This is the SINGLE
source of truth: on merge it is posted to the team's Mattermost channel and it IS
the session report's «Для пользователя» paragraph (skill `report-task-outcome`) —
author it once, mirror it here.

Write `none` for an internal-only PR (chore / CI / refactor / deps) — but `none`
on a `feature`/`bug`-labeled PR fails the `product-note` guard.

RU prose only: evidence / marker lines (`registry-research:`, `ui-*:`, `Stage-B*:`)
go under `## Delivery evidence` — the `product-note-boundary` guard fails them here.
-->

none

## Public note (RU)

<!--
What the site's users read in the public release channel. Keep `none` when the PR
changes nothing a storefront user sees or receives (`apps/doctor`, `apps/portal`,
`apps/login`, shared UI packages, e-mail and SMS texts). When it does, the
`product-note` guard refuses a bare `none`: write the note, or
`none — <why users will not notice this or need not be told>`.

The note is exactly four parts:

Сайт: Академия | Витрина врача | оба
Заголовок: <what changed, up to 80 characters, the bold first line of the post>
1–3 short sentences to the user, «вы»: what changed for you and where to find it.
public-shot: <one to three public-<slug>-after.png | public-<slug>-after.png public-<slug>-before.png>

From one post a reader who has never seen the change understands what they can do now,
where it is and how it looks. So the first picture is the page with the new part in a red
frame («where is it»), the next one or two show that part close up without a frame («what
is it»); one picture is enough only when the page shot shows the new part readably or the
whole page is new. A live room is shot with a running broadcast, not a black player. Each
thing the text promises has its picture; the pictures tell one story (same question, same choice,
same data); the headline and the first sentence do not say the same thing twice.

Each note becomes one post of its own. The line that says on which site it works is
added from `Сайт:`; do not write it. Neither «Обновление платформы» nor «Витрина
врача» may stand in the headline or the text. Read the post as the channel will show
it: `pnpm public-note:preview <PR>`.

The named shots live in `.github/ui-evidence/<PR>/` (the `product-note` guard checks
the shape and the shots). A real note merges only with a head-pinned Mode (a) review
carrying `public-note: PASS sha256:<hex>` (`pnpm public-note:digest <PR>`), whatever
the tier; editing the note or a shot after that review needs a new line.
-->

none

## Linked

- Closes #<issue-number> (or "Relates #N" if partial; a Ship PR without an owner Issue: "Refs #<epic>")
- Spec: <link to apps/docs/content/specs/features/NNN-<slug>/ if feature-PR>
- ADR: <link to apps/docs/content/adr/NNNN-\*.md if architectural decision>

## Type

<!-- One label MUST apply; tracker enforces -->

- [ ] feature
- [ ] bug
- [ ] chore
- [ ] refactor
- [ ] docs

## Author

<!-- For reviewer-bot vendor detection (ADR-0007 §Negative) -->

- [ ] author:claude
- [ ] author:codex
- [ ] author:human

## Delivery evidence

<!--
Replace every angle-bracket placeholder below. The PR-body guard rejects missing,
placeholder, known-red, or failed evidence. Reasoned N/A examples:

- Stage-B: N/A — no render surface (spec/ADR/test/tooling-only; the stage-b guard does not apply)
- Stage-B: N/A (no visual surface) — lead-certified; authorization + CI e2e and before/after captures (slot report if environment-sensitive): <link>
- Changeset: N/A — internal-only tooling change with no user-facing package impact
- Behavior change: N/A — test-only change; runtime and user behavior are unchanged
- Deviations: N/A — no ADR/spec deviations

Local touched-suite verification always requires a concrete command and PASS;
N/A, known-red, or failed local suites are not acceptable evidence. Fix a local
failure or prove and resolve the same failure on origin/main before merge.
Any deviation from an ADR/spec clause must name its tracked `#<issue>` or an
exact `DEBT.md#<anchor>`.
-->

Change-tier: <ship|show|ask> — <reason; absent = ask — `.claude/rules/repo-conventions.md` → Change tiers>
Stage-B: <GO with owner/date/link | batched at #N | N/A — no render surface | reasoned N/A in the exact lead-certified form above>
Changeset: <`.changeset/<file>.md` | reasoned N/A>
Behavior change: <concise user/runtime behavior change | reasoned N/A>
Local touched-suite verification: <exact command(s) and PASS result>
Deviations: <ADR/spec clause — #N or DEBT.md#anchor | N/A — reason>

<!-- If this change requires an action BEFORE deployment, add an actual line:
Release-requires: #123, #456
Omit the line or use `Release-requires: none` when there are no prerequisites.
Replace example numbers; do not auto-close unfinished prerequisite Issues.
Link rollout actions and post-release acceptance with their execution/check plan
in prose instead: they are not preconditions of their own activation.
`release-blocker` is only for evidenced hazards to ANY deployment, not all tasks.
-->

## Checklist

- [ ] Deferred prod actions are tracked with timing/evidence; true pre-deploy prerequisites have `Release-requires: #N`; global `release-blocker` only for evidenced risk to any deploy
- [ ] Tests green (unit + e2e where applicable)
- [ ] `pnpm generate:all` artifacts up-to-date
- [ ] Linked spec status updated if applicable
- [ ] Changeset added if user-facing change (`pnpm changeset`)
- [ ] Glossary updated if new domain terms introduced
