---
title: "Feature 031 — Experts: the catalog and the expert page (PRD, first version)"
description: "Product requirements for the first version of feature 031: the public «Эксперты» catalog on academy.doctor.school with search by name, a filter by project and the «Присоединиться» invitation, and a page for every published expert, the same on academy.doctor.school and doctor.school, with who they are, their broadcasts with the way to the recordings, and their projects with the role in each. Links from the Academy home, from event pages and from the course and school pages of doctor.school lead to it. Only what is known about a person is shown; nothing is shown empty. Re-specifies PRD 016 for the Academy's audience of experts and partners. Feature 031 of the two-site IA epic; source of the 031 EARS triplet (ADR-0014)."
slug: two-site-ia-031-experts-catalog-product
epic: ../../product/two-site-ia/brief.md
status: Draft
surface: user-facing
storefronts: both
lang: en
---

> **EN (this)** · **RU:** [`031-product-ru.md`](./031-product-ru.md)

> Epic: [Doctor.School relaunch — two-site IA — product brief](../../product/two-site-ia/brief.md) · Scope of record: the owner decision of 2026-12-15 in [#1801](https://github.com/doctor-school/ds-platform/issues/1801) and the owner decisions of the same day on [which broadcasts the page shows](https://github.com/doctor-school/ds-platform/issues/1801#issuecomment-7729478079) and on [the project filter and the page header](https://github.com/doctor-school/ds-platform/issues/1801#issuecomment-7734959901) · [Functional map](../../product/two-site-ia/functional-map-ru.md) §B row 031 and §E (016 → 031) · Domain decision: ADR-0016 §3, §4 · Prior art: [PRD 016](../016-experts-catalog/016-product.md) (never built).
>
> Marks: _(lead decision)_ is a decision of the technical lead, 2026-12-15. Everything else follows the owner decision or a rule that already works on the platform.

## Feature summary

The Academy is made by people, yet today they can only be seen in passing: a few cards on the home page and a name on an event page. Neither leads anywhere. A visitor who liked a speaker cannot find their other broadcasts; a partner cannot see who they would be working with; an expert thinking of joining cannot see whom they would be joining.

Feature 031 adds two public places on `academy.doctor.school`:

- **the «Эксперты» catalog** — everyone whose card is published, with search by name, a filter by project and the «Присоединиться» invitation;
- **the expert page** — who the person is, their broadcasts with the way to the recordings, and their projects with the role in each.

The expert cards on the Academy home and the speakers on event pages start leading to the expert page. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — The expert page opens on doctor.school too: the same page, without a catalogue beside it. See [«Amendment — 2026-12-24»](./031-requirements-en.md).]**

**Whom it is for.** The Academy's visitors are experts and partners, not doctors looking for training. The experts themselves are not all doctors either: among them are people from pharma marketing, a facilitator and a medical lawyer. No text on these pages calls the whole community «врачи» or assumes the reader is a doctor.

**What there is to show.** On 2026-12-15 there are 13 published experts: 8 have a photo, 8 an affiliation, 11 credentials, and 2 have no professional role. Twelve have past broadcasts, one to five each: seven only broadcasts for the Academy's audience, three only broadcasts for doctors, two both kinds. One expert has no broadcasts; nobody has an upcoming broadcast or a public project. So the usual page today is a person with a few past broadcasts, and on some pages little is known about the person. The feature must look finished on exactly this data, and keep working when there are a few hundred experts with projects and upcoming broadcasts.

## User stories

**Catalog**

- **US-1** — As an **expert or partner visiting the Academy**, I open «Эксперты» from the site navigation and see the people who make the Academy, so I can judge whom I would be working with.
- **US-2** — As a **visitor**, each card tells me who the person is, as far as it is known, and opens their page.
- **US-3** — As a **visitor**, I can reach every expert even when there are hundreds of them, and I always understand whether I am looking at everyone or at a part.
- **US-4** — As a **visitor looking for a particular person**, I type any part of their name and find them, without remembering the full name.
- **US-5** — As a **visitor whose search found nobody**, I am told so plainly and return to the full catalog in one action.
- **US-6** — As a **visitor who sees two people with the same name**, I can tell them apart and open the right one.
- **US-17** — As a **visitor interested in particular projects**, I pick one or several of them and see the experts who take part in any of them, even when there are hundreds of projects to choose from.

**Expert page**

