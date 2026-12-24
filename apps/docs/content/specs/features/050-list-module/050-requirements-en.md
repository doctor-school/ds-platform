---
title: "050 — One list module for both sites: search, facets and paging by settings (Requirements)"
description: "Requirements for the shared list module of the Academy and the doctor storefront: one bar with search, facets, removable chips, result count and «Показать ещё», one URL-only state, one read contract, and the same empty, no-match, error and busy states on every public list. A page supplies settings only. Covers the move of experts, projects, school courses, events and «Мои события» onto the module, and names the lists that stay outside it."
slug: 050-list-module
status: In dev
issues: [4821, 4824, 4825, 4822, 4823]
surface: user-facing
storefronts: both
tracker: https://github.com/doctor-school/ds-platform/issues/4810
parent_issue: https://github.com/doctor-school/ds-platform/issues/4810
prior_decisions:
  - "Owner, 2026-12-15 (#4810) — every list has search, filters and paging by default, from one module connected to each page by settings"
  - "Owner Stage A, 2026-12-15 (#4810) — the filter bar of design-source/academy-experts.dc.html is the pattern for projects, courses and events: «Вот теперь Го»"
  - "ADR-0013 §A1 — one capability, one owner package; a host adds only thin projections"
  - "ADR-0015 — two storefronts from one code"
  - "ADR-0014 §2 — every EARS clause carries `realizes:`; here the stories live in the PRDs of the consumers"
  - "ADR-0006 §4 — triplet layout, flat EARS numbering"
  - "ADR-0002 / ADR-0004 — REST reads with Zod contracts in `packages/schemas`; Next.js storefronts"
  - "019 LD-1, EARS-7…EARS-9, EARS-13 and 014 EARS-12…EARS-14 — the events filter and its URL state, which the module generalises"
lang: en
---

> **EN (this)** · **RU:** [`050-requirements-ru.md`](./050-requirements-ru.md)
>
> Product source: the PRDs of the pages that show lists — [031](../031-experts-catalog-and-page/031-product.md), [030](../030-projects-catalog-and-page/030-product.md), [023](../023-school-and-course/023-product.md), [019](../019-doctor-events-feed/019-product.md), [014](../014-event-recordings/014-product.md). 050 has no PRD of its own: it owns the behaviour those pages share, so `realizes:` names the feature and the story (`031 US-4`). Look and copy: `design-source/academy-experts.dc.html`. Design: [`050-design.md`](./050-design.md) · Scenarios: [`050-scenarios.feature`](./050-scenarios.feature).

# 050 — One list module for both sites (Requirements)

## Outcomes

- A visitor meets the same search, filters, result count and «Показать ещё» on every catalogue of both sites, with 3 records and with 200.
- A narrowed and widened list survives reload, «назад» and a link sent to a colleague.
- A list is never silently blank: no records, no match and a failed read are three different answers, each with a way on.
- A new catalogue page gets all of it from settings. No page writes its own search, filter or paging.

## Scope

- The list module: the bar, the chips, the result line, «Показать ещё», the states, and the URL state behind them.
- One contract of query and answer for the public list reads, and one text search for them.
- Moving five lists onto it, each slice deleting the private code it replaces: experts, projects, school courses, events on both sites, «Мои события».

**Which lists use the module**

| List                                                             | Uses it                | Reason                                                                                                                                          |
| ---------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Experts (Academy `/experts`)                                     | yes                    | first consumer; the page itself is feature 031                                                                                                  |
| Partners (Academy `/partners`)                                   | yes                    | search by name and the facet «Роль»; the page itself is feature 032 (added 2026-12-23)                                                          |
| Projects (Academy `/projects`)                                   | yes                    | closes REQ-138 for 030                                                                                                                          |
| Courses of a school (doctor `/schools/{slug}`)                   | yes, above six courses | 023 EARS-5 keeps plain cards up to six                                                                                                          |
| Events (Academy `/webinars`, doctor `/events`)                   | yes                    | the source of the module                                                                                                                        |
| «Мои события» (both sites)                                       | yes                    | search by title and paging in each tab; no facets                                                                                               |
| Broadcasts on an expert's or a project's page                    | paging only, no bar    | one person's or project's list is a section of the page, not a catalogue                                                                        |
| Projects of an expert (Academy `/experts/{slug}`)                | no                     | compact rows of one person's projects are a section of the page, not a catalogue (added 2026-12-24)                                             |
| Projects, events and experts on a partner's page                 | paging only, no bar    | the lists of one organization are sections of the page, not a catalogue; the events are for signed-in visitors (032 EARS-29) (added 2026-12-23) |
| Home blocks, specialty-feed blocks, a school's events            | no                     | previews with a cap and a link to the full list                                                                                                 |
| Materials rail (Academy home)                                    | no                     | a carousel; a future materials index page must use the module                                                                                   |
| Specialty picker (doctor home)                                   | no                     | it chooses a setting, it does not list content                                                                                                  |
| Legal documents (`/documents`)                                   | no                     | a closed legal set, one row today; moves to the module once it outgrows one page                                                                |
| Results of a project (Academy `/projects/{slug}`)                | no                     | the parts of one project, set by its editor, not a catalogue (added 2026-12-24)                                                                 |
| A doctor's own congress submissions (doctor `/account/congress`) | no                     | a few records of one person (added 2026-12-24)                                                                                                  |
| Admin lists                                                      | no                     | they already have one module, `AdminDataList`, with numbered pages and column sorting for operators; it is not moved                            |

