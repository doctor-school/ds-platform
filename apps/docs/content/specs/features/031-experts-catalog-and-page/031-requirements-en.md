---
title: "031 — Experts: the catalogue and the expert page (Requirements)"
description: "Requirements for the first version of feature 031: the public expert page /experts/{slug}, one module on academy.doctor.school and doctor.school, with the person, their broadcasts for both audiences and their projects with the role in each, and the Academy catalogue /experts on the shared list module of 050 with search by name, the «Проект» facet and the «Присоединиться» invitation. Covers the public reads behind them, the links from the Academy home, menu and footer, from event pages on both sites and from the course and school pages of doctor.school, the metadata of both pages, and what publishing and retiring an expert does to them. Nothing empty is drawn."
slug: 031-experts-catalog-and-page
status: In dev
issues: [4827, 4828, 3614]
surface: user-facing
storefronts: both
tracker: https://github.com/doctor-school/ds-platform/issues/1801
parent_issue: https://github.com/doctor-school/ds-platform/issues/1801
prior_decisions:
  - "Owner, 2026-12-15 (#1801) — the scope of the first version: the catalogue and the expert page, on the Academy"
  - "Owner, 2026-12-15 (#1801) — the expert page shows the broadcasts of both audiences; those for doctors are marked «Для врачей»"
  - "Owner Stage A, 2026-12-15 (#1801) — design-source/academy-experts.dc.html and design-source/academy-expert.dc.html, the person in the page header"
  - "Owner, 2026-12-24 (#3614) — doctor.school has its own expert page, and it is the same module as on the Academy: the code is edited once and the change applies to both sites"
  - "ADR-0013 §A1 — one capability, one owner package; a host adds only thin projections"
  - "ADR-0016 §3, §4 — the expert as a first-class entity and the public expert card"
  - "ADR-0014 §2 — every EARS clause carries `realizes:`"
  - "ADR-0006 §4 — triplet layout, flat EARS numbering"
  - "050 EARS-1…EARS-19, EARS-21 — the list module: bar, facets, chips, count, paging, URL state, states, read contract"
  - "029 EARS-12…EARS-16 — the home experts block, the shared expert card, the public experts list"
  - "012 LD-12, EARS-8, EARS-12, EARS-29 and «Amendment — 2026-12-15» — audiences, public speakers, public reads, and the exception for the expert page"
  - "004 EARS-21 — a cancelled event keeps its date slot until its start"
  - "030 EARS-8 — the outputs line of a public project"
lang: en
---

> **EN (this)** · **RU:** [`031-requirements-ru.md`](./031-requirements-ru.md)
>
> Product source: [`031-product.md`](./031-product.md). Look and copy: `design-source/academy-expert.dc.html`, `design-source/academy-experts.dc.html`, `design-source/unit-expert-card.dc.html`, `design-source/unit-event-card.dc.html`; the blocks under their «Отложено» switches are not part of this version. Design: [`031-design.md`](./031-design.md) · Scenarios: [`031-scenarios.feature`](./031-scenarios.feature).

# 031 — Experts: the catalogue and the expert page (Requirements)

## Outcomes

- A visitor of the Academy sees who makes it, finds a person by name or by project, and opens their page.
- From an expert's page a visitor reaches every broadcast the person took part in, on the site that shows it, and every public project with the person's role.
- A page with little known about the person looks finished: what is unknown is not there.
- An operator publishes or retires a card once, and the catalogue, the page and every link to it follow.

## Scope

- The expert page `/experts/{slug}` and the catalogue `/experts` on `academy.doctor.school`, open without an account. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — doctor.school has the expert page too, without the catalogue; see «Amendment — 2026-12-24».]**
- The public reads the pages need: one expert, the expert's broadcasts, and the outputs of the expert's projects.
- The ways in: the cards and the catalogue link of the home block, speaker names on Academy event pages, the menu and the footer. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — doctor.school has its own ways in; see «Amendment — 2026-12-24».]**
- The amendment of 012 that lets this one page show the broadcasts of both audiences.

### Out of scope