- **US-7** — As a **visitor**, I open an expert's page and understand who this person is: photo, name, role, credentials, affiliation and a short biography.
- **US-8** — As a **visitor**, I see all the past broadcasts the expert took part in, those for the Academy's audience and those for doctors, and go from any of them to its page, where the recording is, so one good broadcast leads me to the others.
- **US-9** — As a **visitor**, when the expert takes part in an upcoming broadcast, for either audience, I see it first and go to its page, where I can register.
- **US-10** — As a **visitor**, when the expert takes part in projects, I see them with the person's role in each and go to the project.
- **US-11** — As a **visitor**, I never meet an empty heading, a dash or a «скоро» promise: what is unknown or absent is simply not there, and the page still looks complete.

**Ways in and out**

- **US-12** — As a **visitor of the Academy home**, I open an expert from their card in «Кто стоит за Doctor.School», and I can go from the block to the whole catalog.
- **US-13** — As a **visitor of an event page on the Academy**, I open a speaker's page from their name. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — As a visitor of doctor.school I do the same from an event page, from the author of a course and from the leading expert of a school. See [«Amendment — 2026-12-24»](./031-requirements-en.md).]**
- **US-14** — As an **expert who is not with the Academy yet**, I see in the catalog an invitation to join, and «Присоединиться» takes me to the application page.

**Operator and access**

- **US-15** — As an **operator**, I describe an expert once, and the catalog, their page and the links to it follow: publishing makes the person visible, retiring removes them everywhere. I do not assemble pages by hand.
- **US-16** — As a **visitor on a phone, or one who uses a keyboard or a screen reader**, I can do all of the above just as well.

## Flows

**Look through the catalog (US-1, US-2, US-3)**

1. Any visitor, signed in or not, opens «Эксперты» from the Academy navigation or footer, or from the home page.
2. They see the cards of the published experts. A card shows the photo, or initials when there is none, the name, and those of role, credentials, affiliation and first project that are known. The whole card opens the expert's page.
3. The order is the same as on the home page: those published earliest come first. _(lead decision: two places with one order never contradict each other, and nobody is ranked by achievements)_
4. With today's 13 people everyone is on the page at once. When there are more than 24, the catalog shows the first 24 and adds 24 more each time the visitor presses «Показать ещё», until everyone is shown. _(lead decision)_
5. The catalog states how many experts there are. The number is counted from the published cards at the moment of viewing. While only a part is shown, the page makes that clear. _(lead decision)_

