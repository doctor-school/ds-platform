---
title: "053 — The 3D model of Doctor.School (Requirements)"
description: "Requirements for the public Academy page /model: the finished Doctor.School as a 3D model with three ways to look, a link to every view, a page that always scrolls, a separately cached model file, and the poster with the whole story as server-rendered text where 3D cannot run."
slug: 053-product-model-page
status: In dev
issues: [5072]
surface: user-facing
storefronts: academy-only
storefronts_reason: "The page explains the whole product to partners, experts and newcomers, who are the Academy's audience (#5072); doctor.school serves doctors and gets no such page."
tracker: https://github.com/doctor-school/ds-platform/issues/5072
parent_issue: https://github.com/doctor-school/ds-platform/issues/5072
prior_decisions:
  - "Owner, 2026-12-24 (#5072, comment 8034223969) — the look of the model and of the assembled page; option 1 of the wording about the partner's contribution and practice"
  - "Owner, 2026-12-25 (#5072, comment 8059765809) — the cards, the buttons and the switch in the design-system style in both themes, the text version, the three lines of the lead's wording"
  - "Lead, 2026-12-24 (#5072) — LD-1…LD-8 of this spec"
  - "OWD-5 (`specs/product/two-site-ia/one-way-doors-ru.md`) — the Academy has its own audience: experts and partners"
  - "ADR-0004 — Next.js storefronts; ADR-0013 — controls and tokens from `@ds/design-system`, one owner package per capability; §8 — WEBP for raster images"
  - "ADR-0006 §4 — triplet layout, flat EARS numbering; ADR-0014 §2 — `realizes:` trace to the PRD"
  - "025, Constraints — Pul is never money; no «бесплатно»; points are never «баллы» in the НМО sense"
  - "003 EARS-62, EARS-63; ADR-0015 §4 — the silent check of every storefront page and its callback, which keeps the path and the query of the address and drops the hash"
lang: en
---

