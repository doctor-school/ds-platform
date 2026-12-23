---
title: "051 — «Что умеет платформа»: the functional map in the admin (Requirements)"
description: "Requirements for a read-only admin section where any staff member asks a concrete question about the platform in their own words and gets a short answer with its state: works, not allowed by design, being built, planned or absent. Records are a reviewed file in the repository; the states of unfinished work come from the Issues, and a pull request that changes what the map describes is made to answer for it."
slug: 051-functional-map
status: In dev
issues: [4979, 4980, 4981]
surface: user-facing
storefronts: none
storefronts_reason: "Only an apps/admin section for staff; no storefront page."
tracker: https://github.com/doctor-school/ds-platform/issues/4906
prior_decisions:
  - "Owner, 2026-12-22 and 2026-12-23 (#4906) — one record is one behaviour that answers one question; search is the main way in; the map is part of the platform"
  - "ADR-0001 §1, §4 — coarse staff roles; every staff role signs in to the admin with TOTP"
  - "ADR-0004 — the admin is a Next.js app; ADR-0013 — admin screens from `@ds/design-system`"
  - "ADR-0006 §4 — triplet layout, flat EARS numbering"
  - "ADR-0007 §2.6 — a new guard lands as WARN v1 unless a documented security mandate requires hard failure; EARS-11 (a) and (b) deviate, declared in DEBT.md"
  - "044 EARS-20, EARS-38; 046 EARS-31; 049 EARS-8 — the admin navigation of the limited staff roles, amended by this spec"
  - "050 D8 — admin lists stay on `AdminDataList`, outside `@ds/listing`"
lang: en
---