### Out of scope

- Visitor sorting controls: the order of a list belongs to its page (lead decision: no page has a second useful order today).
- The admin lists, their contracts and their search.
- The expert catalogue page, its card and its header — 031.
- The month view, the day navigation, the live strip and the date horizon of events — 019; they stay the events page's own.
- A search across the whole site.

## Constraints

- The module supplies behaviour; a page supplies settings only: its facets, search on or off with label and placeholder, first size and step, card, copy, the place of the bar (`top` or `side`) and fixed filters; the events pages also supply their own rule of length (019 LD-2). Anything else a page wants is a change of the module.
- A public list read stays readable by the mobile app: fields that already ship in the events, «Мои события» and school reads are not removed or renamed by this feature, and a read of «Мои события» without `limit` keeps answering the whole tab.
- Only records the page may show publicly reach a list, its total or its facet options; a draft, retired or removed record cannot be told apart from one that never existed.
- The canvas wins on look and copy. The canvases of projects, courses, events and «Мои события» are redrawn in place and vendored before their slice; no separate Stage A (owner approval of 2026-12-15 covers the pattern).

## Prior decisions

- **ADR-0013 §A1** — one capability has one owner package: the module is `packages/listing`, and a storefront adds only settings.
- **ADR-0015** — two storefronts run from one code: both mount the same module.
- **ADR-0014 §2** — every EARS clause carries `realizes:`; the stories stay in the PRDs of the consumers.
- **ADR-0006 §4** — the triplet layout and flat EARS numbering.

