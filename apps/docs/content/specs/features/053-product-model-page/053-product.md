---
title: "Feature 053 — The 3D model of Doctor.School (PRD)"
description: "Product requirements for the public page academy.doctor.school/model: the finished Doctor.School as one 3D picture that a visitor turns, follows along one case and looks at through six pairs of eyes, with the whole story as text where 3D cannot run."
slug: 053-product-model-page-product
status: Draft
surface: user-facing
storefronts: academy-only
storefronts_reason: "The page explains the whole product to partners, experts and newcomers, who are the Academy's audience (#5072); doctor.school serves doctors and gets no such page."
lang: en
---

> **EN (this)** · **RU:** [`053-product-ru.md`](./053-product-ru.md)
>
> Source: Issue [#5072](https://github.com/doctor-school/ds-platform/issues/5072). Requirements: [`053-requirements-en.md`](./053-requirements-en.md).

# 053 — The 3D model of Doctor.School (PRD)

## Feature summary

Today the finished Doctor.School is explained in separate pieces, and a partner, an expert or a newcomer has to put the whole together alone. The page `academy.doctor.school/model` shows it as one picture: an open book of clinical cases in the centre, the doctors' circle on one side, the partners' circle on the other.

The visitor can look at the whole picture, follow one case around both circles, or see the product through the eyes of six people. The label «Картина готового продукта» says that this is a picture of the finished product, not of today's state.

## User stories

- **US-1** — As a **partner, an expert or a newcomer**, I see the whole product in one picture without signing in, so that I understand how its parts work together.
- **US-2** — As a **visitor**, I follow one case step by step, so that I see how one doctor's experience reaches other doctors and their patients.
- **US-3** — As a **visitor**, I choose who I am and read what this person opens, sees and gets.
- **US-4** — As a **visitor**, I open one place of the picture and read what happens there.
- **US-5** — As an **expert or a partner**, I send a colleague a link that opens the same step, the same person or the same place.
- **US-6** — As a **visitor on a phone, with a keyboard or with a screen reader**, I can do all of this, and the picture never stops me from scrolling the page.
- **US-7** — As a **visitor whose device cannot show 3D**, I get the still picture and the whole story as text.

## Flows

1. **The page (US-1).** The visitor opens `academy.doctor.school/model`, and no sign-in screen appears → a still picture, which gives way to the model when it has loaded.
2. **One case (US-2).** «Один случай» → eleven steps with «Назад» and «Дальше»; the camera goes from place to place → after the last step «Вся картина» returns to the start.
3. **Through someone's eyes (US-3).** «Чьими глазами» → one of six people → four answers; the places that matter to this person stay bright.
4. **One place (US-4).** The visitor presses a place or its name → a card about it → «Вся картина».
5. **A link (US-5).** The address always names the current view, as `/model?view=<name>`; opened by someone else, on a first visit too, it shows the same view.
6. **No 3D (US-7).** The still picture and the text of the story stay on the page. Nothing says that something went wrong.

## Product acceptance criteria

- [ ] A guest opens the page on a phone and on a desktop, in both themes, and sees the model (US-1, US-6).
- [ ] The whole case can be followed from the first step to the last; each of the six people and the nine places opens (US-2, US-3, US-4).
- [ ] A link to a step, a person or a place opens that view, also for a guest who has never been on the site (US-5).
- [ ] The page scrolls with the wheel and with a finger over the model (US-6).
- [ ] Names never overlap or leave the picture at the sizes named in the requirements (US-6).
- [ ] Without 3D the visitor reads the same story (US-7).

## Approved look and wording

The owner approved the look of the model and of the assembled page, and chose the wording about the partner's contribution and practice, on 2026-12-24 ([#5072, comment 8034223969](https://github.com/doctor-school/ds-platform/issues/5072#issuecomment-8034223969)). The text is in [`053-design.md`](./053-design.md) → «Text of the page», which also names three lines that apply this choice in the lead's wording. The owner approved these lines, the text version, and the cards, the buttons and the switch in both themes on 2026-12-25 ([comment 8059765809](https://github.com/doctor-school/ds-platform/issues/5072#issuecomment-8059765809)). The page adds no other text, icon or way to look.

## Out of scope

A staff version; any statement about what is ready; a page on doctor.school; an item in the header navigation; a link from the Academy home, which awaits the owner's decision on [#5072](https://github.com/doctor-school/ds-platform/issues/5072); editing the model or its text in the admin; an English version.