> **EN (this)** · **RU:** [`051-requirements-ru.md`](./051-requirements-ru.md)
>
> Product source: Issue [#4906](https://github.com/doctor-school/ds-platform/issues/4906) and the product owner's decisions in its comments (2026-12-22, 2026-12-23). There is no PRD and no counterpart on the old platform, so the clauses carry no `realizes:`. Design: [`051-design.md`](./051-design.md) · Scenarios: [`051-scenarios.feature`](./051-scenarios.feature).

# 051 — Functional map in the admin (Requirements)

## Outcomes

- A colleague who runs the platform asks «можно ли скрыть прошедший эфир?» in their own words and reads the answer, with the steps, in one place.
- They see whether a thing works, is not allowed on purpose, is being built, is planned, or does not exist and nobody has planned it.
- The map does not depend on somebody remembering to update it: work that closes an Issue or removes a file the map names is stopped until the map is updated, and any other visible change that leaves the map alone is pointed out to its author.

## Scope

- The admin section «Что умеет платформа» at `/capabilities`, for every staff role.
- The records as a reviewed data package in the repository, edited by pull request and built into the admin.
- Search, filters, paging, a link to a view and to one record.
- The state of unfinished work taken from GitHub Issues just before the admin image is built, and the checks that keep records current.
- First content: the 258 records of the trial, on «Вход и регистрация» and «Мероприятия и эфиры».

### Out of scope

- Editing records in the admin, an API endpoint, a database table, a CMS.
- Sending an unanswered question automatically; the person copies it and posts it in the team chat.
- The knowledge base with instructions. A record may link to one; writing them is separate content work.
- Records on other topics: later content pull requests, not a condition for completing this feature.
- The old platform at `doctor.school`; dates of future work.
- A public page: a doctor or a partner never sees the section.

## Constraints

- The repository is public and the admin's built files are not secret. Records therefore hold no personal data, partner terms, vulnerabilities, exact protection thresholds or internal names. A gap that is a security weakness is never a record.
- The admin SHALL NOT need GitHub, or any other outside service, to show the section.
- Every green `main` ships itself to production, and the records travel in the same image as the admin. A record merged with the code it describes appears when that code does, and goes back with it on a rollback.
- Neither the board column nor the assignee can show «В работе»: `pnpm issue:create` assigns every new Issue to its author, and on 2026-12-23 all 36 Issues named by the trial records stand in Todo with the same assignee, whether or not somebody is building them. The trace of real work is the claim comment, `claim: <session> — <plan>`, which every session posts before its first edit and releases with a stop-state comment (repo-conventions → «Claim»).
- Production images are built in GitHub Actions (`runtime-images.yml`); the production box only pulls them by digest and never builds. Reading GitHub is therefore a step of that workflow, never of the box or of the running admin.

- **Checked against production.** Every «Работает» and «Нельзя» record of the first content SHALL be checked against production before the section is merged: its source files are read at the commit production runs, and the behaviour is looked at on the live site or in the live admin wherever it can be seen without changing anything. A behaviour that can be seen only by changing data is driven on the stand instead, and the pull request names those records. A later content pull request owes the same for every such record it adds or changes.

## Prior decisions

- **Owner, #4906.** One record = one behaviour, answering one concrete question, not a section or a screen. Search is the main way in; sections and statuses are only filters. A record carries the question, the state, a short answer with steps or limits, search wordings, related questions and its source. Every «done» mark is checked against production. The first content is two topics in full. The map is part of the DS platform, not a separate page.
- **Lead, #4906.** The place is a section of `apps/admin` for every staff role. It is read-only, over a reviewed file. Place is a third filter. The five states of EARS-4 refine the «done / in progress / planned» of the Issue: a colleague also sees what does not exist, and a deliberate limit has its own state, «Нельзя». Half-ready behaviour is two records. A record may link to an instruction later.
- **ADR-0001 §1, §4** — staff roles and the second factor stay as they are; the section adds no role and no endpoint.
- **ADR-0013** and **050 D8** — admin screens come from the design system and the admin's own list composition.
- **ADR-0007 §2.6** — a new guard lands as WARN v1 unless a documented security mandate requires hard failure from day one. EARS-11 (c) follows it. EARS-11 (a) and (b) refuse from the first day: a declared deviation, its reason in the design, tracked in `DEBT.md`.

## Event Model

**Commands** — none: the section only reads.

**Events** — none.

**Read models** — `CapabilityRecord`: question, answer, steps, warning, topic, places, shown state, related questions, help link.

**Policies** — «one record answers one question»; «the state of unfinished work is never typed by hand»; «a record that names a closed Issue is out of date»; «what the map calls working or not allowed has been checked against production»; «a change people will notice is answered in the map or explained»; «no match is not a "no"».

## EARS requirements

**Reading**

- **EARS-1** — WHEN a principal holding any staff role is signed in to the admin, THE SYSTEM SHALL show «Что умеет платформа» as the last entry of the navigation and SHALL serve `/capabilities`, including to a holder of an event-bound role with no event bound yet; every other section, refusal and the first screen after sign-in SHALL stay as the role has them today, so the new entry never becomes a landing. A visitor without an admin session SHALL be sent to the admin sign-in as on every admin route.
- **EARS-2** — WHEN a staff member opens the section without a search, THE SYSTEM SHALL list all records in the declared order of topics, 25 to a page, with their number, and SHALL offer the filters «Статус», «Где» and «Тема», the meaning of «Нельзя» and «Пока нет», and the note about the address of the doctor site (EARS-9).
- **EARS-3** — THE SYSTEM SHALL show each record as its question, its state in words and its places; WHEN the staff member opens it, THE SYSTEM SHALL show the answer and, where the record has them, the numbered steps, the warning, the related questions, each opening its own record, and the link to the instruction, opening in a new tab. Rule numbers, code paths, Issue numbers and the live-check note of a record SHALL never reach the browser.
- **EARS-4** — THE SYSTEM SHALL show exactly one of five states: «Работает»; «Нельзя» — a deliberate limit; «В работе» — the Issue of the record is being built now; «В планах» — the record has an open Issue; «Пока нет» — nobody has planned it. A question that asks whether something can be done, answered «нет» by design, SHALL be «Нельзя», never «Работает»; a behaviour that is partly ready SHALL be two records.

**Finding**

- **EARS-5** — WHEN a staff member types in the search, THE SYSTEM SHALL find records from the first two letters, with no request to a server, matching the forms of a Russian word, one mistyped, missing, extra or swapped letter in a word of five letters or more, and the record's synonyms, and treating «ё» as «е» and letter case as equal. For every query of the kept set of real team questions the expected record SHALL be among the first three.
- **EARS-6** — WHILE the search has a text, THE SYSTEM SHALL order records by how well they answer it, the question and the synonyms weighing more than the answer, and SHALL open the first one; the filters SHALL narrow the found records without changing their order, and every applied filter SHALL be removable alone and together with the search.
- **EARS-7** — WHEN the search, a filter, the page or the opened related record changes, THE SYSTEM SHALL keep it in the address of the page, so that a reload, or the same link opened by another signed-in staff member, shows the same view; a link that names a record SHALL show it open. A value the section does not know SHALL be ignored alone.
- **EARS-8** — WHEN no record answers the search well enough, THE SYSTEM SHALL say «Такого ответа пока нет», that this does not mean the function does not exist, and SHALL offer «Скопировать вопрос», which copies the typed text for the team chat and confirms it, or says that copying failed and leaves the text selectable. WHEN filters are applied and the same search has answers without them, THE SYSTEM SHALL say so and offer to remove the filters instead.
- **EARS-9** — THE SYSTEM SHALL name the doctor site and its address from one setting wherever a record or a note mentions them; WHILE the new site is served at `new.doctor.school` and `doctor.school` serves the old platform, the section SHALL say so, and every record about the doctor site SHALL carry the current address. At the cut-over ([#4293](https://github.com/doctor-school/ds-platform/issues/4293)) a change of that one setting SHALL correct every record. A record that spells the address itself SHALL be refused by the check of EARS-10.

**Staying true**

- **EARS-10** — WHEN records change in a pull request, THE SYSTEM SHALL refuse it if a record is malformed, repeats an `id`, points to a related record or a topic that does not exist, says «Работает» or «Нельзя» with no source file or with one that is not in the repository, carries an Issue together with either of those states, has either of them without saying how to check it live, or spells the doctor site address itself.
- **EARS-11** — WHEN a pull request is checked, THE SYSTEM SHALL refuse it until the map is brought in line if (a) it closes an Issue that a record still names, or (b) it itself deletes or moves a source file that a record still names; the refusal SHALL name the records to update. WHEN (c) its «Product note (RU)» tells the team of a visible change, while no record changes and the description has no line `functional-map: none — <reason>`, THE SYSTEM SHALL warn, without refusing the pull request, and SHALL name the records whose source files it touches.
- **EARS-12** — WHEN the production images are built, THE SYSTEM SHALL first read, in GitHub Actions and outside the image build, the state of every Issue a record names: «В работе» when the Issue, or an open sub-issue of it, has an open pull request that closes it or a claim comment not released by a later stop-state comment and not older than three days, the pull request or the comment coming from a member of the repository; «В планах» for any other open Issue. An assignee, a board column or a label SHALL never make a record «В работе». WHEN a named Issue is closed, the record SHALL say that its answer is out of date and is to be checked in the team chat, and a nightly check SHALL report the record, as well as one whose source file is no longer in the repository, in one tracking Issue. WHEN the read fails, is incomplete or takes longer than two minutes, the reading job SHALL still succeed and hand over «no states», and the images SHALL be built without them; the section SHALL then show «В планах» for every record that names an Issue and SHALL say above the list that it cannot tell now which of the planned work has begun.

## Invariants

- No stored field of a record says «В работе», «В планах» or «Пока нет»: they follow from the Issue it names, or from its absence (EARS-4, EARS-12).
- The section works with GitHub unreachable (EARS-12).
- A failed or slow read of GitHub never shows «В работе» and never stops a release: the job that reads the states succeeds without them, and the images are built, verified and recorded. The job is limited to five minutes from its start; the wait for its runner is GitHub's and is not limited here. A lost runner or a cancelled run is an infrastructure failure like in any other job, cleared by a re-run; this invariant does not cover it (EARS-12).
- The section opens no other section: the reach of every role on every other route and endpoint is unchanged (EARS-1).
- The section stores and sends no query anywhere except the address of the page (EARS-7, EARS-8).

## Verification

| #   | Type                              | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V-1 | Vitest — `packages/capabilities`  | The records pass the schema; each refusal of EARS-10 on a bad record; the shown state from each stored state and Issue state, the missing snapshot included; the public projection carries no source field; one change of the site setting changes every text (EARS-3, EARS-4, EARS-9, EARS-10, EARS-12)                                                                                                                           |
| V-2 | Vitest — `packages/capabilities`  | The search on the first content: the kept set of team questions with the expected record in the first three; word forms, typos, synonyms, «ё»; unanswerable queries find nothing; order and filters (EARS-5, EARS-6, EARS-8)                                                                                                                                                                                                       |
| V-3 | Vitest — `apps/admin`             | Navigation, path and landing for each staff role and for an event-bound role without an event; the address codec, an unknown value dropped alone (EARS-1, EARS-7)                                                                                                                                                                                                                                                                  |
| V-4 | Vitest — `tools/lint/guard-tests` | EARS-11: (a) and (b) refuse, (b) only for a file this pull request removes; (c) warns and exits 0; the way out of each; the source-file check of EARS-10. The Issue reader: pull request, claim, old claim, released claim, a claim by an outsider, an assignee alone, sub-issue, closed, unreadable and partly read. The workflow contract: the exact conditions of the build, verify and images jobs (EARS-10, EARS-11, EARS-12) |
| V-5 | Playwright / E2E — admin          | Each limited role signs in, lands where it does today and opens the section from the navigation; a search from the first letters with no request sent, the first answer open, steps, a related record, filters, paging, reload and the same link in a second session; no match and the copy (EARS-1…EARS-9)                                                                                                                        |
| V-6 | axe                               | Clean `playwright-axe` runs on the list, an open record and the no-match state at 1280 and 390, with no sideways scroll; keyboard opening of a record, and the number of results announced (EARS-2, EARS-3, EARS-8)                                                                                                                                                                                                                |
| V-7 | Review of the first content       | Before the section is merged, an independent agent checks **every** «Работает» and «Нельзя» record against production as the constraint «Checked against production» says, and reads all records against the content rules in the package README; the pull request carries the commit, and for each record how it was checked (live or on the stand) and the result (EARS-4, Constraints)                                          |
| V-8 | Real runs of `runtime-images.yml` | On the pull request of EARS-12, labelled `stage-slot` so that images are pushed: the read is made to fail, to exceed its limit and to return only some of the Issues; each time the reading job, build, verify, images and the run succeed and `images-<sha>.json` exists. With the reading job itself made red, build, verify and images still succeed (EARS-12)                                                                  |

## Work-package map

The lead opens the Issues; slices and order: `051-design.md` («Delivery slices»).

| EARS             | Work package                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------ |
| EARS-1 … EARS-10 | **The section with its first content** — package, search, admin page, access               |
| EARS-11          | **A pull request answers for the map** — three cases in the existing PR guard              |
| EARS-12          | **States from the Issues** — reading before the image build, nightly report of closed ones |
