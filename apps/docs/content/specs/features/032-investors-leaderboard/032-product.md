---
title: "Feature 032 — Organization registry, partners catalog and partner page (PRD, slices 1 and 2)"
description: "Product requirements for slices 1 and 2 of feature 032. Slice 1: one admin-managed registry of the organizations Doctor.School works with — investors, clinical bases, educational licensees — where one organization carries a flexible set of roles. The registry is the single source every later surface reads (project partner attribution, the Academy home partner count, and later the investor leaderboard, the marketplace and the investor cabinet). Slice 2: the public «Партнёры» catalog on academy.doctor.school with search by organization name and a role filter, and a page for every partner with its projects, its events and their experts, without ranking, attention share or money. Feature 032 of the two-site IA epic; source of the 032 EARS triplet (ADR-0014)."
slug: two-site-ia-032-organization-registry-product
epic: ../../product/two-site-ia/brief.md
status: Draft
surface: user-facing
storefronts: academy-only
storefronts_reason: "The PRD specifies the admin of the one organisation registry and its Academy surfaces, the partners catalogue and the partner page among them; the doctor storefront reads the same registry for the doctor-registration partner attribution (021 EARS-8, tracked by the open #1544) and has no partners catalogue, partner page, leaderboard or organisation cabinet (REQ-51; owner decision 2026-12-23, #1823)."
lang: en
---

> **EN (this)** · **RU:** [`032-product-ru.md`](./032-product-ru.md)