- Search, facets, chips, result count, «Показать ещё», URL state, list states and the shape of the list read: 050 owns them; 031 states its settings only.
- The fields needed to publish an expert: #4798. Retiring and restoring in the admin: #1295, #1296, #1977. Removal of an expert's content: #1306.
- The expert page on doctor.school: #3614. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — it is part of 031; the experts catalogue on doctor.school is not decided and stays out of scope; see «Amendment — 2026-12-24».]** «Это я»: #1828.
- Groups of experts, earnings, the citation index, the growth path, the leaderboard, an expert's lessons and publications, project roles other than curator and member.
- Links to experts from a project's team (030), a column's author (048) and the application page (033): later steps of those features.

## Constraints

- The pages may reach production only after an operator can retire and restore an expert (#1295, #1296, #1977): every merge to `main` ships by itself.
- The catalogue and the home show a person by the one shared expert card, and broadcasts by the one shared event card; 031 makes no second copy.
- Texts address the reader as «вы», do not call all experts doctors, and say nothing about price or payment.
- The canvases win on look and copy, except in three places, where the lead decisions of 2026-12-15 on #1801 override the canvas or the shared card: a past broadcast without a recording has no recording line (EARS-4), the projects heading with one project (EARS-7), and the text of the closing block (EARS-9).

## Prior decisions

The owner decisions are listed in the frontmatter. The spec builds on ADR-0013 §A1 (one owner package per capability), ADR-0016 §3–4 (the expert as an entity and the public card), ADR-0014 §2 and ADR-0006 §4 (traceability and layout of the triplet). The lead decisions of 2026-12-15 are recorded with their reasons in [`031-design.md`](./031-design.md).

## Event Model

**Commands** — none: the feature only reads. Publishing, retiring and restoring an expert are commands of 012.

**Events** — none.

**Read models** — `PublicExpert` (012), one by address; `ExpertBroadcasts`: the live, the upcoming and the past broadcasts of one expert with the audience of each; the expert's projects with the role (012) and the outputs; the experts list in the contract of 050 EARS-19, whose `listTotal` is the number of all published experts.

**Policies** — «what is unknown is not drawn»; «a failed part says so and never looks empty»; «a name is a link only where its page opens»; «a hidden person cannot be told apart from one who never existed».

## EARS requirements

> Flat numbering per ADR-0006 §4. «Broadcast» below means an event; «public» means published and neither retired nor removed; a project is public only when it also declares at least one result (030 EARS-8).

**The expert page**

- **EARS-1** _(realizes: US-7, US-15)_ — WHEN a visitor, signed in or not, opens `/experts/{slug}` of a published expert, THE SYSTEM SHALL serve the page; for an unknown, draft, retired or removed expert both the page and its public reads SHALL answer exactly as for an address that never existed — the site's ordinary 404 page with status `404`, and `404` from the reads — with nothing about the person in it.
- **EARS-2** _(realizes: US-7, US-11)_ — WHEN the expert page is shown, THE SYSTEM SHALL present the person in the page header: the photo, or the initials when there is none, the name, and those of professional role, credentials, affiliation and biography that are filled in; an absent one SHALL leave no line, label or placeholder, and a role and credentials equal word for word SHALL be shown once, here and on the expert card.
- **EARS-3** _(realizes: US-8, US-9)_ — WHEN an expert's broadcasts are read, THE SYSTEM SHALL return every public broadcast in which the person is a speaker or a moderator, once each, for both audiences and with the audience of each, in three groups: those on air now, by their state; the upcoming ones, the nearest first, an upcoming broadcast cancelled after publication keeping its place until its start time; and the past ones, the most recent first, with the number of all of them. A draft, retired or removed broadcast SHALL be in none of the groups, and a cancelled one never among the past. A broadcast that was published, never went on air and is more than 6 hours past its start SHALL be in no group until its state changes, as in the lists of both sites (004 EARS-7). **[Amended 2026-12-29 ([#4986](https://github.com/doctor-school/ds-platform/issues/4986)) — an event leaves the upcoming group at the later of its planned end and 6 hours after its start: 004 EARS-23.]**
- **EARS-4** _(realizes: US-8, US-9, US-11)_ — WHEN the expert has at least one such broadcast, THE SYSTEM SHALL show the section «Эфиры» with the groups «Сейчас», «Предстоящие» and «Прошедшие» in this order, each only when it has a broadcast, as shared event cards that mark a broadcast for doctors «Для врачей», a running one as on air and a cancelled one «Отменено» without an offer to register; no text SHALL say whether the person spoke or moderated, and a past broadcast without a recording to play SHALL carry neither a recording line nor a button — «Без записи» of the other lists is not written here; without any broadcast the section SHALL not be drawn.
- **EARS-5** _(realizes: US-8, US-9)_ — WHEN a visitor opens a broadcast from the expert page, THE SYSTEM SHALL lead to its event page on the site of its audience: on doctor.school for one marked «Для врачей», on the Academy for any other.
- **EARS-6** _(realizes: US-8)_ — WHEN the expert has more than 5 past broadcasts, THE SYSTEM SHALL page them by 050 EARS-21, 5 first and 10 more at a time, with the note «Показаны 5 из 12» beside the button; the length in the URL SHALL cover the past broadcasts only, and the running and upcoming ones SHALL always be shown in full.
- **EARS-7** _(realizes: US-10, US-11)_ — WHEN the expert takes part in at least one public project, THE SYSTEM SHALL show the projects section after the broadcasts, headed «Участие в проектах — роль в каждом своя», or only «Участие в проектах» when there is one project: each project once, with its title, the person's role «Куратор» or «Участник», the line of its outputs when it has any, and a link to the project page; without such a project the section SHALL not be drawn. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — from doctor.school a project opens on the Academy; see «Amendment — 2026-12-24».]**
- **EARS-8** _(realizes: US-11)_ — WHEN the broadcasts or the projects cannot be read, THE SYSTEM SHALL keep the rest of the page working and show in place of that section what could not be loaded and «Повторить», which reads that section again; the page SHALL not say or imply that there are none.
- **EARS-9** _(realizes: US-1, US-7)_ — WHEN the catalogue is open to visitors, THE SYSTEM SHALL lead from the expert page to it by the breadcrumb «Эксперты» above the name and by «Все эксперты» in the closing block; until then neither the breadcrumb nor the closing block as a whole SHALL be drawn. The block SHALL read «Другие эксперты Академии и их эфиры.», and «Другие эксперты Академии, их эфиры и проекты.» once at least one public project has a published expert. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — the rule is read per site: doctor.school has no catalogue, so its expert page has neither; see «Amendment — 2026-12-24».]**
- **EARS-10** _(realizes: US-7, US-11, US-15)_ — WHEN the expert page or the catalogue is served, THE SYSTEM SHALL give it its own title, description, canonical address and Open Graph data, and the expert page also structured data of a person, all composed of filled-in fields only and without the photo; a page that answers `404` SHALL carry none of the person's data. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — each site gives its own address; see «Amendment — 2026-12-24».]**

