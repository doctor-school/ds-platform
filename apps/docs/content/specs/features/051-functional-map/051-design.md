---
title: "051 — Functional map in the admin (Design)"
description: "The data package behind «Что умеет платформа», its in-memory search and the admin page on AdminDataList; how each staff role gets the entry without a new landing; the pull-request check that stops a stale record; how the states of unfinished work are read from Issues before the image build without being able to stop a release; what the mechanism does not catch; delivery slices."
slug: 051-functional-map
lang: en
---

# 051 — Functional map in the admin (Design)

Requirements: [`051-requirements-en.md`](./051-requirements-en.md) · Scenarios: [`051-scenarios.feature`](./051-scenarios.feature) · Source: [#4906](https://github.com/doctor-school/ds-platform/issues/4906).

```mermaid
flowchart LR
  C["packages/capabilities/content/*.json"] --> P["public projection + shown state"]
  I["GitHub Issues, claims, open PRs"] -->|"job capability-states, at most 2 min"| S["issue-states.json (default: empty)"]
  S --> P
  P --> B["apps/admin static page /capabilities"]
  B --> F["search, filters, paging in the browser"]
  G["product-note guard on each PR"] -.->|refuses a stale record| C
  N["nightly link-sweep.yml"] -.->|reports a record with a closed Issue| C
```

## Package `packages/capabilities` (`@ds/capabilities`)

Only `apps/admin` imports it. It joins `NON_UI_PACKAGE_RE` in `tools/lint/lib/change-tier.ts`; otherwise a content edit would count as visible on a storefront and owe a public note.

| Part                    | Content                                                                                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content/<topic>.json`  | The records, one file per topic: 15 topics in two sections, «Вход и регистрация» and «Мероприятия и эфиры»                                                                         |
| `content/topics.json`   | Section and topic titles in display order                                                                                                                                          |
| `src/places.ts`         | The places. The doctor site is one object: label, host, note about the old platform                                                                                                |
| `src/schema.ts`         | Zod schema and the cross-record checks of EARS-10                                                                                                                                  |
| `src/public.ts`         | `publicCapabilities()`: substitutes the place tokens, computes the shown state, drops `source`                                                                                     |
| `src/search.ts`         | Pure ranked search, exported separately as `@ds/capabilities/search`                                                                                                               |
| `src/issue-states.json` | Snapshot of Issue states; committed as `{}` and replaced only inside the image build                                                                                               |
| `README.md`             | Content rules, taken from the trial's brief: plain Russian, one question per record, two records for half-ready behaviour, and what a public repository must not say (Constraints) |

A record: `id`, `topic`, `place[]`, `question`, `state` (`works` \| `limit` \| `missing`), `answer`, `steps?`, `warning?`, `words[]`, `related[]`, `help?`, `source { rules[], code[], issue? }`. Code paths carry no line numbers.

| Stored `state` | `source.issue` | Snapshot     | Shown                                              |
| -------------- | -------------- | ------------ | -------------------------------------------------- |
| `works`        | —              | —            | «Работает»                                         |
| `limit`        | —              | —            | «Нельзя»                                           |
| `missing`      | none           | —            | «Пока нет»                                         |
| `missing`      | set            | `in_work`    | «В работе»                                         |
| `missing`      | set            | `open`       | «В планах»                                         |
| `missing`      | set            | `closed`     | «В планах», with the out-of-date notice on the row |
| `missing`      | set            | empty or bad | «В планах», with the page note below               |

Page note for an empty snapshot: «Сейчас не видно, какие из запланированных функций уже делают: все они показаны как «В планах».» It is a true statement until slice 3 ships, so slice 1 needs no temporary branch.

The records use tokens for the doctor site's label and host. At the cut-over (#4293) `places.ts` is the only file to change.

**Tests** (EARS-10): the package's own Vitest checks the schema, references, tokens and that every cited path exists.

## Search

Take over the trial's code (stemming, stop words, synonyms, typo tolerance, weights) as typed, tested functions. Its team queries become a fixture with expected ids. Two known misses to tune before slice 1 closes: «мероприятее отменить» must rank the event cancellation among the first three; «биография эксперта обязательна» returns weak matches and must fall below the relevance floor that means "no answer" (EARS-8). No library: Russian word forms and synonyms would remain ours.

## Admin page

`apps/admin/app/capabilities/page.tsx` is a static server component. It calls `publicCapabilities()` and hands the result to one client component, the only consumer of `@ds/capabilities/search`. The client component never imports the package root, so source fields stay out of the browser files (EARS-3).

**`@ds/listing` (050): not used.** It is a server-read module: `readPublicList` returns one page with total and facets, and each change is a router navigation; its search has no ranking, word forms, typos or synonyms, while EARS-5 forbids a request. 050 D8 also keeps admin lists outside it. The page uses the admin's `AdminDataList` (FilterBar + DataTable + Pagination), so search, facets and paging are all present and no owner exception is needed.

Small additions, through the `build-ui-from-design-system` gate: a debounce setting for the FilterBar search (today 400 ms); a slot for the page's own no-results content (copy button, or «убрать фильтры»); a text disclosure for the question row, since `DisclosureSummary` is an icon chip only.

Address (EARS-7): `q`, `status`, `place`, `topic`, `page`, `record`, written with `window.history.replaceState` as `app/events/page.tsx` does. The composition is an existing one, so there is no Stage A (049 precedent).

## Access (EARS-1)

`apps/admin/lib/admin-access.ts`:

- `adminNavItems` appends the entry for any principal with a staff role; an unreadable session still gets nothing.
- `canAccessPath` admits `/capabilities` for the same principals.
- `landingRedirect` picks the first item **other than** this one. Without that, a registrar with no event would be sent here instead of seeing the refusal.

No endpoint, `@Authz` row or IdP role changes. The slice updates the scenarios and step definitions of 044, 046 and 049 that say the navigation shows "only" the role's own entries.

## A pull request answers for the map (EARS-11)

The check is a third part of `tools/lint/product-note-lint.ts`, with its helper in `tools/lint/lib/`. That guard already re-runs on a body edit and in `pr:preflight`, so there is no new guard, CI step or policy row.

| Case | Condition                                                                                                                                        | Way out                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| (a)  | `closesRefs` of the title and body contains an Issue a record in the checkout still names                                                        | Update the record                                                     |
| (b)  | A path named by a record does not exist in the checkout                                                                                          | Update the path, and the answer if it changed                         |
| (c)  | `extractNote` + `noteIsReal` find a real Product note, no file under `packages/capabilities/content/` changed, and there is no valid reason line | Update the map, or `functional-map: none — <reason>` (`isRealReason`) |

The PR template gets the line under `## Delivery evidence`; `MACHINE_MARKER_LINE_RE` already recognises it. In case (c) the message lists the records whose cited files the PR touches.

**Why the Product note is the trigger.** Of 210 merged PRs (#4563…#4970, 2026-12-08…22) 70 had a real Product note, 6 a public note, and 32 touched a cited file. The public note misses every admin change. Cited files as a second trigger would add 5 PRs, so they only select the hint.

**Severity: BLOCK from the first day.** ADR-0007 §2.6 starts a guard at WARN unless a mandate asks otherwise. The mandate is the acceptance criterion of #4906, "stays current by a defined mechanism" (precedents #4802, #3345). One false positive demotes it to WARN.

## States from the Issues (EARS-12)

**What counts as «В работе».** One script without dependencies, `tools/ci/capability-states.mjs`, decides it from three reads:

1. GraphQL: the state of each named Issue and its open sub-issues.
2. GraphQL: open pull requests with author association, matched by `closesRefs` from `tools/gh/lib/claim.mjs`.
3. REST: the repository's Issue comments of the last three days (`issues/comments?since=`), passed to `latestOpenClaim` from the same file. The window equals `DEFAULT_STALLED_DAYS` of `backlog-triage`. On 2026-12-23 this was 192 comments, two requests, under two seconds.

A claim is the comment `claim: <session> — <plan>` that repo-conventions requires before the first edit; `pnpm task:worktree --take-over` posts the same line. `latestOpenClaim` also accepts the older openers («In progress: …»), and a later stop-state comment releases it. Assignee is not read: `tools/gh/create-issue.mjs` sets it to `@me` on every new Issue. Only authors with association `OWNER`, `MEMBER` or `COLLABORATOR` count, because anyone may comment on a public repository.

**Where it runs.** `runtime-images.yml` builds every production image on GitHub runners; the box starts them with `--no-build --pull never`. (The header of `apps/admin/Dockerfile` still says "built on-box"; the slice corrects it.) The Docker build itself does not read GitHub: that would need a token in the build and make its failure a build failure.

```mermaid
sequenceDiagram
  participant P as job plan
  participant S as job capability-states
  participant B as job build (admin)
  par
    P->>P: decide push, sha
  and
    S->>S: read GitHub (own limit 45 s)
    S->>B: artifact, only when every read succeeded
  end
  B->>B: download over issue-states.json (continue-on-error)
  B->>B: docker build — with the snapshot, or with the committed {}
```

- `capability-states` is a separate job with the same `if` as `plan`, `contents`, `issues` and `pull-requests` read permissions only, `timeout-minutes: 2` and `continue-on-error: true`. It is not a step of `build`: that job holds the registry push token and runs no repository code.
- `build` gets `needs: [plan, capability-states]` and `if: ${{ !cancelled() && needs.plan.result == 'success' }}`, so a failed, timed-out or skipped reading job does not skip it.
- The download step runs for the `admin` image only and is `continue-on-error`. No other image changes.
- The snapshot is all or nothing. A partial read uploads nothing, and the package treats a file that fails its schema as empty. A wrong «В работе» or a missing "closed" is worse than the page note.
- The snapshot has sorted keys and no timestamp, so the admin digest changes only when a state does (#3701).
- `tools/ci/runtime-images-workflow.test.mjs` pins the timeout, `continue-on-error`, the `if` of `build` and the absence of secrets in the new job.

Cost to a release: normally seconds, beside `plan`; at worst two minutes from the start of the job.

**Nightly report.** A second job in `link-sweep.yml` runs the same script in report mode and lists the records that name a closed Issue in one tracking Issue, using the pattern of the job already there.

## What this does not catch

- A visible change whose Product note is `none`, or whose reason line is untrue; a wrong text over a right path. Mode (a) review is the only control.
- «Пока нет» after somebody files an Issue for it: nothing links the two until a record names the Issue.
- A function switched off by production configuration.
- Issue states between two builds of `main`; a rolled-back image shows the states of its own build.
- Work with neither a claim nor a closing pull request, or a claim older than three days with no such pull request: shown as «В планах».
- A finished session that posts no stop-state: «В работе» for up to three days.

## First content

Import the 258 trial records and correct on the way: `rule` → `limit`; `in_work` and `planned` → `missing` with the Issue; `event-date-range` is planned with no Issue, so «Пока нет» unless one exists; `event-program-constructor` is absent but names #4610, so drop the number; five records cite only `ru.json` and need the source file; `doctor-site-address` has no source and uses the place tokens; ten `works` answers begin with «Нет» and are re-read against EARS-4. Drop `live_check`, `confidence` and `area`. Then V-7.

## Delivery slices

| Slice                                  | EARS           | Touch set                                                                                                                                         | Blocked by |
| -------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| **The section with its first content** | EARS-1…EARS-10 | `packages/capabilities`, `apps/admin` page, `admin-access.ts`, `AdminDataList` / FilterBar additions, `change-tier.ts`, 044 / 046 / 049 scenarios | —          |
| **A pull request answers for the map** | EARS-11        | `product-note-lint.ts` and helper, guard tests, PR template                                                                                       | Slice 1    |
| **States from the Issues**             | EARS-12        | `tools/ci/capability-states.mjs`, `runtime-images.yml` and its test, `link-sweep.yml`                                                             | Slice 1    |

Slices 2 and 3 are independent of each other. #4293 needs one line in its cut-over list: change the doctor site in `packages/capabilities/src/places.ts`.