> **EN (this)** · **RU:** [`053-requirements-ru.md`](./053-requirements-ru.md)
>
> PRD: [`053-product.md`](./053-product.md) (US-1…US-7) · Design: [`053-design.md`](./053-design.md) · Scenarios: [`053-scenarios.feature`](./053-scenarios.feature) · Source: Issue [#5072](https://github.com/doctor-school/ds-platform/issues/5072).

# 053 — The 3D model of Doctor.School (Requirements)

## Outcomes

- A guest sees on one public page how the finished Doctor.School works as a whole.
- The visitor follows one case, looks through the eyes of six people and opens nine places, and can send a link to any of these views.
- The page stays an ordinary page: it scrolls, it works from a keyboard, and without 3D it is still complete.

## Scope

- The page `/model` of `apps/portal` inside the Academy shell.
- The model with its three ways to look and the cards of its places.
- The poster and the story as text.

**Boundary line.** The header and the footer are a projection of `packages/storefront-shell` (008); host-config diff: none, the header navigation gets no new item.

### Out of scope

- A page on `doctor.school`, a staff version of the page, an English version.
- Any information about what is ready.
- Editing the model or its text in the admin.
- Making or changing the model: its source is the owner-approved model source kept outside this repository; the repository holds the built file.
- A link from the Academy home: it awaits the owner's decision on [#5072](https://github.com/doctor-school/ds-platform/issues/5072) and would come with its own requirement, an amendment of 029 and an approved-source entry.

## Constraints

- **The approved picture does not change, and the text is fixed.** The page has no text, caption, icon or way to look beyond the approved model and the text in [`053-design.md`](./053-design.md) → «Text of the page».
- **Wording.** The page never says «бесплатно» or «инвестор», names no price and no known or fixed share of the partner's contribution, and never says that a partner's contribution or a doctor's points turn into a place in practice. The rules of 025 for texts about points apply. This covers the content of the page; the header and the footer keep their own texts.
- **No readiness data** on the page, in its code or in its files.
- **The model file is large**, about 5.4 MB, so the page must be useful before it arrives.
- **A hash does not survive a guest's first visit.** The silent check of 003 EARS-63 ends in a redirect that drops the hash on purpose (003 EARS-62) and keeps the path and the query, so the address names a view in the query.

## Prior decisions

The decisions of the frontmatter, ADR-0004, ADR-0006, ADR-0013, ADR-0014 and ADR-0015 among them, and the lead's decisions under the owner's word:

- **LD-1 — Academy only, `/model`, public and indexable.**
- **LD-2 — the page lives in the normal Academy shell.** The model's own logo bar is not carried over: the header has the logo. The label «Картина готового продукта» stays.
- **LD-3 — the page never traps scrolling.** This replaces the wheel and touch behaviour of the approved model, which filled a whole window.
- **LD-4 — the model is a separate static file** with a content hash in its name, never part of the HTML or of a script.
- **LD-5 — text first.** The poster and the story are in the HTML, and the model replaces them when it is ready to be shown. There is no error state to design.
- **LD-6 — one new package, `packages/product-model`.** The WebGL library `three` is pinned at 0.160.0, the version the look was approved on, and is loaded on this page only.
- **LD-7 — cards and controls follow the theme; the scene does not.** It keeps its approved blue in both.
- **LD-8 — no item in the header navigation.**

## Event Model

The content of the page has no commands, events, API calls or stored data. The read models are the text in the package and the static model file. The state of the page is its view: whole picture, step, person or place.

## EARS requirements

**The page**

- **EARS-1** _(realizes: US-1)_ — WHEN a visitor, signed in or not, opens `/model` on the Academy, THE SYSTEM SHALL show the page inside the Academy shell, ask for no sign-in and show a guest no sign-in screen; allow search engines to index it, give it its own title and description, fill the first viewport under the header with the stage of the model, and keep the label «Картина готового продукта» visible in every view. The silent check of 003 EARS-63 SHALL apply to `/model` exactly as to every Academy page: a guest's first visit may pass through its redirects and ends on the page, with no form on the way.
- **EARS-2** _(realizes: US-7, US-1)_ — THE SYSTEM SHALL send in the HTML of the page the heading, the lead, the label, the poster and all eleven steps of the story as text, and SHALL replace the poster and the text with the model only when its first frame is ready and no part of the story is in view or holds the focus or the selection; the replacement SHALL NOT move the scroll position. WHEN WebGL or `DecompressionStream` is absent, the model file cannot be loaded or unpacked, the WebGL context is lost, or JavaScript is off, THE SYSTEM SHALL leave or bring back the poster and the text, with no error message and no controls that do nothing.

**Ways to look**

- **EARS-3** _(realizes: US-1)_ — WHILE «Вся картина» is chosen, THE SYSTEM SHALL show the heading, the lead, the whole model, the names of its two circles and the names of its nine places. Where the approved layout has no room for the lead, on a narrow phone and on a low landscape screen, the lead MAY be hidden from view and SHALL stay in the document. In every view THE SYSTEM SHALL offer the switch «Вся картина», «Один случай», «Чьими глазами» with the current choice marked.
- **EARS-4** _(realizes: US-2)_ — WHEN the visitor chooses «Один случай», THE SYSTEM SHALL open step 1 of 11 and show for each step its part of the way, its title and text, the progress, and the place of the step in the model; the last step SHALL show the whole model with the names of the schools. «Назад» SHALL be disabled on step 1, and on step 11 the button «Дальше» SHALL read «Вся картина» and return there.
- **EARS-5** _(realizes: US-3)_ — WHEN the visitor chooses «Чьими глазами», THE SYSTEM SHALL show the six people «Врач», «Эксперт», «Партнёр», «Клиника», «Пациент», «Команда» with «Врач» chosen at first; for the chosen person it SHALL show the four answers and keep that person's places bright and named while the others are dimmed.
- **EARS-6** _(realizes: US-4)_ — WHEN the visitor, outside the case, presses a place in the scene or its name, THE SYSTEM SHALL bring the camera to that place and show its card with «Вся картина», which returns to the whole picture. A press that moved the model SHALL open nothing.
- **EARS-7** _(realizes: US-5)_ — WHEN the view changes, THE SYSTEM SHALL replace the `view` parameter of the address in place, with no navigation, no request to the server and no history entry, and keep every other parameter: `?view=case-1`…`?view=case-11`; `?view=doctor`, `expert`, `partner`, `clinic`, `patient`, `team`; `?view=place-<place>`; no parameter for the whole picture. The view is in the query and not in the hash because the redirect of a guest's first visit drops the hash (003 EARS-62). WHEN the page is opened with such an address, by a guest on a first visit too, THE SYSTEM SHALL show that view at once, without a camera flight; an unknown or a repeated value SHALL show the whole picture. The poster and the story in the HTML SHALL be the same for every value, and `/model` SHALL be the canonical address of every view.

**Control**

- **EARS-8** _(realizes: US-6)_ — THE SYSTEM SHALL let a plain mouse wheel and a vertical one-finger swipe scroll the page, use Ctrl + wheel and a pinch to zoom the model, and use a mouse drag and a horizontal one-finger drag to turn it, wherever on the stage the gesture starts, the names of the places included. An open card SHALL scroll its own text when it is longer than the card and SHALL leave every other gesture on it, and the scrolling past its end, to the page.
- **EARS-9** _(realizes: US-6)_ — WHILE the keyboard focus is inside the stage and the focused control has not used the key itself, THE SYSTEM SHALL step with the left and right arrows and return to the whole picture with Escape. In the case the arrows go through the steps without a wrap: on step 1 the left arrow does nothing, on step 11 the right arrow returns to the whole picture. The people go round: after the last comes the first, before the first the last. From the whole picture the right arrow opens step 1 and the left one does nothing; at an open place both do nothing. THE SYSTEM SHALL leave every other key, and every key outside the stage, to the page. Every view SHALL be reachable by a named button; turning and zooming have no button and SHALL reveal nothing that the views and the cards do not give. A changed card SHALL be announced to a screen reader, and the focus SHALL never be lost when a card opens, changes or closes, or when the text comes back.

**Loading and work**

- **EARS-10** _(realizes: US-1, US-7)_ — THE SYSTEM SHALL request the model as a static file of its own, with a content hash in its name, served with `Cache-Control: public, max-age=31536000, immutable`, and unpack it in the browser; until then the poster SHALL be visible. No other page, the Academy home included, SHALL request the model file or the WebGL library.
- **EARS-11** _(realizes: US-6)_ — WHILE the visitor's system asks for reduced motion, THE SYSTEM SHALL change views without camera flights and show no flowing particles or other motion of its own. WHILE the stage is outside the viewport or the tab is hidden, THE SYSTEM SHALL draw no frames. The scene SHALL never be drawn at more than 2 device pixels per CSS pixel.

**Look**

- **EARS-12** _(realizes: US-6, US-1)_ — THE SYSTEM SHALL keep the visible names in every view, as it opens, clear of one another, of the heading, the lead, the label, the card and the switch, and inside the stage, at 1920×1080, 1440×900, 1280×720, 1024×768, 720×800, 390×760, 360×640 and 844×390. Where there is no room, the names of the circles and of the schools MAY be left out, and the lead MAY be hidden from view (EARS-3), the names of the nine places never. At a width of 320 px the page SHALL have no horizontal scroll.
- **EARS-13** _(realizes: US-1)_ — THE SYSTEM SHALL draw the switch, the cards and the text with the primitives and tokens of `@ds/design-system` in the light and the dark theme, and SHALL keep the approved blue of the scene in both.

## Invariants

- The page is complete without the model: whatever happens to the file or the device, the visitor has the picture and the story (EARS-2).
- Every text on the page comes from one module of the package; the cards of the model and the story as text cannot differ (EARS-2, EARS-4).
- The page's own content makes no API call and stores nothing. The shell and the silent check, which every Academy page has, are outside this statement (EARS-1).
- The stage never prevents the page from scrolling (EARS-8, EARS-9).

## Verification

| #    | Type                       | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V-1  | Vitest — the package       | The state of the page: steps, people, places, Escape; the arrows at both ends of the case and of the people, from the whole picture and at an open place; an arrow that a control has used itself; the address of every view read and written; an unknown and a repeated value; other parameters kept (EARS-4…EARS-7, EARS-9).                                                                                                                                                        |
| V-2  | Vitest — the package       | The server render carries the heading, the lead, the label, the poster and the eleven steps, and no switch (EARS-2).                                                                                                                                                                                                                                                                                                                                                                  |
| V-3  | Vitest — the package       | Unpacking a small sample gives the expected geometry; a damaged one is refused and leads to the text. The names of the published files match the hash of their content (EARS-2, EARS-10).                                                                                                                                                                                                                                                                                             |
| V-4  | Playwright / E2E — Academy | `@journey` A guest opens `/model` with no sign-in screen on the way, walks the case from step 1 to step 11 and returns to the whole picture (EARS-1, EARS-3, EARS-4, EARS-7).                                                                                                                                                                                                                                                                                                         |
| V-5  | Playwright / E2E — Academy | Each of the six people with the four answers; a place opened by its name and by a press in the scene; a link to a step, a person and a place. A guest with no marker cookie opens `/model?view=case-4`, the silent check really runs, never bypassed, and the guest lands on step 4 (EARS-1, EARS-5, EARS-6, EARS-7).                                                                                                                                                                 |
| V-6  | Playwright / E2E — Academy | The poster and the eleven steps are readable, with no error and no switch: with the model file refused, without WebGL, without `DecompressionStream`, with JavaScript off, and after the open model loses its WebGL context (`WEBGL_lose_context`), where the focus from the stage goes to the heading. While a part of the story is in view, or holds the focus or the selection, the model does not replace it; the replacement does not move the scroll position (EARS-2, EARS-9). |
| V-7  | Playwright / E2E — Academy | The wheel and a vertical swipe over the stage scroll the page, also when they start on the name of a place; Ctrl + wheel, a pinch and a drag do not; an open card scrolls its own text and then the page; arrows act only with the focus inside the stage; the focus after opening and closing a place (EARS-8, EARS-9).                                                                                                                                                              |
| V-8  | Playwright / E2E — Academy | At the eight sizes of EARS-12, in the whole picture, for each person, on each of the eleven steps and at each open place, the boxes of the visible names, the heading, the lead, the label, the card and the switch do not intersect and lie inside the stage; at 320 px there is no horizontal scroll (EARS-3, EARS-12).                                                                                                                                                             |
| V-9  | Playwright / E2E — Academy | The cache header of the model file; the home and a catalogue page request neither the file nor the WebGL library; no frames while the stage is out of view; no camera flight with reduced motion (EARS-10, EARS-11).                                                                                                                                                                                                                                                                  |
| V-10 | Playwright + axe — Academy | A clean run in the whole picture, the case, a person, a place and the text version, in both themes (EARS-9, EARS-13).                                                                                                                                                                                                                                                                                                                                                                 |
| V-11 | Review of the pull request | The text of the package equals «Text of the page»; the wording rules hold; the package and the published files hold no readiness data (Constraints).                                                                                                                                                                                                                                                                                                                                  |
| V-12 | Vitest — `apps/portal`     | The page has its own title and description, `/model` as its canonical address with any value of `view`, the same poster and story in the HTML for every value, and nothing that forbids indexing (EARS-1, EARS-7).                                                                                                                                                                                                                                                                    |

## Work-package map

| EARS           | Issue                                                             | Work package                               |
| -------------- | ----------------------------------------------------------------- | ------------------------------------------ |
| EARS-1…EARS-13 | [#5072](https://github.com/doctor-school/ds-platform/issues/5072) | The page, the package and the static files |