**The catalogue**

- **EARS-11** _(realizes: US-1, US-2, US-3, US-6)_ — WHEN a visitor, signed in or not, opens `/experts`, THE SYSTEM SHALL show the page header with the number of all published experts (`listTotal`, 050 EARS-19), which a search or a filter does not change, and the cards of the published experts in the order of the home block (029 EARS-16), nobody being left out for an empty field; a card SHALL show the photo or the initials, the name, and those of role, credentials, affiliation and first project that are known, and SHALL open the expert's page as a whole.
- **EARS-12** _(realizes: US-3, US-4, US-5, US-17)_ — WHEN the catalogue is shown, THE SYSTEM SHALL serve it from the list module (050 EARS-1…EARS-19) with these settings: search «Имя» over the surname, first name and patronymic; one facet «Проект» with its own search and several values, offering the public projects that have at least one published expert; 24 experts first and 24 more at a time.
- **EARS-13** _(realizes: US-17)_ — WHILE one or several projects are picked, THE SYSTEM SHALL name on each card a picked project in which the expert takes part, and the expert's first project otherwise.
- **EARS-14** _(realizes: US-14, US-5)_ — WHEN the catalogue is shown, THE SYSTEM SHALL show after the list the invitation «Здесь может быть ваше имя» with «Присоединиться», which leads to `/apply` (033); it SHALL stay when nobody matches and when the list could not be loaded, and SHALL not be drawn while the first load lasts. WHEN there is no published expert, the page SHALL say that the community is only gathering and offer «Присоединиться» instead of the list and the invitation.