The search, the filter, the result count and «Показать ещё» come from the shared list module of both sites (feature [050](../050-list-module/050-requirements-en.md), [#4810](https://github.com/doctor-school/ds-platform/issues/4810)), which the catalog sets up for experts.

**Find a person (US-4, US-5, US-6)**

1. The visitor types a part of a surname, first name or patronymic. The search covers the whole catalog, not only the cards already on the screen.
2. Capital letters, extra spaces and the order of the words do not matter, and «ё» and «е» are the same letter: «семенов» finds «Семёнов», «Анна Петрова» and «Петрова Анна» give the same result. _(lead decision)_
3. The catalog shows those who match, in the same order, and says how many were found. _(lead decision)_
4. If nobody matches, the page names what was searched for, says that no such expert was found, and offers «Сбросить всё». It returns the full catalog.
5. People with the same name are all shown as separate cards. Their photo, role and affiliation tell them apart, and each has their own page and address. When neither card has anything filled in, the operator has to complete them; the site does not invent a difference. _(lead decision)_
6. After opening an expert and going back, the visitor returns to the same search result, and a link to the result can be sent to someone. _(lead decision)_

**Filter by project (US-17)**

The filter is part of the first version by [owner decision](https://github.com/doctor-school/ds-platform/issues/1801#issuecomment-7734959901); how it works is decided by the lead and approved by the owner [on the mockup](https://github.com/doctor-school/ds-platform/issues/1801#issuecomment-7735916538).

1. Next to the name search stands the «Проект» field. The visitor opens its list and finds a project by typing a part of its title, so 3 projects and 200 are equally easy to choose from.
2. Only projects that have at least one published expert are offered, in alphabetical order.
3. The visitor can pick several projects. The catalog shows every expert who takes part in any of them. If a name is typed as well, an expert has to match both the name and one of the picked projects.
4. The typed name and every picked project stand under the fields as chips. Each is removed on its own, and «Сбросить всё» removes all of them at once. The page says how many experts were found.
5. While a project is picked, an expert's card names that project, not simply the first one the expert has; if the expert takes part in several of the picked projects, the card names one of them.
6. The picked projects survive opening an expert and going back, and they are part of a link sent to someone, like the search. _(lead decision)_
7. While no project has a published expert, as today, there is nothing to choose from and the field is not drawn. It appears by itself with the first such project.

**Read an expert's page (US-7…US-11)**

The page goes in this order: the person in the page header, the broadcasts, the projects, the link to the whole catalog. The owner chose the header for the person and approved the composition [on the mockup](https://github.com/doctor-school/ds-platform/issues/1801#issuecomment-7735916538).

1. The visitor opens the page from a card, a speaker's name or a direct link. From the page they can go to the whole catalog: by the link above the name and by «Все эксперты» at the end of the page. _(way to the catalog: lead decision)_ **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — The page on doctor.school has neither: that site has no experts catalog. See [«Amendment — 2026-12-24»](./031-requirements-en.md).]**
2. First comes the person: the name, and whatever is known of photo, role, credentials, affiliation and biography. When the role and the credentials are word for word the same, the text is shown once, here and on the card. _(lead decision)_
3. Then come all the broadcasts they took part in, for the Academy's audience and for doctors. Those for doctors are marked «Для врачей». _([owner decision](https://github.com/doctor-school/ds-platform/issues/1801#issuecomment-7729478079))_ Both kinds stand in one list ordered by date. _(lead decision)_ Upcoming ones stand before past ones; the nearest upcoming and the most recent past come first. _(lead decision)_ The 5 most recent past broadcasts are shown first, and «Показать ещё» adds 10 more at a time; while only a part is shown, the page says how many of them there are. _(lead decision)_ The section is about taking part: broadcasts where the person spoke and those they moderated stand in one list, and no text says the person was the speaker. _(lead decision)_
4. Each broadcast leads to its event page: one marked «Для врачей» opens on doctor.school, any other on the Academy. A past one leads to the recording: whoever is not signed in is invited to sign in there, as now, and returns to the same recording. On doctor.school the visitor meets that site's own event page, where signing in, registration and the recording work as they do there today. If a broadcast has no recording yet, the list does not promise one and the event page says what to expect.
5. Then come the public projects the expert takes part in, each with their role — the project's curator or a member — and a way to the project page. Today nobody has one, so the section is not on any page; it appears by itself with the first project. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — From doctor.school a project opens on the Academy: that site has no project pages. See [«Amendment — 2026-12-24»](./031-requirements-en.md).]**

**Come from other pages (US-12, US-13)**

1. On the home page every card in «Кто стоит за Doctor.School» opens the expert's page. When more experts are published than the block shows, the block also has a link to the whole catalog.
2. On an Academy event page the speaker's name opens their page.
3. The same event page on doctor.school gets no link: that storefront has no expert page yet (#3614). **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — Replaced by an owner decision: on doctor.school the names of the speakers of an event, of the author of a course and of the leading expert of a school open the expert's page on that site. See [«Amendment — 2026-12-24»](./031-requirements-en.md).]**

**Join (US-14)**

1. The invitation stands in the catalog next to the people it invites the reader to join, with the same meaning as on the home page. «Присоединиться» leads to the application page `/apply` (033).
2. It stays available when a search finds nobody. _(lead decision)_

**Publish and retire (US-15)**

1. The operator publishes an expert's card. The person appears in the catalog, the page opens, and their speaker and home-page entries lead to it. What a card needs to be published is decided in [#4798](https://github.com/doctor-school/ds-platform/issues/4798) (owner decision, 2026-12-15): a name and at least a position or credentials; the affiliation, the biography and the photo are optional. 031 does not add to this rule. So a card without some of these is an ordinary case, and its page must look finished.
2. The operator retires the card, for example while it is being corrected. The person disappears from the catalog, the search, the count and the home page; the page address answers as any page that does not exist and reveals nothing about the person.
3. A restored expert comes back as a draft and becomes visible only after being published again, at the same address.
4. When a person asks to be taken off the site, the operator retires the card: the person is nowhere on the site and the address answers as a page that does not exist, but their data stays stored on the platform. This holds until the removal of the expert's content (012) is built in [#1306](https://github.com/doctor-school/ds-platform/issues/1306). From then on the operator uses the removal for such a request. For a visitor the result is the same, but the name, the photo and the texts are erased, and this card can be neither restored nor published again.
5. The only curator of a published project cannot be retired: the platform refuses until the project has another curator or is itself retired (012). On removal, the operator settles who curates each such project, or retires the project, as part of the same action.

Publishing already works for experts. Retiring, restoring and removal do not exist yet. Retiring and restoring are built in [#1295](https://github.com/doctor-school/ds-platform/issues/1295) and [#1296](https://github.com/doctor-school/ds-platform/issues/1296), with the admin control of [#1977](https://github.com/doctor-school/ds-platform/issues/1977). **The pages open to visitors only together with them**: a public page about a person cannot be released while the operator has no way to take it down. _(lead decision)_ 031 does not wait for the removal of content, because retiring already takes the person off the site.

**What the visitor sees in special situations**

| Situation                                                          | What the visitor sees                                                                                                                                                                                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Only the name is known (only cards published earlier)              | Initials in place of the photo and the name; no empty lines, no placeholder text                                                                                                                                                            |
| No professional role, credentials, affiliation, biography or photo | The card and the page without that line; initials in place of the photo                                                                                                                                                                     |
| The role and the credentials are word for word the same            | The text once, on the card and on the page _(lead decision)_                                                                                                                                                                                |
| No project has a published expert (now)                            | No «Проект» field, only the name search; the field appears by itself with the first such project                                                                                                                                            |
| Nobody has both the typed name and one of the picked projects      | The page says that nobody was found; the chips stay in view and are removed one by one or with «Сбросить всё»                                                                                                                               |
| No broadcasts at all                                               | No broadcasts section and no message about their absence                                                                                                                                                                                    |
| Only past broadcasts (most experts now)                            | Only the past ones; no empty «upcoming» section                                                                                                                                                                                             |
| Only upcoming broadcasts                                           | Only the upcoming ones                                                                                                                                                                                                                      |
| A broadcast is on air now                                          | It stands first, before the upcoming ones, is marked as running now and leads to its event page _(lead decision)_                                                                                                                           |
| An upcoming broadcast is cancelled                                 | As in the broadcast lists of both sites (004): until its start time it keeps its place among the upcoming ones, is marked «Отменено», offers no registration and leads to its event page; it is never among the past ones _(lead decision)_ |
| No public projects (everyone now)                                  | No projects section on the page, no project line on the card                                                                                                                                                                                |
| A project is retired                                               | It disappears from the pages of its experts                                                                                                                                                                                                 |
| An expert is a draft, retired or removed                           | Not in the catalog; the page is not served; not named among the speakers of events either, as the platform already works (012)                                                                                                              |
| An expert's name is shown somewhere, but there is no page to open  | Plain text, never a link that leads nowhere                                                                                                                                                                                                 |
| No published experts at all                                        | The catalog says that the community is only gathering and invites the reader to join, as the home page does; there is no search over an empty list _(lead decision)_                                                                        |
| The catalog did not load                                           | A plain message that it failed and a way to try again; never «экспертов нет» _(lead decision)_                                                                                                                                              |
| A part of the expert page did not load                             | The rest of the page works, and the failed part says so and can be retried; a failure never looks like «эфиров нет» _(lead decision)_                                                                                                       |

## Product acceptance criteria

- The catalog and the expert pages are open to everyone without an account, and the catalog is reachable from the Academy navigation and footer.
- The catalog contains exactly the published experts. An expert without broadcasts, projects, a photo or a role is not left out.
- Every expert in the catalog can be reached by looking through it and by searching for any part of their name; the search ignores case and the difference between «ё» and «е».
- The catalog is narrowed by project: several can be picked, and an expert of any picked project is shown. Only projects with a published expert are offered, in alphabetical order, and a project is found by a part of its title.
- Every picked project is visible and can be removed on its own; while one is picked, the cards name it. While there is no project to offer, there is no «Проект» field.
- A search or a filter with no result explains itself and is cleared in one action.
- The search and the picked projects are kept when the visitor opens an expert and goes back, and when a link to the result is sent to someone.
- Every number on these pages is counted from the platform's data when the page is viewed. There are no typed-in numbers, ratings or achievement counters.
- The expert page shows the known facts about the person, their broadcasts and their public projects with the role, and shows no section, label or line that has no content. The same text is never shown twice as the role and as the credentials.
- The expert page lists the broadcasts the person took part in for both audiences. Each one for doctors is marked «Для врачей» and opens on doctor.school; each of the others opens on the Academy. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — This holds whichever of the two sites the page is opened on. See [«Amendment — 2026-12-24»](./031-requirements-en.md).]**
- This is an exception to the rule that a broadcast is listed on one site only (012 EARS-29), and it holds for the expert page alone: the lists, counts and calendars of both sites stay as they are.
- From any past broadcast that has a recording, the visitor reaches the recording through the event page; from an upcoming one, the registration.
- A draft, retired or removed expert is in no list, count or search result, and their address does not reveal that such a person exists.
- The home page cards, the link from the home page to the catalog and the speaker names on Academy event pages work from the day the pages open; no link leads to a page that is not there. **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — On doctor.school the names of speakers, course authors and leading experts of schools lead to the page of that site; an expert who is not public is linked nowhere. See [«Amendment — 2026-12-24»](./031-requirements-en.md).]**
- «Присоединиться» leads to the application page 033.
- Texts address the reader as «вы», do not call all experts doctors, and contain no wording about price or payment.
- Both pages work on a phone and from the keyboard, and pass the platform's accessibility check.
- A person is shown by the same shared card in the catalog and on the home page, and the expert's broadcasts by the platform's shared event list, which serves this page with the broadcasts of both audiences. The catalog's search, filter and paging are those of the shared list module ([050](../050-list-module/050-requirements-en.md)). 031 makes no second copy of any of them.

## Out of scope

Deferred by the owner decision of 2026-12-15:

- **Division of experts into groups** — medicine and education, marketing, societies and clinics (REQ-73).
- **«Сколько намайнил»**, turnover and other earnings figures (REQ-127, the figures of REQ-77).
- **The citation index** (REQ-132) and **the growth path** (REQ-131).
- **«Это я»** — connecting an account with an expert card (REQ-98, 106): [#1828](https://github.com/doctor-school/ds-platform/issues/1828).
- **doctor.school** — where the expert card appears there, and the place of «Это я» under ADR-0016 §4: [#3614](https://github.com/doctor-school/ds-platform/issues/3614). **[Amended 2026-12-24 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)) — The expert page is on doctor.school now. Still deferred there: an experts catalog, which is not decided, and «Это я» ([#1828](https://github.com/doctor-school/ds-platform/issues/1828)). See [«Amendment — 2026-12-24»](./031-requirements-en.md).]**

Not part of this version either:

- **New roles in a project** — speaker, lesson author, scientific consultant (REQ-128). The page shows the two roles the platform records today, curator and member. The wider list follows with the project team. _(lead decision)_
- **The project team and the link from a project's curator to their page** — the later slice of [030](../030-projects-catalog-and-page/030-product.md), which waits for these pages.
- **The link from a column's author to their page** — a later step of the materials feed 048, which waits for these pages.
- **The links to experts on the application page `/apply`** — a later step of 033, which waits for these pages.
- **Lessons, publications and podcasts of an expert** (the rest of REQ-127) — the table the owner approved names broadcasts and projects.
- **The experts leaderboard** (REQ-117) — later, and only with the person's consent.
- **Editing one's own page** — the operator keeps the cards in the admin (012).
- **The application form and what happens to an application** — 033.

## What changes against PRD 016

016 was written for doctors choosing whom to learn from. 031 keeps its idea — people are the way into the Academy — and replaces the rest: the audience is experts and partners; the project filter takes several projects at once and is shown only when there is something to choose; a section with no content is absent instead of showing an empty tab; «Стать экспертом» becomes «Присоединиться» and leads to the application page; the speaker names written as free text that 016 relied on no longer exist on the platform (012).

## Open questions

_None for the owner now._ The scope, the composition and the look of both pages are approved.

## Approved mockup

Stage A approved by the owner on 2026-12-15 in chat, [record](https://github.com/doctor-school/ds-platform/issues/1801#issuecomment-7735916538), version `1797339560-ff83` of the Design board «Doctor.School макеты»:

- **the catalog** — `design-source/academy-experts.dc.html`, with the filter bar: «Вот теперь Го». The owner approved the same bar as the pattern for the other lists of the sites;
- **the expert page** — `design-source/academy-expert.dc.html`, with the person in the page header: «На странице эксперта Шапка лучше.»

Both are drawn from the shared cards `design-source/unit-expert-card.dc.html` and `design-source/unit-event-card.dc.html`. The people, broadcasts and projects on them are invented. The blocks under the switches «Отложено» on the expert page (earnings and the citation index, lessons and publications, the growth path, «Это я») are hidden and are not part of this version.
