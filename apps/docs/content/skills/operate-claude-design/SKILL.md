---
title: "operate-claude-design"
description: "Procedural skill (inline): the single home of the Design-board rules — the one board and its pages, the canon rules for canvases, the reuse-unit registry, copy rules, the English drawing brief, how the lead draws and hands over a canvas, and the after-drawing steps. Read it before drawing or editing any canvas, any canvas review or vendoring."
name: operate-claude-design
mode: inline
---

# operate-claude-design

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** procedural · **Mode:** inline. One Design board holds every canon canvas: «Doctor.School макеты» (<https://claude.ai/artifact/ES95BBrwtBLCDtEZAB3YES>). The lead does all drawing there — text, blocks, new geometry or composition — with the Artifact tool, following the instructions the Design type ships in the artifact; the owner reviews there, and canvases are vendored from there. Every variation is a native `data-props` tweak of the artboard (its Tweaks panel); an open fork is a tweak whose values are the options. The owner does not draw; the owner's Stage-A act is the pick between tweak values plus «вид годится» (**Drawing and hand-over**).

## When to read

Read this skill in full **before** any of: drawing or editing a canvas; asking the owner to pick on a canvas; reviewing a canvas against a spec or the code; vendoring a canvas into `design-source/`. It is the only place these rules live — `design-source/README.md`, [`design-approval.md`](../build-ui-from-design-system/design-approval.md) and [`author-design-mockup`](../author-design-mockup/SKILL.md) point here. Never start from an old brief: none is stored in the repository (see **Provenance**), and copying one inherits its defects.

## Where context lives

Three layers, each carrying only what the layer above does not:

| Layer                                                                                                 | Holds                                                                                                                                                                                                                                            | Maintained by                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Design system** «Doctor.School Design System» (<https://claude.ai/artifact/XN7wqQUcA83AQyyUhqtoFs>) | The components and tokens of `@ds/design-system` — primitives, blocks, fields — as a bundle the lead draws with and checks a drawing against. It is a published copy: the package in the repository stays the single source of truth (ADR-0013). | The lead publishes it from `@ds/design-system` with `pnpm design:artifact` and the Artifact tool; pinned artifact, build sequence and conventions: `.design-sync/` (recipe `.design-sync/NOTES.md`). |
| **Design board** «Doctor.School макеты» (<https://claude.ai/artifact/ES95BBrwtBLCDtEZAB3YES>)         | Every canon canvas at `project/<file>`, on native pages (**Board pages**): `ds-foundation` shows the visual language, the `unit-*` canvases carry the reuse units, and screen canvases `<dc-import>` those units across pages.                   | The lead draws and vendors the canvases into the repository (see **After the drawing**).                                                                                                             |
| **Drawing brief**                                                                                     | Only the delta for this one drawing: goal, audience, which canvas to edit, reuse units with what differs, content, tweaks.                                                                                                                       | The lead, from the template below, before it draws.                                                                                                                                                  |

A brief that restates tokens, component anatomy or constraints the design system and the canvases already carry bloats the drawing context and drifts from the source of truth (owner correction 2026-07-13, #770): components and tokens come from «Doctor.School Design System», reuse units from the `unit-*` canvases. A brief names a design-system component by its export name (`EventSignupCard`, `Button`) instead of describing it, and states goal, layout, content and audience and the components and canvases to reuse.

**Keep the design system current.** A merged change to `packages/design-system` that a canvas would draw (a new or changed component, block, field or token) ⇒ the lead re-syncs the bundle per `.design-sync/NOTES.md` before the next drawing that uses it. A drawing never runs against a bundle older than the component it shows.

### Board pages

The board groups its artboards into native pages, one per product section, at most ~8 artboards each:

| Page id      | Page                                     | Canvases                                                                          |
| ------------ | ---------------------------------------- | --------------------------------------------------------------------------------- |
| `osnova`     | «Основа»                                 | `ds-foundation`, `ds-shell`                                                       |
| `units`      | «Юниты»                                  | every `unit-*`                                                                    |
| `v-learning` | «Витрина · Обучение»                     | `doctor-school`, `doctor-course`, `doctor-lesson`                                 |
| `v-cabinet`  | «Витрина · Главная и кабинет»            | `doctor-home`, `doctor-feed`, `doctor-cabinet`, `doctor-community`, `doctor-docs` |
| `v-congress` | «Витрина · Конгресс»                     | `doctor-congress`, `doctor-lk-congress`                                           |
| `events`     | «Общие · События»                        | `event-page`, `events-feed`, `room`                                               |
| `account`    | «Общие · Аккаунт и документы»            | `account-profile`, `account-my-events`, `document`                                |
| `auth`       | «Вход и ошибки»                          | `auth`, `sign-in-refusal`                                                         |
| `a-main`     | «Академия · Главная и материалы»         | Academy home, materials and documents                                             |
| `a-people`   | «Академия · Эксперты, проекты, партнёры» | Academy experts, projects, partners and investors                                 |
| `letters`    | «Письма»                                 | `email-*`                                                                         |

A new canvas goes onto its section's page; a new page opens when a section passes ~8 artboards or a new section appears. Units stay single-sourced on «Юниты» (`<dc-import>` works across pages). The design system is installed on the board at `project/ds/dsdesignsystem/`; the as-is «DS Platform» seed is stale — never attach it or cite it as canon. The former canvases artifact «Doctor.School» (`LHpSoMqti9kRrhEbR9o2AQ`) and the standalone Claude Design projects (`1366789c-…`, `8cc2f39a-…`) are frozen history, never a live source.

The copy rules below enter the brief only where the drawing touches them — never as a pasted rule block.

## Canvas inventory first

Before claiming that a surface needs a **new** canvas or block, and before any Stage-A question to the owner, inventory what is already drawn: `Artifact list` with `scope: files` on the board **and** `grep -niE "<route>|<tweak name>|<state key>" design-source/*.dc.html` (search by `data-props` tweak names and `isVerify`-style state keys, not only by canvas title). A "new block" claim or a Stage-A ask is licensed only when that inventory comes back empty (#779: the header and the discovery front door were already in the canvas). An affordance absent from every canvas is a question for the owner, not a fact to invent.

## Canon rules

One capability, one canvas — the same rule the code follows (ADR-0013 §A1: a capability both storefronts render lives in one feature package; hosts contribute a route file and a host-config object).

1. **One canvas per capability, host as a prop.** A capability both storefronts render has one `.dc.html`; host differences are `data-props` tweaks, never a second `doctor-*` / `academy-*` file. `event-page.dc.html` (`header` prop), `document.dc.html` (`shell` prop) and `auth.dc.html` (`host` prop) are the model. Host-only screens (`doctor-feed`, `doctor-school`, `academy-invest`, …) keep their host prefix.
2. **Tokens only from the design system.** Colour, type, spacing, radii and shadows come only from «Doctor.School Design System» (published from `@ds/design-system`); `ds-foundation.dc.html` shows the visual language and is not a token source. No canvas defines or redefines a token value; a canvas that does is a vendoring defect, not a design decision.
3. **Superseded and decision canvases move to `design-source/archive/`** in the PR that vendors the successor or records the decision. The `design-source/README.md` «Files» tables list canon only.
4. **Vendoring writes the registry row.** The PR that vendors a canvas names in `apps/docs/content/specs/product/two-site-ia/capability-ownership.md` the **feature package** (not the host) that will build it; the registry row and the canvas tables stay in sync.
5. **Draw once.** When a doctor screen equals an Academy screen, the drawing adds the host prop to `<canon>.dc.html` — never a separate doctor version. The same applies in the other direction: `auth.dc.html` (#2080) received the `host` prop and the doctor-only blocks; the doctor re-cut went to `archive/`.

Canvas naming (board file path = vendored file name, group prefixes `ds-*` / no prefix + `host` / `unit-*` / `doctor-*` / `academy-*` / `archive-*`) and the pending consolidation sets: [`design-source/README.md`](../../../../../design-source/README.md) → «Naming convention», «Pending consolidation».

## Reuse units

Change in one place, apply everywhere. If a drawing shows one of these things, it shows **that** unit from the named canvas, inserted as is. The brief never re-describes its anatomy and the drawing never makes "something similar": the brief names the canvas file and states **only what differs** (facet set, content, state). "Rebuild", "inspired by", "similar to" for an existing unit are banned words. **A canvas never creates a new primitive.** `@ds/design-system` is the source of truth for components: a primitive a screen needs is built in the design system first, as its own task, and only then appears on a canvas (ADR-0013, ADR-0014 §4). Build screens from existing elements; a new value or element is a deliberate exception named in words in the brief and in the hand-over.

| Unit                               | Canvas file                                                                         | How it is used                                                                                                                                       |
| ---------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shell (header, footer, theme)      | `ds-shell.dc.html`                                                                  | As is, prop `host`; the screen wraps its content in it and draws no header/footer of its own.                                                        |
| Visual language                    | `ds-foundation.dc.html`                                                             | Shows colour, type, spacing, radii, shadows and grid as drawn from the design-system tokens; not a token source, no value is invented.               |
| Event card                         | `unit-event-card.dc.html`                                                           | As is, both storefronts; «идёт сейчас / запланировано / вы записаны / прошедшее» are states of the unit, not new cards.                              |
| Events feed by day                 | `events-feed.dc.html`                                                               | As is, prop `host`; the screen sets only content and filters, never the rhythm or geometry of the feed.                                              |
| Month / week calendar              | `events-feed.dc.html` (`view` `месяц`)                                              | The `view` tweak of the one feed page; the compact month in the left column is the same calendar, not a second one.                                  |
| Facet panel                        | `unit-events-filter.dc.html`                                                        | Panel geometry as is; only the **set** of facets differs per host.                                                                                   |
| Event page                         | `event-page.dc.html`                                                                | One for both storefronts, and the past event with its recording; differs by storefront header and by the `format` tweak (online / offline / hybrid). |
| Past event and recording           | `event-page.dc.html` (`phase` «прошло», `recording` tweak)                          | As is: recording, editing states, guest sign-in gate.                                                                                                |
| Live room and chat                 | `unit-room-frame.dc.html` + `unit-chat-column.dc.html` (composed by `room.dc.html`) | One for both storefronts, never redrawn.                                                                                                             |
| Sign-in / registration             | `auth.dc.html`                                                                      | As is, prop `host`; differs only by return point and the content of the split's right half.                                                          |
| Error page (refusal, not found, …) | `sign-in-refusal.dc.html`                                                           | As is, prop `host`; a new error or absence case is a new state with its own copy here, never a new page or canvas (owner 2026-11-05, #2478).         |
| Profile and «Мои события»          | `account-profile.dc.html`, `account-my-events.dc.html`                              | As is; the doctor storefront reuses them as the base of its account.                                                                                 |
| Expert card / project card         | `unit-expert-card.dc.html`, `unit-project-card.dc.html`                             | As is, no edits.                                                                                                                                     |
| Doctor content card                | `unit-content-card.dc.html`                                                         | School, module and collections reuse it; never reinvented.                                                                                           |
| Points badge (Pul · Bre · Con)     | `doctor-lesson.dc.html`                                                             | Three values with a caption and an entry to the accrual history; repeated in the signed-in header and on the module.                                 |
| Offline participant ticket / QR    | `event-page.dc.html`                                                                | The same ticket in «Мои события»; states «действителен / использован / отменён».                                                                     |
| Verification status row            | `doctor-cabinet.dc.html`                                                            | Repeated as a hint wherever verification is required (certificate, НМО).                                                                             |
| Organisation leaderboard row       | `academy-partners.dc.html`                                                          | The partner page and the investor cabinet take it as is; only the row content differs.                                                               |
| Document link row                  | `doctor-docs.dc.html`                                                               | Title, one-line note, revision date, «обновлено» / «готовится» marks; the Academy documents index and the community page take it as is.              |

A new unit has one owner canvas — the one where it is the main subject and its anatomy is complete; any other canvas imports it. Two definitions of one unit cannot exist.

## Copy rules

- **UI strings stay Russian, verbatim.** Every label, heading and placeholder the brief quotes is product text in Russian, in «guillemets», exactly as it should render. Everything else in the brief is English.
- **Brand words:** «Doctor.School» is the platform brand as a whole; «витрина врача» is the site `doctor.school`; «Академия» is the site `academy.doctor.school`. «Doctor.School» alone never means the doctor storefront.
- **The interface makes no statement about money or who pays** (owner 2026-11-10). The model "doctors learn for free because pharma and medical-device companies fund the education" is designer background only. No heading, kicker, placeholder or diagram caption states it in any form, and no copy says «бесплатно» in any form — not even «бесплатно для врача», which reads as if it were paid for everyone else. Partner material carries the legally required mark «Партнёрский материал · Партнёр» (leave room for it in the layout). Where a screen must explain the model, it describes roles and the path (the expert produces, the investor takes part in a project, the doctor learns), never a money flow.
- **Advertising marking.** Partner and educational-advertising material carries a visible mark («Партнёрский материал · Партнёр А», «реклама»). It is a legal requirement, not decoration; every layout that can show such material leaves room for it.
- **Forbidden words:** «спонсор», «рекламодатель», «вкладчик», «создатель», «вложения», and any wording about who pays («оплачивают партнёры», «за счёт партнёров», «платят партнёры», «покупают внимание врачей», «оплачивает проекты», «платят за показы», «спонсируется»). «Верификация» means only confirming a doctor's status by documents; content quality review is «медицинская экспертиза».
- **Role words:** «автор», «соавтор», «инвестор» (the same party is «партнёр» in partnership contexts), «первоинвестор» (a smart-contract role — the party who invested in a specific unit), «участник» (a BBM participant entitled to payouts — a doctor taking courses is a doctor, never «участник»).
- **Pul is not money** (owner 2026-10-01). Never pair Pul with any price wording; write «N Pul» only where the amount is greater than zero — a zero cost shows nothing.
- **Register:** calm, medical-educational, «вы». No exclamation marks, no «успей» / «только сегодня» / «эксклюзив» / «прокачай», no emoji in headings or buttons. Promises are concrete and checkable; numbers are realistic in magnitude.

## Drawing brief

Before drawing, the lead writes its brief in **English**, in exactly these sections and this order. Fill every section; delete nothing. The brief is the lead's own working contract for the drawing; it is never handed to the owner to draw from.

One canvas renders **one page** (owner 2026-10-05, #2562). The page is responsive to the preview width — the desktop layout from 1024 px up, the mobile layout below — and every variation is a `data-props` tweak, never a separate artboard: the canon canvases already work this way (`host`, `dark`, `state`, `signedIn`, `screen` props). Artboard grids and frame matrices (breakpoint × theme × state) are not drawn.

```text
Goal
<Edit | Create> <canon>.dc.html — <one sentence: what the page must add or change>.
One responsive page: desktop layout from 1024 px up, mobile layout below; every variation is a data-props tweak.

Audience
<who uses this screen, in one or two sentences; what they came to do>.

Reuse as-is
- <unit> → <canvas file> → <what differs on this screen, or "nothing">
- …

Content and host differences
<blocks top to bottom with the Russian UI strings quoted verbatim, e.g. heading «Мои заявки на Конгресс»;
then what changes per host value>.

Tweaks
- host: <values, default first, or "single host: <host>">
- signedIn: <guest | signed-in, default first>
- dark: <off | on>
- state: <обычное | загрузка | пусто | ошибка | …>
- <screen-specific tweak, e.g. tense / view / timezone / field state>: <values, default first>
- <open fork, if any>: <option A | option B>

Interactions
<affordances that work on the page itself: sheets, tabs, links between views, hover / focus>.
```

Rules the template encodes:

- **One page, responsive.** The lead builds one page that reflows with the preview width; no fixed 1440 / 390 frames, no side-by-side copies.
- **No designer control in the markup.** A fixed panel, pill strip or host tabs drawn into the mockup, or a choice kept in `localStorage`, is banned — the `canvas-provenance` guard refuses it at vendoring. Product UI a site user clicks (tabs, sheets, a sticky CTA) stays.
- **Every variation is a tweak.** Host, signed-in, theme (`dark`), data `state` and screen-specific variations (tense, view, timezone, form-field state…) are `data-props` tweaks in the artboard's Tweaks panel, default value first. The state checklist lives as tweak values: at least empty, loading, error and guest vs signed-in where the screen has them, and form fields «пусто / заполнено / ошибка / отправлено».
- **Interactions work on the page.** Hover and focus, sheets, tabs and links between views are live on the page, not drawn as frozen copies.
- **Open forks are tweaks.** A fork the owner has not decided is a tweak whose values are the options («option A | B»); a decided fork has no tweak — name the decision and its date. Open questions go into the hand-over, never onto the canvas.

**Do not put into a brief:**

- paste or preamble meta lines («insert after the project preamble», "read the rules above") — there is no preamble;
- tokens, colours, spacing values or component anatomy — they come from «Doctor.School Design System» (tokens, components) and the `unit-*` canvases (reuse units; see «Where context lives»); a brief names a component by its export name and never restates it;
- Russian prose outside quoted UI copy;
- options for a decision the owner has already made — name the decision and its date instead;
- the anatomy of a reuse unit — name its canvas file and the delta;
- breakpoint or theme matrices, artboard naming or frame grids — one responsive page with tweaks replaces them.

## Drawing and hand-over

1. **Draw.** Edit the artboard on its section's page of the board from the brief, keeping every rule above.
2. **Check every tweak value.** Before handing over, run `renderVals` across all tweak values: no render error, every binding resolves, every handler fires; a failing canvas is fixed first.
3. **Hand over.** One comment on the drawing Issue, sent to the owner in chat as well: the link `<board url>#artboard-<file>` (or `#page-<id>` for a whole section) and the version, what was added, the `renderVals` result, the lead's UX-mechanics decisions, and the tweak list — one line per open-fork tweak with its values, then «вид годится». The owner's answer is the Stage-A pick; a change the owner asks for is redrawn by the lead and handed over again. A picked option becomes the tweak default and the fork tweak is removed; then **Vendor** (**After the drawing**).

## Provenance

The brief and the hand-over live on the drawing Issue. Neither is committed as a repository file — the canvas is the artifact; a brief has no consumer after the drawing exists. Specs and READMEs cite the vendored canvas, never a brief.

Owner-facing framing: say who does what («я нарисовал канвас; выберите вариант в панели Tweaks»), never a bare tool verb.

## After the drawing

- **Vendor:** the board is the only vendoring source. Pull the exact bytes with an `Artifact read` of `project/<file>` on the board, then `pnpm design:vendor <saved file> --remote project/<file>` in a design-source-only PR; recipe, drift check and convergence duty: [`design-source/README.md`](../../../../../design-source/README.md) → «Provenance & how to refresh»; canvas-source rules: [`canvas-source.md`](../build-ui-from-design-system/canvas-source.md). Canon rules 3–4 apply in the same PR.
- **Canvas = decision.** The canvas default is the decision; the date of the owner's pick is the approval date. A conflict between canvas and spec is resolved by a redraw and re-vendor, never by code divergence.
- **Parity is driven, not screenshotted:** a real Playwright run drives the UI against the vendored canvas — [`parity-evidence.md`](../build-ui-from-design-system/parity-evidence.md).

## Related skills

- [../build-ui-from-design-system/SKILL.md](../build-ui-from-design-system/SKILL.md) — the delivery-side gate (Stage A/B, canvas source, parity).
- [../author-design-mockup/SKILL.md](../author-design-mockup/SKILL.md) — the discovery-time screen-composition procedure that uses this skill for every board step.