> Epic: [Doctor.School relaunch — two-site IA — product brief](../../product/two-site-ia/brief.md) · Scope of record: [functional map](../../product/two-site-ia/functional-map-ru.md) §B row 032 · Domain decision: ADR-0016 §2 · Tracker: [#1799](https://github.com/doctor-school/ds-platform/issues/1799) «Discovery decisions» (cascade item 1, owner-approved 2026-10-28) for slice 1; the [owner decision of 2026-12-23](https://github.com/doctor-school/ds-platform/issues/1823#issuecomment-7979390278) and the [second one of the same day](https://github.com/doctor-school/ds-platform/issues/1823#issuecomment-7982906909) in [#1823](https://github.com/doctor-school/ds-platform/issues/1823) for slice 2.
>
> Marks in slice 2: _(lead decision)_ is a decision of the technical lead, 2026-12-23; _(agent-proposed)_ is a proposal the lead has not confirmed yet. Everything else follows the owner decisions of 2026-12-23 or a rule that already works on the platform.
>
> In slice 2 a **guest** is a visitor who has not signed in.

## Feature summary

Doctor.School works with organizations, not just people: pharma companies and medical-equipment manufacturers that invest in doctors' attention, clinics and the institutes on their base that host practical training, and educational organizations that may issue certificates under contract. Today the platform knows only a thin "partner" record — a name, a logo and a site attached to projects as a sponsor. Nothing says what an organization _is_ to Doctor.School, one organization cannot be both a clinic and a licensee, and the Academy home has no honest source for the number of partners it states in its first screen.

Feature 032 is delivered in three slices; this PRD covers the first two. **Slice 1**, live in production, builds the **organization registry and its admin**: an operator registers an organization once, gives it one or several **roles** from an open, extensible set (starting with _investor_, _clinical base_, _educational licensee_ — Q-40), records what of it may be shown publicly, and publishes or retires it. The partner records that already exist on the platform become organizations of this registry rather than a second list next to it. Two consumers read the registry in this wave: the **project admin and project cards** of feature 030 slice 1 (which organization stands behind a project) and the **Academy home** of feature 029 (the partner count in the first screen is computed from the registry, never typed in by hand — the owner's no-temporary-crutches principle, #1799).

**Slice 2** opens the registry to visitors. It adds two public places on `academy.doctor.school`:

- **the «Партнёры» catalog** — the organizations that work with Doctor.School, with search by name, a filter by role and the way to become an investor;
- **the partner page** — what the organization is, its projects with their experts and, for a signed-in visitor, its events with theirs.

The partner's name on Academy project cards and event pages starts leading to its page. There is no ranking here, no attention share and no money. An expert or a representative of another company sees who already works with the Academy and on what.

**What there is to show.** Many organizations were entered with a name only and have neither a logo nor a description, so a page that holds a name and a role is an ordinary one. The feature must look finished on exactly this data, and keep working when there are a few hundred organizations.

The **investor leaderboard** is the late slice: it ranks by attention share and investment volume, which only the accruals ledger (036) can supply. The folder slug `032-investors-leaderboard` predates this slicing.

## User stories

**Slice 1 — the registry**

- **US-1** — As an **operator**, I register an organization once — its name, logo, website and a short description — and every surface of the platform that names it uses that one record.
- **US-2** — As an **operator**, I give one organization **several roles at once** (for example a clinic that is both a clinical base and an educational licensee), so the registry describes how we actually work with it instead of forcing a single label.
- **US-3** — As an **operator**, I maintain the **list of organization roles** myself — add a new role when a new kind of cooperation appears, retire one nobody uses — without waiting for a development cycle. Q-40 fixes that the role set is open and extensible; platform administrators edit it from the admin, per the owner's «админку для ведения справочников» principle. _(lead decision 2026-10-28; owner sees it at Stage A)_
- **US-4** — As an **operator**, I record per organization **what may be shown publicly** — its name, its logo — because each partner's compliance rules differ (REQ-70), and the site must follow them without anyone re-checking every page.
- **US-5** — As an **operator**, I keep an organization in **draft** until its record is complete, **publish** it, and **retire** it when cooperation ends; a retired organization disappears from everything public and from every count, and I can restore it later without re-entering it.
- **US-6** — As an **operator**, I find an organization in the registry by name and narrow the list by role, so a growing registry stays manageable.
- **US-7** — As an **operator**, the sponsor partners already entered on the platform appear in the registry as organizations with the _investor_ role, with their projects still attached — nothing is re-typed and no project loses its partner. Q-40 reduces «partner» as the holder of money to «investor», so every existing record moves with that role; where one is in fact a clinic or an institute, I correct its roles after the move. _(lead decision 2026-10-28; owner sees it at Stage A)_
- **US-8** — As an **operator**, I am warned when I start registering an organization that looks like one already in the registry (same name or same website), so the registry does not split one company into two. _(agent-proposed — UNCONFIRMED.)_
- **US-9** — As a **visitor of the Academy home**, the number of partners I see in the first screen is the real number of organizations Doctor.School works with today, so the first claim the Academy makes about itself is true.
- **US-10** — As the **product owner**, I know that only platform administrators, signed in to the admin with their second factor, can create or change organizations, and that every change is kept in the edit history, so the registry that feeds public numbers and, later, money reports is trustworthy.
- **US-11** — As an **operator on a phone or a narrow screen**, the registry list and the organization form remain usable.

**Slice 2 — the partners catalog**

- **US-12** — As an **expert or a representative of an organization visiting the Academy**, I open «Партнёры» and see the organizations that work with Doctor.School, so I can judge the company I would be in.
- **US-13** — As a **visitor**, each card tells me what the organization is — its name with its logo, its roles, how many projects it has and, once I am signed in, how many events — and opens its page.
- **US-14** — As a **visitor**, I can reach every partner even when there are hundreds of them, and I always understand whether I am looking at all of them or at a part.
- **US-15** — As a **visitor looking for a particular organization**, I type any part of its name and find it.
- **US-16** — As a **visitor interested in one kind of partner**, for example clinical bases, I pick a role and see the organizations that have it.
- **US-17** — As a **visitor whose search or filter found nothing**, I am told so plainly and return to the full catalog in one action.
- **US-18** — As a **representative of an organization that is not with the Academy yet**, I see «Стать инвестором» at the end of the catalog and of a partner's page, and it takes me to the page that explains how participation works.

**Slice 2 — the partner page**

- **US-19** — As a **visitor**, I open a partner's page and understand what this organization is: name and logo, roles, description.
- **US-20** — As a **visitor**, I see the projects the partner takes part in and go to any of them.
- **US-21** — As a **signed-in visitor**, I see the partner's events and go to any of them: to register for an upcoming one, to watch the recording of a past one.
- **US-22** — As a **visitor**, I see the experts who take part in the partner's projects and, once I am signed in, in its events too, and open the page of any of them.
- **US-23** — As a **visitor**, I never meet an empty heading, a dash or a «скоро» promise: what is unknown or absent is simply not there, and the page still looks complete.

**Slice 2 — ways in, the operator and access**

- **US-24** — As a **visitor of the Academy who meets a partner's name on a project card**, I open the partner's page from the name.
- **US-25** — As a **signed-in visitor of an event page on the Academy**, I open the page of the event's partner from its name.
- **US-26** — As an **operator**, I keep one record of an organization, and the catalog, its page and the links to it follow: publishing opens them, retiring or forbidding the name closes them. I do not assemble pages by hand.
- **US-27** — As a **visitor on a phone, or one who uses a keyboard or a screen reader**, I can do all of the above just as well.
- **US-28** — As an **operator**, I can hide an organization from the partners catalog without forbidding its name: it leaves the catalog and has no page, while projects and events go on naming it, and I can bring it back at the same address.

## Flows

### Slice 1

**Register an organization (US-1, US-2, US-4, US-8):**

1. A platform administrator opens the organization registry in the admin and starts a new organization.
2. They enter the name, an optional logo, an optional website and a short description, and tick one or several roles.
3. If the name or the website matches an organization already in the registry, the admin says so and offers to open the existing one; the operator may still continue. _(agent-proposed — UNCONFIRMED.)_
4. They set what may be shown publicly — the name, the logo.
5. They save: the organization exists as a draft — not visible anywhere public and not counted.
6. They publish: the organization is now counted and can be attached to projects.

**Maintain roles (US-3):**

1. The administrator opens the list of organization roles, sees the starting three (investor, clinical base, educational licensee).
2. They add a role with its name; it becomes available on every organization form at once.
3. A role still held by any organization cannot be removed until it is taken off them; a retired role disappears from the forms but keeps its history. _(agent-proposed — UNCONFIRMED.)_

**Retire and restore (US-5):**

1. The administrator retires an organization → it leaves every public surface and every count at once; projects keep the history of the link but no longer show the organization.
2. Restoring it returns it to draft; it reappears only after a deliberate publish. _(agent-proposed — UNCONFIRMED: mirrors the restore-to-draft behavior the platform already uses for projects and partners.)_

**Partner count on the Academy home (US-9):**

1. A visitor opens `academy.doctor.school`.
2. The first-screen line «N партнёров» shows the count the registry gives at that moment — all published organizations, whatever their roles, including those whose compliance forbids public display (the number identifies no one). _(lead decision 2026-10-28; owner sees it at Stage A)_
3. When an operator publishes or retires an organization, the number on the home follows without anyone editing the home.

**Branches:**

- **An organization without a logo** → it is still a complete record; surfaces that show it fall back to its name.
- **An organization whose compliance forbids showing its name or logo** → it is still in the registry and can be attached to projects; it is counted in the home partner figure, while public surfaces do not display its name or logo. _(lead decision 2026-10-28; owner sees it at Stage A)_
- **An organization with no role ticked** → cannot be published: an organization Doctor.School works with always works with it in some capacity. _(agent-proposed — UNCONFIRMED.)_

### Slice 2

**Look through the catalog (US-12, US-13, US-14)**

1. Any visitor, signed in or not, opens «Партнёры» from the Academy navigation or footer, or from a partner page. _(entry in the navigation and footer: agent-proposed, as for experts)_
2. They see the cards of the published organizations that allow their name to be shown and are not hidden from the catalog. A card always shows the name; next to it stands the logo, or the two-letter mark of the name when there is no logo to show; then all the roles of the organization, its description when there is one, how many projects it has and, for a signed-in visitor, how many events. The whole card opens the partner's page. The line under the page's heading is the same for everyone: «Компании, клиники и образовательные организации, с которыми работает Doctor.School.» _(lead decision)_
3. The numbers on the card are those the partner's page shows, counted when the catalog is viewed. A number that would be zero is not written. A guest's card has no event number and does not say so.
4. Clinical bases, licensees and investors stand in one list. There are no separate sections, places or ranking. The line above the cards counts what the catalog lists, «Всего: 62 партнёра»; the page header carries no number. The Academy home keeps its own rule (US-9), so while an organization forbids its name or is hidden from the catalog, the home's number is larger than the catalog's. _(lead decision)_
5. The search, the count, «Показать ещё» and the states of the list work as in the catalog of experts ([031](../031-experts-catalog-and-page/031-product.md), «Look through the catalog» and «Find a person») and come from the same shared list module (feature [050](../050-list-module/050-requirements-en.md)): 24 cards first, 24 more at a time. The order is the same too: those published earliest come first. _(lead decision)_ Organizations published at the same moment stand by name. _(agent-proposed)_

**Find a partner (US-15, US-16, US-17)**

1. **The searched field is the organization's name.** The rules of matching are those of the list module (050 EARS-5). The description is not searched. _(agent-proposed)_
2. **The filter is «Роль».** The visitor can pick several roles and sees the organizations that have at least one of them; with a name typed as well, an organization has to match both. Clinical bases are found this way.
3. Only roles held by at least one organization of the catalog are offered. A role the operator adds to the registry appears in the filter by itself, with its first such organization (050 EARS-4).
4. The typed name and the picked roles are visible, are removed one by one or all at once with «Сбросить всё», survive opening a partner and going back, and are part of a link sent to someone (050 EARS-3, EARS-8).
5. If nothing matches, the page names what was searched for, says that no such partner was found and offers «Сбросить всё» (050 EARS-14).

**Become an investor (US-18)**

1. «Стать инвестором» stands at the end of the catalog and at the end of every partner's page and leads to `/investors` (034). _(lead decision)_
2. In the catalog it stays when a search finds nothing and when the list did not load. _(agent-proposed, as «Присоединиться» in the catalog of experts)_

**Read a partner's page (US-19…US-23)**

The page goes in this order: the organization in the page header, the projects, the events, the experts, and the closing block with «Все партнёры» and «Стать инвестором».

1. The visitor opens the page from a card, from the partner's name or by a direct link. From the page they can go to the whole catalog: by the link above the header and by «Все партнёры» at the end. _(agent-proposed, as on the expert page)_
2. First comes the organization: the name, with the logo or, when there is none to show, the two-letter mark next to it, all its roles, and the description when there is one. There is no link to the organization's own site. _(lead decision)_
3. Then come its **projects**: every public project the organization is linked to, as investor or in another role, on the same card as in «Все проекты» (030), but without the partner line. Each leads to the project page. The first 6 are shown, then 12 more at a time.
4. Then come its **events**. Only a signed-in visitor sees this block. They are shown the way the expert page shows broadcasts ([031](../031-experts-catalog-and-page/031-product.md), «Read an expert's page»): one on air now, then the upcoming ones, then the past ones, the 5 most recent first and 10 more at a time. Each leads to its event page: registration for an upcoming one, the recording for a past one.
5. **Which events.** Events of both audiences, those for the Academy's audience and those for doctors; one for doctors is marked «Для врачей» and opens on doctor.school. _(lead decision)_
6. Then come the **experts**. Everyone sees the experts of the partner's projects, because projects and the people in them are public; the heading is «Эксперты проектов». A signed-in visitor sees the experts of its events in the same block, and the heading is «Эксперты проектов и мероприятий». Each person appears once, on the shared card of the catalog of experts and in its order, and leads to their page. The first 8 are shown, then 12 more at a time. No text says that they work for the partner or represent it. _(lead decision)_

**Come from other pages (US-24, US-25)**

1. On an Academy project card, wherever the shared card is drawn, the partner's name opens the partner's page; the rest of the card opens the project, as now.
2. On the project page, the names of the project's organizations lead to their pages too. _(lead decision)_
3. On an Academy event page, where only a signed-in visitor sees the partners of the event ([#4985](https://github.com/doctor-school/ds-platform/issues/4985)), the name of each opens its page.
4. The same event page on doctor.school keeps the partner's name as plain text: that storefront has no partner pages.
5. On a partner's own page the project cards carry no partner line, so nothing leads to the page the visitor is already on.
6. The name of an organization hidden from the catalog is plain text in all these places.

**Publish, hide and retire (US-26, US-28)**

1. The operator publishes an organization that allows its name to be shown: it appears in the catalog, its page opens, and its name on projects and events starts leading there. A logo and a description are not required, so an organization known only by name and role is an ordinary case.
2. The operator forbids the name: the organization leaves the catalog, the search and the filter, and its page answers as any page that does not exist. Projects and events already do not name it (032 EARS-5, 020 EARS-17). It is still counted in the partner total of the Academy home (US-9). When the name is allowed again, the page opens at the same address.
3. The operator forbids only the logo: it is shown nowhere, and the name stays.
4. The operator switches on «Скрыть из каталога партнёров» on the organization's form. It is off by default and is a setting of its own, apart from the two that allow the name and the logo. The organization leaves the catalog, its search, filter and count, and its page answers as one that does not exist, for a signed-in visitor too. Projects, and events for a signed-in visitor, still name it, without a link. It is still counted in the partner total of the Academy home. When the setting is switched off, the page opens at the same address.
5. The operator retires the organization: it leaves the catalog, the partner total and every project and event, and its page answers as one that does not exist. A restored organization returns as a draft (US-5).
6. The name starts leading to partner pages on the day the pages open, not earlier. _(agent-proposed)_

**What signing in adds (US-13, US-21, US-22, US-25)**

A guest never sees which partner stands behind an event ([#4985](https://github.com/doctor-school/ds-platform/issues/4985), owner decision of 2026-12-22). A partner page that anyone can open must not say it either, so the owner was asked whether the catalog and the page stay open to a guest while the partner's events, their experts and the event number on the card are for signed-in visitors only. The answer, [2026-12-23](https://github.com/doctor-school/ds-platform/issues/1823#issuecomment-7982906909): «Да, пока так оставляем. Но я предлагаю сразу реализовать опцию скрытия партнёра из каталога».

|                                                  | Guest | Signed-in visitor      |
| ------------------------------------------------ | ----- | ---------------------- |
| Catalog and page: name, logo, roles, description | yes   | yes                    |
| Projects and their number on the card            | yes   | yes                    |
| Experts of the projects                          | yes   | yes                    |
| Events and their number on the card              | no    | yes                    |
| Experts of the events                            | no    | yes, in the same block |

What a guest does not see is not sent to them at all, and the page does not mention it: no empty heading and no «войдите, чтобы увидеть». The event page treats a guest in the same way.

**Before launch (editors)**

Editors add logos and descriptions for the organizations that were entered with a name only, and link organizations to projects. This does not hold development, and the pages must look finished without it. Descriptions entered in slice 1 were not read by visitors; editors re-read them before they become public. They also check that no description names an event the organization is a partner of: a description is shown to a guest and goes into the page's metadata. _(lead decision)_

**What the visitor sees in special situations**

| Situation                                                                               | What the visitor sees                                                                                                                                          |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No logo                                                                                 | The name, with its two-letter mark in the place of the logo, on the card and on the page                                                                       |
| The logo may not be shown                                                               | The same as with no logo; catalog and partner page do not explain why _(agent-proposed)_                                                                       |
| The name may not be shown                                                               | No card and no page: a direct link answers as a page that does not exist. Projects and events do not name the organization, whether or not its logo is allowed |
| Hidden from the catalog                                                                 | No card and no page, for a signed-in visitor too. Projects, and events for a signed-in visitor, name the organization in plain text                            |
| The visitor has not signed in                                                           | No events block, no event number on the card, no experts known only from events; not a word about it                                                           |
| No description                                                                          | The header without it, no empty line                                                                                                                           |
| Several roles                                                                           | All of them, on the card and on the page; the organization is found by each one and stands in the list once                                                    |
| A role has been retired in the registry                                                 | It is neither shown on the organization nor offered in the filter _(agent-proposed)_                                                                           |
| No projects                                                                             | No projects block, no project number on the card                                                                                                               |
| No events                                                                               | No events block, no event number on the card                                                                                                                   |
| No experts in what the visitor sees of it                                               | No experts block                                                                                                                                               |
| No projects, events or experts                                                          | The header and the closing block; no message about what is missing. On the card, the name and the roles                                                        |
| A project is retired or not public yet                                                  | It is not on the page and not in the number; its experts stay only if another project or event on the page has them                                            |
| An event is retired, hidden or still a draft, or the partner is taken off it            | The same as for a project                                                                                                                                      |
| An upcoming event is cancelled                                                          | As on the expert page: it keeps its place until its start time, marked «Отменено», and is never among the past ones _(agent-proposed)_                         |
| An expert is retired                                                                    | They leave the experts block; the event or project stays                                                                                                       |
| A long name (up to 160 characters)                                                      | It wraps and can be read in full, on a phone too; it is never cut and does not break the page _(agent-proposed)_                                               |
| Two organizations with the same name                                                    | Two cards, each with its own page; roles and numbers help tell them apart. The operator is warned about a repeat when entering it (US-8)                       |
| A partner's name is shown, but there is no page to open (it is hidden from the catalog) | Plain text, never a link that leads nowhere                                                                                                                    |
| No organization to show at all                                                          | The catalog says that there are no partner pages yet and offers «Стать инвестором»; there is no search over an empty list _(agent-proposed)_                   |
| The catalog did not load                                                                | A plain message that it failed and a way to try again; never «партнёров нет» _(lead decision, as in 031)_                                                      |
| A part of the partner page did not load                                                 | The rest works, and the failed part says so and can be retried; a failure never looks like an absent block _(lead decision, as in 031)_                        |

## Product acceptance criteria

### Slice 1

- There is **one organization registry** on the platform; the existing partner records are part of it, not a parallel list, and every project that had a partner still has that organization attached (ADR-0016 §9 «absorb, never rewrite»).
- An organization carries a **set of roles**, not one type: one organization may hold any combination of the roles in the list, and the list of roles is **open** — adding or retiring a role changes no page and no other organization. The starting roles are exactly _investor_, _clinical base_, _educational licensee_; «employer» is not a role (Q-38), and the words «спонсор» / «рекламодатель» are never used for the investor role (Q-40).
- An organization has a **draft → published → retired** life, with restore back to draft. Only published organizations appear on any public surface or in any public count.
- **What may be shown publicly** is recorded per organization and is respected by every public surface that shows organizations, starting with project cards (030).
- The **Academy home partner count is computed from the registry** at request time as the number of all published organizations of any role, including those whose public display is forbidden; no one types or edits that number, and publishing or retiring an organization changes it.
- Only **platform administrators** in an admin session with the second factor (existing staff access 047, admin 2FA 011) can create, edit, publish, retire or restore organizations and roles; every such change is recorded in the platform's edit history (010).
- The organization registry is one platform registry for every storefront (ADR-0016 §8): the leaderboard and the organization cabinets are on the **Academy** and in the admin, and the doctor storefront reads the same registry wherever it shows an organization — the partner attribution at doctor registration — never a copy of its own; the doctor sees no leaderboard and no backstage (REQ-51).
- The registry list and the form work on a narrow screen and pass the platform's accessibility gate.

### Slice 2

- The catalog and the partner pages are on the Academy, open to everyone without an account; doctor.school has neither, and no partner's name there is a link.
- The catalog contains exactly the published organizations that allow their name to be shown and are not hidden from the catalog. One without a logo, a description, projects or events is not left out.
- An organization that forbids its name has no card and no page and is not in the search or the filter; its address does not reveal that it exists. It is still counted in the partner total of the Academy home.
- The admin has the setting «Скрыть из каталога партнёров», off by default. While it is on, the organization has no card and no page for anyone and is not in the search, the filter or the count; its name on projects and events stays, without a link; it is counted in the partner total of the Academy home. Switched off, it brings the page back at the same address. Every change of it is in the edit history.
- A guest gets no event of a partner, no expert known only from its events and no number of its events: not on the page, not in its code, not in a public answer of the platform and not in a stored copy of the page. Nothing on the page mentions them.
- A forbidden logo is not shown anywhere. The name is always written, next to a logo too.
- The catalog is searched by the organization's name and narrowed by role, several roles at once; organizations of every role stand in one list and each stands there once.
- A search or a filter with no result explains itself and is cleared in one action; the state of the list survives going back and a link sent to someone.
- Neither the catalog nor the page shows a rank, a percent, an attention share, a sum of money, a «Продукция» section or an exclusivity mark.
- The partner page shows the name with the logo, the roles and the description, then its public projects, for a signed-in visitor its public events, and the published experts of what the visitor sees. A block with no content is absent, together with its heading.
- The numbers on a card are the numbers on the partner's page; every number is counted from the platform's data when the page is viewed. The catalog's own number is the number of organizations it lists.
- The events of both audiences are listed; each one for doctors is marked «Для врачей» and opens on doctor.school, each of the others opens on the Academy. The lists, counts and calendars of both sites stay as they are.
- The partner's name on Academy project cards, project pages and event pages leads to its page; no link leads to a page that is not there.
- «Стать инвестором» at the end of the catalog and of every partner's page leads to `/investors`. No page links to a partner's own site.
- Publishing, retiring, or changing what may be shown publicly changes the catalog, the page and the links together, with no page editing.
- Texts address the reader as «вы»; the investor role is never called «спонсор» or «рекламодатель»; no text says that a partner paid for an event or that an expert represents a partner.
- Both pages work on a phone and from the keyboard and pass the platform's accessibility check; a screen reader hears the organization's name once, not a second time from its logo.
- Projects, events and experts are shown by the shared cards of the platform, and the catalog's search, filter and paging are those of the list module (050). 032 makes no second copy of any of them.

## Out of scope

- **The investor leaderboard** (REQ-129, REQ-63) — places, attention share and investment volume, in the catalog and on the partner page alike — late slice of 032, `blocked_by` **036** (ranking needs the accruals ledger). The catalog and the partner page without them are slice 2.
- **The organization's website on its page** — the registry keeps it (US-1), the partner page does not link to it _(lead decision)_.
- **Partner pages on doctor.school** — the owner decision of 2026-12-23 leaves them on the Academy only.
- **«Кто уже инвестирует»** on the page for investors — a later step of 034, which waits for this catalog.
- **People inside organizations** — membership as a revocable link, an organization's own admin, medical representatives with personal attribution (OWD-8, REQ-88, REQ-114) — delivered with the investor cabinet **035** (`blocked_by` **036**, **037**) and the role model **039**; slices 1 and 2 cover organizations only.
- **The annual exclusive contract as a public fact** (REQ-90), the exclusivity mark on the partner page included — late slice of 032 with the marketplace 034.
- **The «Продукция» section of a partner page** (REQ-130) — deferred by the map; nothing of it in slices 1 and 2.
- **The clinic network as a public map or a section of its own** (REQ-19) — a clinical base is an ordinary organization of the «Партнёры» catalog, found by the role filter; anything beyond that is a later surface.
- **Event-level partners and sponsorship levels** (REQ-140) — a relation of an event to an organization, owned by the event features (020 EARS-17), not by the registry. Slice 2 reads the link and does not show the level.
- **The project ↔ organization link itself** — managed in the project admin of 030 slice 1; 032 supplies the organizations it picks from.
- **A clinic or partner cabinet** — NG-6.
- **Removing the 045 education-index demo** ([#2367](https://github.com/doctor-school/ds-platform/issues/2367)) — belongs to the late (leaderboard) slice of 032, which replaces it; slices 1 and 2 leave it in place.

## Open questions

**Slice 1** — none. The partner-count rule, counting organizations that forbid public display, who extends the role list and the existing records' role are recorded lead decisions above.

**Slice 2** — none.

## Approved mockup

**Slice 1.** The admin sections have no canvas: on 2026-10-29 the owner chose to compose them from the approved admin ([states](https://github.com/doctor-school/ds-platform/issues/1823#issuecomment-6490331448), [decision](https://github.com/doctor-school/ds-platform/issues/1823#issuecomment-6490439540)). The partner line in the first screen of `design-source/academy-home.dc.html` belongs to feature 029.

**Slice 2.** Stage A approved by the owner on 2026-12-23 ([decision](https://github.com/doctor-school/ds-platform/issues/1823#issuecomment-7981639568)): the catalog as cards, `design-source/academy-partners.dc.html`, and the partner page as drawn, `design-source/academy-partner.dc.html`. The composition was approved the same day ([decision](https://github.com/doctor-school/ds-platform/issues/1823#issuecomment-7979390278)). The canvases draw what a signed-in visitor sees; a guest sees the same page without the parts named in «What signing in adds» ([decision](https://github.com/doctor-school/ds-platform/issues/1823#issuecomment-7982906909)). One text differs from the canvas for everyone: the line under the heading of the catalog. The canvas says that the organizations «участвуют в проектах и мероприятиях», which would tell a guest what this decision keeps from them; the page says «Компании, клиники и образовательные организации, с которыми работает Doctor.School.» The setting «Скрыть из каталога партнёров» is one more switch on the organization's form of slice 1 and needs no canvas.
