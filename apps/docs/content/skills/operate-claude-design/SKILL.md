---
title: "operate-claude-design"
description: "Procedural skill (inline): the single home of the Design-board rules — the one board and its pages, the canon rules for canvases, the reuse-unit registry, copy rules, the English drawing brief, how the lead draws and hands over a canvas, and the after-drawing steps. Read it before drawing or editing any canvas, any canvas review or vendoring."
name: operate-claude-design
mode: inline
---

# operate-claude-design

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** procedural · **Mode:** inline. One Design board holds every canon canvas: «Doctor.School макеты» (<https://claude.ai/artifact/ES95BBrwtBLCDtEZAB3YES>). The lead does all drawing there — text, blocks, new geometry or composition — with the Artifact tool, following the instructions the Design type ships in the artifact. The owner does not draw: the owner reviews there, and the Stage-A act is the pick between tweak values plus «вид годится».

## When to read

Read this skill in full **before** any of: drawing or editing a canvas; asking the owner to pick on a canvas; reviewing a canvas against a spec or the code; vendoring a canvas into `design-source/`. It is the only place these rules live; other files point here. Never start from an old brief: none is stored in the repository, and a copied one brings its defects along.

## Where context lives

Three layers, each carrying only what the layer above does not:

- **Design system** «Doctor.School Design System» (<https://claude.ai/artifact/XN7wqQUcA83AQyyUhqtoFs>) — the components and tokens the lead draws with and checks a drawing against. It is a published copy: the package in the repository stays the single source of truth (ADR-0013). The lead publishes it from `@ds/design-system` with `pnpm design:artifact` and the Artifact tool; recipe: `.design-sync/NOTES.md`.
- **Design board** — every canon canvas at `project/<file>`: `ds-foundation` shows the visual language, the `unit-*` canvases carry the reuse units, and screen canvases `<dc-import>` those units across pages.
- **Drawing brief** — only the delta for this one drawing: goal, audience, which canvas to edit, layout, reuse units with what differs, content, tweaks. The lead writes it from the template below before it draws. It names a design-system component by its export name (`EventSignupCard`, `Button`) and a reuse unit by its canvas, and never restates tokens, component anatomy or constraints that the design system and the canvases already carry (owner correction 2026-07-13, #770).

**Keep the design system current.** A merged change to `packages/design-system` that a canvas would draw (a new or changed component, block, field or token) ⇒ before the next drawing that uses it the lead re-syncs the published bundle per `.design-sync/NOTES.md` **and** refreshes the board's own installed copy at `project/ds/dsdesignsystem/`, which does not follow that publish (its recipe is still missing: [#3967](https://github.com/doctor-school/ds-platform/issues/3967)). A drawing never runs against a bundle older than the component it shows.

### Board pages

The board groups its artboards into native pages (`#page-<id>`), one per product section, at most ~8 artboards each:

- `osnova` «Основа» — `ds-foundation`, `ds-shell`
- `units` «Юниты» — every `unit-*` except `unit-public-shot`
- `v-learning` «Витрина · Обучение» — `doctor-school`, `-course`, `-lesson`, `-series`
- `v-cabinet` «Витрина · Главная и кабинет» — `doctor-home`, `-feed`, `-cabinet`, `-community`, `-docs`
- `v-congress` «Витрина · Конгресс» — `doctor-congress`, `doctor-lk-congress`
- `events` «Общие · События» — `event-page`, `events-feed`, `room`
- `account` «Общие · Аккаунт и документы» — `account-*`, `document`
- `auth` «Вход и ошибки» — `auth`, `sign-in-refusal`
- `a-main` «Академия · Главная и материалы» — `academy-home`, `-index-demo`, `-material`, `-docs`, `-apply`
- `a-people` «Академия · Эксперты, проекты, партнёры» — `academy-experts`, `-expert`, `-projects`, `-project`, `-partners`, `-partner`, `-invest`, `-investor-cabinet`
- `letters` «Письма» — `email-*`
- `channel` «Канал обновлений» — `public-post`, `unit-public-shot`

A new canvas goes onto its section's page; a new page opens when a section passes ~8 artboards or a new section appears. Units stay on «Юниты», except `unit-public-shot` on «Канал обновлений». The as-is «DS Platform» seed is stale — never attach it or cite it as canon. The deleted canvases artifact and the standalone Claude Design projects (`1366789c-…`, `8cc2f39a-…`) are history, never a live source ([`design-source/README.md`](../../../../../design-source/README.md) → «Provenance & how to refresh»).

## Canvas inventory first

Before claiming that a surface needs a **new** canvas or block, and before any Stage-A question to the owner, inventory what is already drawn: `Artifact list` with `scope: files` on the board **and** `grep -niE "<route>|<tweak name>|<state key>" design-source/*.dc.html` (search by `data-props` tweak names and `isVerify`-style state keys, not only by canvas title). A "new block" claim or a Stage-A ask is licensed only when that inventory comes back empty (#779). An affordance absent from every canvas is a question for the owner, not a fact to invent.

## Canon rules

1. **One canvas per capability, host as a prop** (as in code, ADR-0013 §A1). A capability both storefronts render has one `.dc.html`; host differences are `data-props` tweaks, never a second `doctor-*` / `academy-*` file. Models: `event-page.dc.html` (`header` prop), `document.dc.html` (`shell` prop), `auth.dc.html` (`host` prop). Host-only screens (`doctor-feed`, `doctor-school`, `academy-invest`, …) keep their host prefix.
2. **Draw once.** When a doctor screen equals an Academy screen, or the other way round, the drawing adds the host prop to `<canon>.dc.html` — never a separate version for one host.
3. **Tokens only from the design system.** Colour, type, spacing, radii and shadows come only from «Doctor.School Design System». `ds-foundation.dc.html` shows the visual language and is not a token source. No canvas defines or redefines a token value; a canvas that does is a vendoring defect, not a design decision.
4. **Superseded and decision canvases move to `design-source/archive/`** in the PR that vendors the successor or records the decision. In `design-source/README.md` → «Files» they stand only in the «Archive» table; the other tables list canon only.
5. **Vendoring writes the registry row.** The PR that vendors a canvas names in `apps/docs/content/specs/product/two-site-ia/capability-ownership.md` the **feature package** (not the host) that will build it; the registry row and the canvas tables stay in sync.

Canvas naming and the pending consolidation sets: [`design-source/README.md`](../../../../../design-source/README.md) → «Naming convention», «Pending consolidation».

## Reuse units

Change in one place, apply everywhere. If a drawing shows one of these things, it shows **that** unit from the named canvas, inserted as is; the brief names the canvas file and states **only what differs** (facet set, content, state). "Rebuild", "inspired by", "similar to" for an existing unit are banned words, and so is drawing "something similar".

**A canvas never creates a new primitive.** A primitive a screen needs is built in `@ds/design-system` first, as its own task, and only then appears on a canvas (ADR-0013, ADR-0014 §4). Build screens from existing elements; a new value or element is a deliberate exception named in words in the brief and in the hand-over.

Unit — canvas file — how it is used:

- **Shell** (header, footer, theme) — `ds-shell.dc.html` — as is, prop `host`; the screen wraps its content in it and draws no header/footer of its own.
- **Visual language** — `ds-foundation.dc.html` — shows colour, type, spacing, radii, shadows and grid as drawn from the design-system tokens; no value is invented.
- **Event card** — `unit-event-card.dc.html` — as is, both storefronts; «идёт сейчас / запланировано / вы записаны / прошедшее / отменено» are states of the unit, not new cards.
- **Events feed by day** — `events-feed.dc.html` — as is, prop `host`; the screen sets only content and filters, never the rhythm or geometry of the feed.
- **Month / week calendar** — `events-feed.dc.html` (`view` `месяц`) — the `view` tweak of the one feed page; the compact month in the left column is the same calendar, not a second one.
- **Facet panel** — `unit-events-filter.dc.html` — panel geometry as is; only the **set** of facets differs per host.
- **Event page** — `event-page.dc.html` — both storefronts, past event and recording included; differs by header and the `format` tweak (online / offline / hybrid).
- **Past event and recording** — `event-page.dc.html` (`phase` «прошло», `recording` tweak) — as is: recording, editing states, guest sign-in gate.
- **Live room and chat** — `room.dc.html` (composes its units) — one for both storefronts, never redrawn; units `unit-room-frame` + `unit-chat-column` + `unit-room-poll`.
- **Sign-in / registration** — `auth.dc.html` — as is, prop `host` (it also switches the doctor-only blocks of 021: promo code, declaration, split consents); a screen differs only by return point and the content of the split's right half.
- **Error page** (refusal, not found, …) — `sign-in-refusal.dc.html` — as is, prop `host`; a new error or absence case is a new state with its own copy, never a new canvas (owner 2026-11-05, #2478; failed page #1652).
- **Profile and «Мои события»** — `account-profile.dc.html`, `account-my-events.dc.html` — as is; the doctor storefront reuses them as the base of its account.
- **Expert card / project card** — `unit-expert-card.dc.html`, `unit-project-card.dc.html` — as is, no edits.
- **Doctor content card** — `unit-content-card.dc.html` — feed, school, module and collections reuse it; never reinvented.
- **Materials feed card** (news, blog, video; 048) — `unit-feed-card.dc.html` — as is.
- **Public release shot** — `unit-public-shot.dc.html` — as is; `public-post.dc.html` imports it.
- **Points badge** (Pul · Bre · Con) — `doctor-lesson.dc.html` — three values with a caption and an entry to the accrual history; repeated in the signed-in header and on the module.
- **Offline participant ticket / QR** — `event-page.dc.html` — the same ticket in «Мои события»; states «действителен / использован / отменён».
- **Verification status row** — `doctor-cabinet.dc.html` — repeated as a hint wherever verification is required (certificate, НМО).
- **Organisation card** — `academy-partners.dc.html` — as is wherever organisations stand as cards: logo or initials, name, roles, description, numbers; the whole card leads to the partner page.
- **Organisation leaderboard row** — `archive/archive-academy-partners-v1.dc.html` — for the later leaderboard slice of 032. The investor cabinet shows the organisation's own place from it: place, attention share, investment range.
- **Document link row** — `doctor-docs.dc.html` — title, note, revision date, «обновлено» / «готовится» marks; the Academy documents index and the community page take it as is.

A new unit has one owner canvas — the one where it is the main subject and its anatomy is complete; any other canvas imports it. Two definitions of one unit cannot exist.

## Copy rules

They bind every canvas; a brief states one only where the drawing touches it, never as a pasted rule block.

- **UI strings stay Russian, verbatim.** Every label, heading and placeholder the brief quotes is product text in Russian, in «guillemets», exactly as it should render. Everything else in the brief is English.
- **Brand words:** «Doctor.School» is the platform brand as a whole; «витрина врача» is the site `doctor.school`; «Академия» is the site `academy.doctor.school`. «Doctor.School» alone never means the doctor storefront.
- **The interface makes no statement about money or who pays** (owner 2026-11-10). The model "doctors learn for free because pharma and medical-device companies fund the education" is designer background only: no heading, kicker, placeholder or diagram caption states it in any form, and no copy says «бесплатно» in any form — not even «бесплатно для врача», which reads as if it were paid for everyone else. Where a screen must explain the model, it describes roles and the path (the expert produces, the investor takes part in a project, the doctor learns), never a money flow.
- **Advertising marking.** Partner material always carries the visible mark «Партнёрский материал · Партнёр» (with a name: «Партнёрский материал · Партнёр А»); educational-advertising material carries its visible mark too («реклама»). It is a legal requirement, not decoration; every layout that can show such material leaves room for it.
- **Forbidden words:** «спонсор», «рекламодатель», «вкладчик», «создатель», «вложения», and any wording about who pays («оплачивают партнёры», «за счёт партнёров», «платят партнёры», «покупают внимание врачей», «оплачивает проекты», «платят за показы», «спонсируется»). «Верификация» means only confirming a doctor's status by documents; content quality review is «медицинская экспертиза».
- **Role words:** «автор», «соавтор», «инвестор» (the same party is «партнёр» in partnership contexts), «первоинвестор» (a smart-contract role — the party who invested in a specific unit), «участник» (a BBM participant entitled to payouts — a doctor taking courses is a doctor, never «участник»).
- **Pul is not money** (owner 2026-10-01). Never pair Pul with any price wording; write «N Pul» only where the amount is greater than zero — a zero cost shows nothing.
- **Register:** calm, medical-educational, «вы». No exclamation marks, no «успей» / «только сегодня» / «эксклюзив» / «прокачай», no emoji in headings or buttons. Promises are concrete and checkable; numbers are realistic in magnitude.

## Drawing brief

Before drawing, the lead writes its brief in **English**, in exactly these sections and this order. Fill every section; delete nothing. The brief is the lead's own working contract for the drawing; it is never handed to the owner to draw from.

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

- **One canvas renders one responsive page** (owner 2026-10-05, #2562). It reflows with the preview width — the desktop layout from 1024 px up, the mobile layout below: no fixed 1440 / 390 frames, no side-by-side copies, no artboard grids or frame matrices (breakpoint × theme × state).
- **Every variation is a tweak**, never a separate artboard: host, signed-in, theme (`dark`), data `state` and screen-specific variations are native `data-props` tweaks in the artboard's Tweaks panel, default value first. The state checklist lives as tweak values: at least empty, loading, error and guest vs signed-in where the screen has them, and form fields «пусто / заполнено / ошибка / отправлено».
- **No designer control in the markup.** A fixed panel, pill strip or host tabs drawn into the mockup is banned; product UI a site user clicks (tabs, sheets, a sticky CTA) stays. In a non-archive `.dc.html` the `canvas-provenance` guard refuses an inline `style="…"` with `position:fixed` that neither covers the viewport (`inset:0`) nor spans a full edge, and any `localStorage`; other designer controls are caught in review.
- **Interactions work on the page.** Hover and focus, sheets, tabs and links between views are live, not drawn as frozen copies.
- **Open forks are tweaks.** A fork the owner has not decided is a tweak whose values are the options («option A | B»); a decided fork has no tweak — name the decision and its date. Open questions go into the hand-over, never onto the canvas.

**Do not put into a brief:** paste or preamble meta lines («insert after the project preamble», «read the rules above») — there is no preamble; tokens, colours, spacing values or the anatomy of a component or reuse unit («Where context lives»); Russian prose outside quoted UI copy.

## Drawing and hand-over

1. **Draw.** Edit the artboard on its section's page of the board from the brief, keeping every rule above.
2. **Check every tweak value.** Before handing over, run `renderVals` across all tweak values: no render error, every binding resolves, every handler fires; a failing canvas is fixed first.
3. **Hand over.** One comment on the drawing Issue, sent to the owner in chat as well: the link `<board url>#artboard-<file>` (or `#page-<id>` for a whole section) and the version, what was added, the `renderVals` result, the lead's UX-mechanics decisions, and the tweak list — one line per open-fork tweak with its values, then «вид годится».
4. **The answer.** The owner's answer is the Stage-A pick; a change the owner asks for is redrawn by the lead and handed over again. A picked option becomes the tweak default and the fork tweak is removed; then vendor.

Every text to the owner says who does what («я нарисовал канвас; выберите вариант в панели Tweaks»), never a bare tool verb.

## Provenance

The brief and the hand-over live on the drawing Issue. Neither is committed as a repository file — the canvas is the artifact. Specs and READMEs cite the vendored canvas, never a brief.

## After the drawing

- **Vendor:** the board is the only vendoring source. The lead pulls the exact bytes with an `Artifact read` of `project/<file>` on the board, then runs `pnpm design:vendor <saved file> --remote project/<file>` in a design-source-only PR; recipe, drift check and convergence duty: [`design-source/README.md`](../../../../../design-source/README.md) → «Provenance & how to refresh»; canvas-source rules: [`canvas-source.md`](../build-ui-from-design-system/canvas-source.md). Canon rules 4–5 apply in the same PR.
- **Canvas = decision.** The canvas default is the decision; the date of the owner's pick is the approval date. A conflict between canvas and spec is resolved by a redraw and re-vendor, never by code divergence.
- **Parity is driven, not screenshotted:** a real Playwright run drives the UI against the vendored canvas — [`parity-evidence.md`](../build-ui-from-design-system/parity-evidence.md).

## Related skills

- [../build-ui-from-design-system/SKILL.md](../build-ui-from-design-system/SKILL.md) — the delivery-side gate (Stage A/B, canvas source, parity).
- [../author-design-mockup/SKILL.md](../author-design-mockup/SKILL.md) — the discovery-time screen-composition procedure that uses this skill for every board step.