**Ways in**

- **EARS-15** _(realizes: US-12)_ — WHEN the Academy home shows the block «Кто стоит за Doctor.School», THE SYSTEM SHALL open the expert's page from every card, and, once the catalogue is open and more experts are published than the block shows on that screen, SHALL offer «Все N экспертов» leading to the catalogue, N being the number of published experts.
- **EARS-16** _(realizes: US-13)_ — WHEN an event page names a speaker, THE SYSTEM SHALL make the name a link to the expert's page on the Academy and leave it plain text on doctor.school (020 EARS-2); an expert who is not public SHALL not be linked anywhere. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — the name is a link on doctor.school too; see «Amendment — 2026-12-24».]**
- **EARS-17** _(realizes: US-1)_ — WHEN the catalogue is open to visitors, THE SYSTEM SHALL offer «Эксперты» in the menu and in the footer of every Academy page, and SHALL mark it as current on the catalogue and on an expert's page.

**Both pages**

- **EARS-18** _(realizes: US-15)_ — WHEN an operator publishes, retires or restores an expert, or retires a project or a broadcast, THE SYSTEM SHALL reflect it on the next read of the catalogue, its count and facet, the expert page, the home block and the event pages, with no other action; a restored expert SHALL stay hidden until published again and SHALL then open at the same address.
- **EARS-19** _(realizes: US-16)_ — WHEN a visitor uses a phone, a keyboard or a screen reader, THE SYSTEM SHALL offer everything above in the same order without sideways scrolling at 390 px, with one tab stop per card named by its person, broadcast or project, and with a retry announced; both pages SHALL pass the `playwright-axe` gate at 1280 and 390 in both themes.
- **EARS-20** _(realizes: US-1, US-7)_ — WHEN `/experts` or `/experts/{slug}` is requested on doctor.school, THE SYSTEM SHALL answer as for a page that does not exist there. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — this now holds for `/experts` only; `/experts/{slug}` opens; see «Amendment — 2026-12-24».]**

## Invariants

- A draft, retired or removed expert, project or broadcast is in no list, count, facet, link or metadata of these pages (EARS-1, EARS-3, EARS-7, EARS-11, EARS-18).
- No heading, label, dash or promise stands without content (EARS-2, EARS-4, EARS-7).
- A failed read is never shown as an absence (EARS-8; 050 EARS-15).
- No link leads to a page that is not open (EARS-9, EARS-15…EARS-17).
- Outside the expert page every event list, count and calendar still shows one audience (012 EARS-29).

## Verification

| ID  | Test type                              | Proof                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V-1 | Vitest e2e — `apps/api`                | One expert by address and the same `404` for unknown, draft, retired and removed; broadcasts: both audiences, speaker and moderator once, live older than six hours, cancelled before and after its start, hidden ones absent, past total and order; project outputs (EARS-1, EARS-3, EARS-7)                                                                                                                                                                                                                                                       |
| V-2 | Vitest e2e — `apps/api`                | Publish, retire, restore and publish again, seen by the expert, list, count, facet and speaker reads; the other event lists still hold one audience (EARS-11, EARS-18)                                                                                                                                                                                                                                                                                                                                                                              |
| V-3 | Vitest — storefront packages           | Absent lines, equal role and credentials once, groups and marks, the host of each link, the picked project on the card, metadata from filled fields only and without the photo (EARS-2, EARS-4, EARS-5, EARS-10, EARS-13). **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — also the project link of each host, the page without a catalogue, and the name links of the course and school pages (EARS-7, EARS-9, EARS-16); see «Amendment — 2026-12-24».]**                                              |
| V-4 | Playwright — Academy `/experts/{slug}` | Home card and speaker name → the page → a past broadcast on each site; paging of 12 past broadcasts, reload and «назад»; a project; one failed section and «Повторить»; a person with a name only; `404` (EARS-1…EARS-8, EARS-15, EARS-16)                                                                                                                                                                                                                                                                                                          |
| V-5 | Playwright — Academy `/experts`        | Menu → catalogue → search and project → expert → «назад»; no match; empty; failed read; the invitation; the link from the home (EARS-9, EARS-11…EARS-15, EARS-17)                                                                                                                                                                                                                                                                                                                                                                                   |
| V-6 | Playwright + axe                       | Both pages at 1280 and 390, both themes, keyboard path (EARS-19). **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — the expert page on each site; see «Amendment — 2026-12-24».]**                                                                                                                                                                                                                                                                                                                        |
| V-7 | Playwright — doctor.school             | Both addresses answer `404`; speaker names on an event page are plain text (EARS-16, EARS-20). **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — replaced: a speaker's name on an event page → the expert's page without the breadcrumb and the closing block; a broadcast for doctors opens on doctor.school, one for experts and a project on the Academy; an expert who is not public and `/experts` answer `404` (EARS-1, EARS-5, EARS-7, EARS-9, EARS-16, EARS-20); see «Amendment — 2026-12-24».]** |