The owner decisions of 2026-12-15 (#4810) and the remaining ADRs are listed in the frontmatter. The lead decisions of 2026-12-15 — the package, the contract, the limits — are recorded with their reasons in [`050-design.md`](./050-design.md).

## Event Model

**Commands** — none: the feature only reads.

**Events** — none.

**Read models** — `PublicList<Item>`: the records of the current view, the total of the matches, the total of the whole list, and the options of each facet.

**Policies** — «the URL is the only state of a list»; «values of one facet widen, different facets narrow»; «one wrong value in a link never costs the visitor the rest of it»; «a control that can do nothing is not drawn»; «a failed read is never shown as an empty list».

## EARS requirements

> Flat numbering per ADR-0006 §4. «List page» below means a page that mounts the module; «picked» means picked in a facet.

**The bar**

- **EARS-1** _(realizes: 031 US-4, 031 US-17, 030 US-1, 019 US-6, 014 US-14)_ — WHEN a visitor, signed in or not, opens a list page that has at least one record, THE SYSTEM SHALL draw the page's search field and its facets, each under its own visible label, above the records (`top`) or beside them (`side`); a list page SHALL have search, its facets and paging by default, and SHALL leave one out only by a recorded owner decision: the cards of a school with up to six courses (023 EARS-5, owner Stage A 2026-11-12). A section of EARS-21 is a part of another page, not a list page, and has paging only.
- **EARS-2** _(realizes: 031 US-17, 019 US-6, 014 US-14)_ — WHEN a page declares a facet, THE SYSTEM SHALL draw it as one of four kinds: a field whose list has its own search and takes several values; a short closed set of chips, several of which may be on; a switch; or a mode with a list, where the visitor takes a named scope («Моя и смежные», «Все специальности») or picks values instead of it.
- **EARS-3** _(realizes: 031 US-17, 019 US-6)_ — WHILE the list is searched or a facet is picked, THE SYSTEM SHALL show what is applied — in the `top` bar the typed text («Имя: петрова») and every value picked in a field as a removable chip with «Сбросить всё», in the `side` panel the chips under their field, the count of applied facets and «Сбросить»; removing a chip SHALL remove that value only, and the reset SHALL return the whole list.
- **EARS-4** _(realizes: 031 US-17, 030 US-1, 014 US-14)_ — WHEN a facet has no option — no record of the whole list carries a value of it — THE SYSTEM SHALL not draw it, and SHALL draw it on the next read after the first such value appears, with no setting changed; the options SHALL stand in alphabetical order, except a closed set, which keeps its declared order; on the events pages a closed set and a mode with a list count as having options, because their values do not come with the list; and a picked option SHALL stay listed and removable when the other facets or the search leave it without a match.

**Finding**

- **EARS-5** _(realizes: 031 US-4, 023 US-2, 019 US-6)_ — WHEN a visitor types in the search, THE SYSTEM SHALL find every record of the whole list, not only of the part on the screen, in whose searched fields every typed word occurs anywhere, in any order, ignoring letter case and extra spaces and treating «ё» and «е» as one letter; of a longer text the first 20 words take part; `%`, `_` and `\` SHALL be ordinary characters.
- **EARS-6** _(realizes: 031 US-17, 019 US-6, 014 US-14)_ — WHEN several values are applied, THE SYSTEM SHALL show the records that match any picked value of a facet, every facet used, the search and the page's fixed filters, in the order of the page.
- **EARS-7** _(realizes: 031 US-3, 030 US-1)_ — WHEN a list page shows records, THE SYSTEM SHALL state how many there are — «Всего: 62 эксперта», or «Найдено: 5 экспертов» once the list is searched or filtered — in Russian plural forms, and, while only a part is shown, how many are («показаны первые 24»); the `side` events page SHALL keep its own count line (019).

**State in the link**

- **EARS-8** _(realizes: 031 US-3, 031 US-5, 019 US-6, 014 US-14)_ — WHEN a visitor searches, picks, resets or presses «Показать ещё», THE SYSTEM SHALL write that state into the page's URL and SHALL keep it nowhere else, so that reload, the browser's «назад» after opening a record, and the same link opened by another person show the same list at the same length; a value equal to the default SHALL not be written, a change of search or facets SHALL return the list to its first length, and the page's other URL parameters SHALL stay.
- **EARS-9** _(realizes: 031 US-4, 019 US-6)_ — WHEN the state changes, THE SYSTEM SHALL add one step to the browser history for a facet, a reset and «Показать ещё», and SHALL replace the current step for the search text, which applies 400 ms after the last typed character or at once on Enter; changes made before an answer arrives SHALL share one history step.
- **EARS-10** _(realizes: 031 US-5, 019 US-6, 014 US-14)_ — WHEN a URL carries a value that is malformed, unknown or no longer public, THE SYSTEM SHALL ignore that value alone — no match, chip or count comes from it — and SHALL apply every other value of the URL, a shown length below the first size reading as the first size and one above 1000 as 1000; on the events pages the length keeps the bounds of 019 LD-2 instead (EARS-23).
- **EARS-11** _(realizes: 031 US-3, 019 US-6)_ — WHEN a list page is opened with search, facets or a widened length in its URL, THE SYSTEM SHALL name the page without them as its canonical address; a page SHALL have at most one list whose state is in the URL.

**Length and states**

- **EARS-12** _(realizes: 031 US-3, 030 US-1, 023 US-2)_ — WHILE more records match than are shown and fewer than 1000 are shown, THE SYSTEM SHALL offer «Показать ещё», which adds the next step of records after those on the screen; otherwise it SHALL not be drawn. The stop at 1000 SHALL not apply to the events pages, where «Показать ещё» follows 019 LD-2 to the last event.
- **EARS-13** _(realizes: 030 US-1, 031 US-2)_ — WHEN the whole list has no public record (`listTotal` = 0), THE SYSTEM SHALL show the page's own empty state and no bar, count or «Показать ещё», whatever search or facets the URL carries; the events pages SHALL keep their panel and their empty states of 019 EARS-9.
- **EARS-14** _(realizes: 031 US-5, 019 US-8)_ — WHEN the list has records and none matches (`listTotal` above 0, `total` = 0), THE SYSTEM SHALL keep the bar, name what was searched for and say that the picked filters take part when they do, and offer one action that returns the whole list; the events page SHALL offer the weakening of 019 EARS-9 beside it.
- **EARS-15** _(realizes: 031 US-5, 019 US-8)_ — WHEN the read of a list fails, THE SYSTEM SHALL show, in place of the bar and the records, only the message that the list could not be loaded and «Повторить», and SHALL keep the state in the URL, so that a successful repeat brings back the typed text, the picked values and the length; the `side` events panel SHALL stay beside the message, as its approved canvas draws it; the page SHALL not say that nothing was found.
- **EARS-16** _(realizes: 031 US-3, 019 US-6)_ — WHILE a changed list is being read, THE SYSTEM SHALL keep the previous records on the screen marked busy and the bar usable, and SHALL apply the latest change when several follow each other; a skeleton in the shape of the page's cards SHALL be shown only on the first load.
- **EARS-17** _(realizes: 031 US-16, 030 US-17, 023 US-15, 019 US-7, 014 US-11)_ — WHILE the screen is narrow, THE SYSTEM SHALL keep the search in the page, and beside it, one under another, the facet when only one is drawn; with two or more drawn facets it SHALL put the facets behind «Фильтры», with the number applied («Фильтры (2)»), opening a sheet with a reset and «Показать N», N being the live total, and the `side` events panel keeping its search inside the sheet as it does today; the page SHALL not scroll sideways at 390 px.
- **EARS-18** _(realizes: 031 US-16, 030 US-17, 023 US-15, 019 US-7, 014 US-11)_ — WHEN a visitor uses a keyboard or a screen reader, THE SYSTEM SHALL name every field by its label, announce the result count and the no-match text when they change, keep focus on «Показать ещё» after it is pressed and move it to the first added record when the button disappears, and move focus from a removed chip to the next chip or, after the last, to its field; every list page SHALL pass the `playwright-axe` gate at 1280 and 390 in both themes.

**The read**

- **EARS-19** _(realizes: 031 US-3, 031 US-4, 031 US-17)_ — WHEN a public list is read, THE SYSTEM SHALL accept the search text `q` (up to 160 characters after trimming and normalisation), each facet as one or several values, and `limit` from 1 to 1000, and SHALL answer `{ data, total, listTotal, facets }`: the first `limit` matching records in the page's order, the number of all matches, the number of all public records of the list under the page's fixed filters, before the search and the facets, and for each facet its options `{ value, label, count }`, `count` being the records the option would give under the other facets and the search; a malformed query SHALL be refused with `400`, an unknown facet value SHALL be ignored, and more than 500 options SHALL never be answered at once, the picked ones being always among them; `limit` and its bounds SHALL not apply to the events reads, whose length stays `count` on «Будущие» and `from` / `to` on «Прошедшие» with the limits they ship today (019 LD-2).

**The lists**

- **EARS-20** _(realizes: 030 US-1, 030 US-2, 030 US-3)_ — WHEN a visitor opens `academy.doctor.school/projects`, THE SYSTEM SHALL offer search by the project's title and description and the facets «Стадия» (chips «Проект идёт», «Скоро», «Завершён») and «Результат» (the kinds of result that public projects declare), and SHALL show the cards of 030 EARS-11 in the order of 030 EARS-8, 12 first and 12 more at a time.
- **EARS-21** _(realizes: 031 US-8, 014 US-16)_ — WHEN the page of an expert or a project shows that record's broadcasts, THE SYSTEM SHALL page them with the module's «Показать ещё» and URL state, at the sizes of that page's spec, with no search, facets or count bar; a note beside the button («Показаны 5 из 12») is drawn where that page's canvas has it. **[Amended 2026-12-23 ([#1823](https://github.com/doctor-school/ds-platform/issues/1823)) — see «Amendment — 2026-12-23».]**
- **EARS-22** _(realizes: 023 US-2, 023 US-15)_ — WHILE a school has more than six published courses, THE SYSTEM SHALL serve the rows under «Найти курс» from the module — search by course title over all rows on the server, 10 first and 10 more at a time, the state in the URL — and SHALL leave the «Вы учитесь» cards (023 EARS-5) outside the list, unaffected by the search.
- **EARS-23** _(realizes: 019 US-6, 019 US-7, 019 US-8, 019 US-14, 019 US-15, 014 US-14)_ — WHEN a visitor opens the events page of either site, THE SYSTEM SHALL serve its facets, search, URL state and «Показать ещё» from the module with the look, the facet sets, the default specialty scope (019 LD-9) and the length rules (019 LD-2) unchanged, except for two changes: a wrong value in the link no longer drops the whole filter set (EARS-10), and the Academy page gains a search by event title in its side panel, applied to the feed, the month view and the «Идёт сейчас» strip alike, as on the doctor page: the strip follows the whole applied filter set (019 «Amendment — 2026-10-13»).
- **EARS-24** _(realizes: 014 US-7, 014 US-8, 014 US-16)_ — WHEN a signed-in visitor opens «Мои события» on either site, THE SYSTEM SHALL offer search by event title in each tab and show 10 events first and 10 more at a time in the order of 014 EARS-9, so that the full history stays reachable; switching the tab SHALL keep the search and return to the first length, and the tab counts SHALL keep counting the whole tab.

## Invariants

- No list page of either site holds search, facet or paging state outside the URL (EARS-8).
- The total, the shown records and the options of one answer come from one set of conditions (EARS-6, EARS-19); `listTotal` depends on the page's fixed filters only.
- A failed read is never shown as an empty list, and an empty list never as a failed one (EARS-13…EARS-15).
- A value in a link never widens what is public, and never reveals that a hidden record exists (EARS-10, EARS-19).
- After its slice, a moved list has no private search, filter or paging code left (EARS-20…EARS-24).

## Verification

| ID   | Test type                           | Proof                                                                                                                                                                                                                                                                                                                                                                   |
| ---- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V-1  | Vitest — `packages/schemas`         | The contract builder: query and answer shapes, limits, the URL codec round-trip, one bad value dropped alone, the comma form read, defaults not written (EARS-8, EARS-10, EARS-19)                                                                                                                                                                                      |
| V-2  | Vitest — `packages/listing`         | Facet kinds, chips, a facet with no options, the states, push and replace, the reset of the length, focus rules (EARS-1…EARS-4, EARS-7…EARS-9, EARS-12…EARS-18)                                                                                                                                                                                                         |
| V-3  | Vitest e2e — `apps/api`             | Text search on real Postgres: case, «ё», word order, spaces, `%` and `_` as text; OR inside a facet and AND between; counts under the other facets; a hidden record absent from data, both totals and options; `listTotal` unchanged by search and facets; `limit=1000` with a number of queries that does not grow with the records (EARS-5, EARS-6, EARS-13, EARS-19) |
| V-4  | Playwright — Academy `/experts`     | With slice S1: search, pick two projects, «Показать ещё», open a record, «назад», reload, the same link in a clean browser, reset; no match; failed read and «Повторить» (EARS-1…EARS-16)                                                                                                                                                                               |
| V-5  | Playwright — Academy `/projects`    | With slice S2: search, both facets, paging, the sheet at 390 (EARS-17, EARS-20)                                                                                                                                                                                                                                                                                         |
| V-6  | Playwright — doctor school          | With slice S3: 22 courses, search on the server, paging, back and reload; six courses without a bar (EARS-22)                                                                                                                                                                                                                                                           |
| V-7  | Playwright — events, both sites     | With slice S4: the existing events suites pass unchanged, plus a link with one bad value that keeps the rest, plus the Academy search by title in the feed, the month view, the «Идёт сейчас» strip and the sheet at 390 (EARS-5, EARS-10, EARS-23)                                                                                                                     |
| V-8  | Playwright — «Мои события»          | With slice S5: search and paging in both tabs, the tab switch, reload (EARS-24)                                                                                                                                                                                                                                                                                         |
| V-9  | Playwright + axe                    | Every moved page at 1280 and 390, both themes: keyboard path, focus after «Показать ещё» and after a removed chip, live count, axe (EARS-17, EARS-18)                                                                                                                                                                                                                   |
| V-10 | CI guard `lint:route-mount`, review | Every storefront page declares its list: none, the module, or an exception with its reason; a page declared `module` reaches `@ds/listing`. Review: each slice deletes the files named for it in the design; the registry row and the import boundary hold                                                                                                              |

EARS-21 is verified by the spec of the page that shows the section (031 first).

## Dependencies and sequencing

S1 (module, contract, experts) → S2 projects, S3 school courses, S4 events, S5 «Мои события». S2–S5 need S1 and not each other, except S5, which follows S4 in the same package. The slices and the files each deletes: [`050-design.md`](./050-design.md) «Slices».

## Amendment — 2026-12-23 — sections of a partner's page (source: [#1823](https://github.com/doctor-school/ds-platform/issues/1823), owner decision 2026-12-23)

> **Status:** the paged section is live in production on the expert page, so this is an amendment of EARS-21 (AGENTS.md §6). The RU twin is [`050-requirements-ru.md`](./050-requirements-ru.md) → «Amendment — 2026-12-23». It ships with slice S2.1 of [032](../032-investors-leaderboard/032-requirements-en.md) (EARS-17, EARS-30, EARS-31).

**What changes.** EARS-21 also covers a partner's page: its projects, its past events and its experts are paged by the module, at the sizes of 032, with no search, facets or count bar. A page may hold more than one such section. Each then keeps its own length in the URL, and «Показать ещё» in one leaves the lengths of the others as they are.

**What does not change.** The expert page, its sizes and its links: a page with one section keeps `count` in its URL.
