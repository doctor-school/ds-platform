---
title: "analyze-product-request"
description: "Procedural skill (inline): research one request to change product behaviour from a colleague, partner or user, through any channel, in eight cited steps, then bring the owner one recommendation. Nothing is opened, built or promised before the owner's decision."
name: analyze-product-request
mode: inline
---

# analyze-product-request

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** procedural · **Mode:** inline (the lead runs it; single research questions may go to subagents, see Research).

The people who ask are users of the platform. They may not know what is planned, how the system works, or what its rules and architecture require, and a request can come from a narrow context. So a request is evidence of a need, never a spec to carry out. This skill finds the need and the facts around it; the owner decides.

**When:** a colleague, partner or user asks for the product to behave differently, in the team chat or any other channel, including when they report it as a bug.

**Not for:** a question on how to use the product; a roadmap feature (`do-product-discovery`); the owner's own order to build something.

## Rules

- **One request at a time.** Each gets its own analysis, its own recommendation and its own message to the owner.
- **Defect or product request.** It is a defect only when step 3 cites the approved behaviour it breaks: a spec or EARS clause, an ADR section, an approved design, a recorded owner decision. The clause must be the one in force now; a superseded one proves nothing. Then stop after step 3 and take `do-hotfix-pr`, with the clause in the Issue. Without such a clause it is a product request, however it was worded, and all eight steps apply.
- **Before the owner's decision:** no ds-platform Issue, no code, and no promise to the person who asked. A clarifying question promises nothing and is allowed; in the chat it goes the way of any reply (`triage-team-chat`).
- **Past decisions are inputs, not vetoes.** Give each one with its reason and check whether the reason still holds. The data model is canon and old-platform habits adapt to it; if the need really calls for a model change, propose that to the owner as an option.
- **Cite every finding:** path and section, Issue or PR number, commit, query, or page URL. Mark what is not confirmed as an assumption.
- **Depth follows the request.** Every step is answered; for a small request a line each is enough.
- **This repository is public.** The analysis of a chat request is kept only in its private desk request (`triage-team-chat` → Desk records). One from another channel stays in the session and its scratchpad until the owner decides.

## Procedure

Unless a path says otherwise, documents live under `apps/docs/content/`.

1. **The need.** What was literally asked; the job behind it and whose job it is (doctor, expert, partner, editor); what the person may not know about the product.
   - Look: the whole message thread and its attachments; `product/glossary/` for the product's own terms.
   - Answered when: the job is stated without the solution the person proposed. If it cannot be, name the one question to ask them.
2. **How it works now.** The code paths and every surface that shows or changes this behaviour.
   - Look: `specs/product/two-site-ia/capability-ownership.md` for the owner package and the routes of both storefronts; then `apps/portal` (Academy), `apps/doctor`, `apps/admin`, `apps/api`, and `apps/mobile`, `apps/cms`, `apps/login` where they take part. Where numbers or real state decide the matter, the read-only verbs of `operations/prod-incident-response.md` (`pnpm prod:sql` first); read that runbook before using them.
   - Answered when: each surface, admin included, has its current behaviour and file, or is named as not affected.
3. **Why it is so.** A deliberate decision, a place reserved for something, or an accident.
   - Look: the feature's triplet in `specs/features/NNN-<slug>/`, its epic in `specs/product/`, `specs/tech/`, `adr/`, `specs/product/two-site-ia/one-way-doors-ru.md`; `git log -S'<text or symbol>' -- <path>` and `git blame -L <from>,<to> <file>`, then the PR of that commit and its linked Issue with comments. For a habit from the old platform: the `legacy-recon.md` files under `specs/product/` and the Bubble reference that `do-product-discovery` step 2 names.
   - Answered when: the decision is cited with its reason and whether that reason still holds, or the answer is «no recorded reason found» with the places searched. A commit that only moved the code is not a reason; follow it to the one that introduced the behaviour.
4. **Data model.** Whether the entity, field or relation already exists or is planned.
   - Look: `packages/db/src/schema/` and `packages/schemas/` for now; `adr/0016-core-domain-model-en.md`, its companion `0016-core-domain-model-design-en.md` (§5 maps the target to the current schema) and the feature specs that extend it for the target.
   - Answered when: both are stated, current and target, with the gap between them, or «no data involved».
5. **Plans.** Whether planned work already covers the request, makes it unnecessary or conflicts with it.
   - Look: `product/track-queues.md`, the epics behind its items, specs with no code yet, open PRs, `gh issue list --state all --search "<product words>"`, `DEBT.md`.
   - Answered when: each related item is named with its state and one of covers / makes unnecessary / conflicts / unrelated, or «nothing planned» with the searches made.
6. **Effects.** What else the change touches, in the product now and in the planned work from step 5.
   - Look: callers of the code from step 2 and consumers of the data from step 4; other screens, roles and access, data, reports, e-mails, the mobile app, the migration (`specs/product/old-platform-migration/`).
   - Answered when: each affected place has its consequence, and the rest of that list is ruled out.
7. **Outside practice.** How comparable current products solve the same job.
   - Look: the products' own pages, help centres and documentation, opened now; a search snippet or memory is not a source. Search by the general job: no chat content, names or internal details in a query.
   - Answered when: each example has its link, what it does, and what fits us or does not and why. For a small request one or two examples are enough.
8. **Decision.** The options really considered, with their UX and cost, then one recommendation:
   - **do it**, and in what form (it may differ from what was asked);
   - **do it as part of planned work**, and which;
   - **decline**, why, and what is planned instead (or that nothing is).

## Research

Steps 2–7 may go to subagents when that saves the lead's context. One brief per question, with the places to look and the form of the answer. The lead's own guess is left out, or marked as a guess to be disproved, never stated as fact. Step 8 is the lead's, and so is checking the citations it rests on.

## Output

The record, one per request:

```md
## Analysis

1. Need: <asked literally> → <the job, whose> · may not know: <…>
2. Now: <surface — behaviour — file>; …
3. Why: <decision, reason, source, still holds? | no recorded reason found, searched: …>
4. Data: now <…> · target <…> · gap <…>
5. Plans: <#N or spec — state — covers / makes unnecessary / conflicts>; …
6. Effects: <place — consequence>; …
7. Outside: <product, link — what it does — fits us / does not, why>; …
8. Options: <option — UX — cost>; … → Recommendation: <do / within #N / decline> — <why>

Confirmed: <facts the recommendation rests on> · Assumed: <what is not confirmed>
```

**To the owner**, in chat and in plain words: the need, how it works today and why, what is planned, the options, the recommendation and what it rests on. No file paths or internal names in the main text; never a bare list of options.

**After the decision:**

- Accepted: one `track:requests` Issue by `run-task-lifecycle` step 1, carrying the full context of the analysis in product words (no chat content), so the implementer does not repeat the research. If it joins planned work or an Issue already exists, add the analysis to that Issue, which keeps its own track, instead of opening a new one. If it is a feature, it goes to `do-product-discovery`. The owner sets its place in the track queue.
- Declined: the person gets the reason and what is planned instead.

## Related skills

- [../triage-team-chat/SKILL.md](../triage-team-chat/SKILL.md) — where chat requests come from; owns the desk labels and the replies.
- [../do-hotfix-pr/SKILL.md](../do-hotfix-pr/SKILL.md) — a proven defect.
- [../do-product-discovery/SKILL.md](../do-product-discovery/SKILL.md) — an accepted request that is a feature.
- [../run-task-lifecycle/SKILL.md](../run-task-lifecycle/SKILL.md) — the accepted Issue and its delivery.