## Dependencies and sequencing

| Slice                | EARS                                                                                                       | Blocked by                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| S1 — the expert page | EARS-1…EARS-8, EARS-16; for the expert page EARS-10, EARS-18…EARS-20; the cards of EARS-15                 | #1295, #1296 (expert part), #1977, #4821, #4815 |
| S2 — the catalogue   | EARS-9, EARS-11…EARS-14, EARS-17; for the catalogue EARS-10, EARS-18…EARS-20; «Все N экспертов» of EARS-15 | S1, #4821                                       |

What each slice touches: [`031-design.md`](./031-design.md) «Slices».

## Amendment — 2026-12-24 — one expert page on both sites (source: [#3614](https://github.com/doctor-school/ds-platform/issues/3614), [owner decision 2026-12-24](https://github.com/doctor-school/ds-platform/issues/3614#issuecomment-8027165681))

> **Status:** in production the expert page is live on the Academy and its address answers `404` on doctor.school, so this is an amendment of «Scope», EARS-7, EARS-9, EARS-10, EARS-16, EARS-20 and V-3, V-6, V-7 (AGENTS.md §6). The RU twin is [`031-requirements-ru.md`](./031-requirements-ru.md) → «Amendment — 2026-12-24»; how it is built: [`031-design.md`](./031-design.md) → «Amendment — 2026-12-24».

**What changes.** doctor.school has the expert page. It is the same module as on the Academy, with the same content, texts and look. A site states only its own routes; there is no second version of the page or of any of its blocks.

- **EARS-16 — ways in.** The clause reads: WHEN an event page on either site names a speaker, or a page of doctor.school names the author of a course or the leading expert of a school, THE SYSTEM SHALL make the name a link to the expert's page on the same site; an expert who is not public SHALL not be linked anywhere. The author is named in the course header and in the block «Автор курса» (023 EARS-11, 024 EARS-14), the leading expert in the header of the school page (023 EARS-4). Only the name is the link; the role beside it stays text.
- **EARS-20 — the addresses.** The clause reads: WHEN `/experts/{slug}` is requested on doctor.school, THE SYSTEM SHALL serve the expert page by EARS-1…EARS-10; WHEN `/experts` is requested there, THE SYSTEM SHALL answer `404`, as for a page that does not exist.
- **EARS-9 — no way to a catalogue that is not there.** doctor.school has no experts catalogue, so its expert page has neither the breadcrumb «Эксперты» nor the closing block, and it does not link to the catalogue of the Academy.
- **EARS-7 — projects.** doctor.school has no project page (030 EARS-19), so a project opens from there on the Academy. 030 EARS-19 stays as it is: the projects catalogue and the project page are on the Academy only.
- **EARS-10 — metadata.** The canonical address, the Open Graph address and the address in the structured data are those of the site that serves the page.

**What does not change.** The Academy page and its catalogue. The public reads and the rule of who is public (EARS-1). The broadcasts of both audiences and the mark «Для врачей» (EARS-3, EARS-4), and the site each broadcast opens on (EARS-5): the one of its audience, whichever site the visitor comes from. The menu and the footer of doctor.school have no «Эксперты» item (EARS-17 is about the Academy).
