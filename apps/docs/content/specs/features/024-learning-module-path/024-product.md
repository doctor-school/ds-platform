---
title: "Feature 024 — The lesson and the learner's path through the course (PRD)"
description: "Product requirements for how a doctor learns on `doctor.school`: a lesson is a set of elements (series episode, microlearning, downloadable material, podcast, test, clinical case…) worth about one academic hour, never a single video; the path is one continuous path through the whole course — modules are its sections, nodes are steps, a lesson is a run of consecutive steps — and the website and the mobile application read the same path data and differ only in presentation; and every rule of completion, unlocking, order, visibility and testing is a setting of a rules constructor with inheritance and named presets, not code. Progress is kept as facts and statuses are computed from the current rules. Also the gating, podcast companion, partner downloads, corrective material, star ratings, feedback and mobile parity of the lesson screen. Wave 2, `blocked_by` 017 and 025; source of the 024 EARS triplet (ADR-0014)."
slug: two-site-ia-024-learning-module-path-product
epic: ../../product/two-site-ia/brief.md
status: Draft
surface: user-facing
storefronts: doctor-only
storefronts_reason: "The lesson and the learner's path through the whole course are doctor-storefront screens (#d-lesson, apps/doctor, functional map §B 024). The Academy serves the expert audience and specifies no lesson or path surface; the learning model it produces (ADR-0016 §4: school, course and module are project results) is shown to doctors only on the doctor storefront."
lang: en
---

> **EN (this)** · **RU:** [`024-product-ru.md`](./024-product-ru.md)

> Epic: [Two-site IA — product brief](../../product/two-site-ia/brief.md) · **Wave 2** (022, 023, 024, 025, 044). 024 is `blocked_by` **017** (the storefront shell and the chosen specialty) and **025** (accrual and spending of attention points is part of a module's behaviour). Feature **023** (school and course) is `blocked_by` 024: the school and course are containers over the modules and lessons defined here. Domain canon: [ADR-0016](../../../adr/0016-core-domain-model-en.md) §4, §6. Discovery record: Issue #1792 (owner decisions P0, D1–D10) and #1793 (owner decisions D11–D15 — the course path, its form on the website, the count in lessons, the path node as a step and video completion) and #4483 (the interactive series as a path element — the owner's completion decision and the lead's mechanics).

**Provenance legend.** **[owner]** — owner-approved: the principle P0 («a constructor, not code»), decisions D1–D15 (D10, 2026-11-04: doctors buy nothing; D11, 2026-11-11: a course is one continuous learner's path, [decision in #1793](https://github.com/doctor-school/ds-platform/issues/1793#issuecomment-6797305382); D12, 2026-11-12: the form of the path on the website is the «snake», as in the application prototype, [decision in #1793](https://github.com/doctor-school/ds-platform/issues/1793#issuecomment-6813121925); D13, 2026-11-12: on doctor screens a course is only the path, counted in lessons, [decision in #1793](https://github.com/doctor-school/ds-platform/issues/1793#issuecomment-6813354018); D14, 2026-11-12: a path node is a step, a lesson is a run of consecutive steps, [decision in #1793](https://github.com/doctor-school/ds-platform/issues/1793#issuecomment-6819762465); D15, 2026-11-12: a video counts as viewed at 100 %, [decision in #1793](https://github.com/doctor-school/ds-platform/issues/1793#issuecomment-6819762465)) , decisions D16–D17 (2026-11-12, [decision in #1793](https://github.com/doctor-school/ds-platform/issues/1793#issuecomment-6823290972): D16 — earned progress on a rule change is kept by default and the author may require it again per change; D17 — test-out is off in «ДПО / аккредитация», on in «Путь (Duolingo)», and a per-course override may switch it on) and the five-point constructor direction the owner confirmed on 2026-11-04 («Да, это уже верное направление»). **[owner, 2026-12-03]** — the completion of the interactive series: the step is done once at least one chosen branch is watched to the end ([decision in #4483](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7366910684)), and the website's series player has no «Пропустить» ([decision in #4483](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7367296310)). **[lead, 2026-12-03]** — the mechanics of the interactive series (its content, flow, kept facts, continuing an unfinished branch, replay, the app-only game layer and the authoring screen), taken from the application prototype and recorded in the [#4483 comments](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7366910684). **[lead, 2026-11-12]** — the lead's technical and admin decisions (AGENTS.md §7) recorded in [#1793 comment 6822255430](https://github.com/doctor-school/ds-platform/issues/1793#issuecomment-6822255430) and [comment 6823290972](https://github.com/doctor-school/ds-platform/issues/1793#issuecomment-6823290972): the condition-type catalog and per-type «viewed» defaults, the preset contents, who may change rules, the authoring screens and the lesson template's share of theory. **[proposed]** — `agent-proposed — UNCONFIRMED`: everything else, including every concrete setting, preset content, default value and interface element below. Where D4, D6 and D9 appear, they are **defaults of settings or presets, never hard rules** [owner, P0].

## Feature summary

A doctor on `doctor.school` learns in **lessons**, and a lesson is **not a video** [owner, D5]: «Урок — это совокупность материалов… на 45 минут или академический час. Одно видео — это не урок.» A lesson is a **set of elements** drawn from an extensible catalog of element types — a series episode, microlearning, a downloadable material, a podcast, a test, a clinical case — composed to about one academic hour (≈ 45 min) [owner, D5, D9]. The methodology research behind the default composition (one series episode, microlearning per decomposition element, a downloadable material, one podcast, mandatory entry and exit tests, a clinical case as the lesson's skeleton) is recorded on Issue #1792; this PRD takes it as the **default lesson template**, not as a fixed shape [proposed].

Lessons always live inside a **module**, and modules inside a **course** [owner, D1, D3; direction]; every course has at least one module [owner, D3; direction]. Module size and the closing club are course-level settings, by default six lessons + a club [owner, D4 as a default] — see «Settings inherit» below. **For the doctor all content is free; nothing is bought** [owner, D10]: no rule of the constructor opens content in exchange for a payment. 024 owns what happens inside that structure: **the learner's path** — one continuous path through the whole course (see «The course path» below) — and **the rules** that decide what is open, what counts as done, in what order and with which tests.

**The course path** [owner, D11, 2026-11-11, [decision in #1793](https://github.com/doctor-school/ds-platform/issues/1793#issuecomment-6797305382)]:

- **One continuous path through the whole course**, not a separate path per module. Modules are sections of the path. Nodes are steps; a lesson is a run of consecutive steps, a segment of the path [owner, D14]. Each module is closed by its club node; the course is closed by its document node.
- **A node is a step** [owner, D14]: one microlearning unit — a video, a test, cards, a clinical case, a downloadable material, a podcast, an interactive element. A lesson made of such steps is a set of elements worth about one academic hour, never a single video [owner, D5]. A step opens as its own screen — one screen per step, as in the application prototype [owner, D14].
- **Node states** belong to the step and are shared by both storefronts [owner, D14]: done · you are here · open · locked with the reason · can be reached by passing a test on what was skipped.
- **One data set, two storefronts.** The platform is the backend for both the website and the mobile application: the path, its nodes and their states are the same data. The website and the application read that data and differ only in presentation: the application shows the path in a game form, the website shows the same path without the game layer.
- **The game layer** (day streaks, hearts, leagues, XP) is the application's layer and is not shown on the website. The shared Pul / Bre / Con points stay on the website.
- **The form of the path on the website is the «snake»**, as in the application prototype [owner, D12].

The central product decision is that **those rules are settings, not code** [owner, P0]. The owner could not — and should not have to — answer in advance whether the next lesson opens after the test, after the video, or immediately: «Это всё должно быть гибко и настраиваемо… за основу мы можем взять Duolingo». So 024 specifies a **rules constructor** [owner, direction]:

1. **Structure is data**: direction → school → course → module → lesson → element; element types come from an extensible catalog [owner, direction].
2. **Rules are data with inheritance** — platform → school → course → module → lesson → element, the nearest override wins — covering completion, unlocking, order, visibility of locked items and test settings [owner, direction; each concrete setting proposed].
3. **Progress is stored as facts** («watched 73 %», «scored 85 % on attempt 2»); statuses such as «done» and «open» are **computed** from the rules in force, so changing a rule recomputes statuses without a release or a data migration; what happens to progress already earned when a rule changes is itself a setting [owner, direction; policy options proposed].
4. **Presets** are named rule sets applied in one action — «Путь (Duolingo)», «Открытый курс», «ДПО / аккредитация» [owner, direction; contents proposed].
5. **What stays code** is only the catalog of condition types, the catalog of element types and the evaluator. A new kind of condition is code; a new combination or a new threshold is a setting [owner, direction].

Around the path, 024 carries the lesson screen's registry scope (functional map §B 024): the teaser-open / content-after-registration gate (REQ-20), the optional podcast companion of a lesson (REQ-35), partner downloadable materials (REQ-66 labelling, REQ-67), corrective material after a mistake (REQ-68), star ratings of lessons (REQ-92), feedback on marketing materials (REQ-135), and parity with the mobile application in content and on one shared points account (REQ-53, OWD-10). **Accrual and spending of points are feature 025 (#1794)**; 024 only says which learning facts 025 reacts to.

## User stories

- **US-1** — As a **doctor**, I open a lesson and see it as **a set of materials worth about an academic hour** — what is in it, how long each part takes, what I have already done — not as one video.
- **US-2** — As a **doctor**, I see the **course path** — one continuous path through all the modules of the course, step by step: which steps are done, where I am now, which are open, which are locked and why, where I can jump by passing a test on what I skip, and which steps make up each lesson — so I always know where I am.
- **US-3** — As a **doctor**, I can tell from the lesson itself **what makes it count as done** — in the words of the rules that apply to it — before I start.
- **US-4** — As a **doctor**, I take the lesson's **tests** under the rules set for them — the threshold, the number of attempts, any pause between attempts, and whether an entry test comes first — and I see my result and what remains.
- **US-5** — As a **doctor who already knows the material**, I can **test out** of a part of the path where the rules allow it, and what I skipped counts as done, as «Jump here» does in Duolingo.
- **US-6** — As a **doctor**, after a mistake in a test I am offered the **corrective material** for exactly that mistake, and my mistakes lower my percentage but never take points away.
- **US-7** — As a **doctor**, I can come back to a lesson I finished and **repeat it**, without losing the completion I earned.
- **US-8** — As a **guest**, I can read a lesson's description and teaser before registering, and the screen tells me honestly that the content itself needs an account.
- **US-9** — As a **doctor**, I see the lesson's **podcast companion** when there is one and can listen to it as part of the lesson or alongside it.
- **US-10** — As a **doctor**, I can download a **partner's material**, and it is clearly **labelled as partner content**.
- **US-11** — As a **doctor**, I can **rate a lesson with stars** and leave **feedback on a marketing material**, and I know where that feedback goes.
- **US-12** — As a **doctor on a phone or in the mobile app**, I find the same lessons, the same progress and the same points account — the site and the app are one product.
- **US-13** — As a **school or course author (a role of the Academy)**, I **choose a preset** for a course — «Путь (Duolingo)», «Открытый курс», «ДПО / аккредитация» — and the whole course follows it without anyone writing code.
- **US-14** — As an **author**, I **override a rule at any level** — the school, the course, a module, a lesson or a single element — and the nearest override is the one that applies; I can see which level a rule comes from.
- **US-15** — As an **author**, I compose a **completion rule** from conditions joined by «all of», «any of» or «N of M» — material watched to X %, file opened, test at or above the threshold, club attended, manual mark — and an **unlock rule** — open at once, after the previous item, from a date, by an expression, by test-out.
- **US-16** — As an **author**, I set the **order** of a module (strict or free) and the **visibility of what is locked** (hidden or shown with a lock).
- **US-17** — As an **author changing a rule on a live course**, I decide what happens to **progress doctors have already earned** — keep it or require it again — and doctors' statuses follow the new rule without a release.
- **US-18** — As a **product owner**, the **element-type and condition-type catalogs** can grow (a new element such as a clinical case, a new condition such as «podcast listened to the end») as a product change, while every combination and every number stays a setting.
- **US-19** — As a **doctor**, what I did is **never silently lost** when rules change: my facts stay, and if a status changes the screen tells me why.
- **US-20** — As **feature 025**, I receive the doctor's learning facts and computed statuses (element done, lesson done, module done, test passed) as the events I accrue points on — 024 does not decide the points.
- **US-21** — As a **doctor**, I play an **interactive series**: after the intro I choose whose approach to hear — one of two to four experts — watch that expert's branch, and may then hear the other opinions too; if I leave a branch before its end, I can later continue it from where I stopped.
- **US-22** — As an **author**, I build an **interactive series** as a lesson step — the intro video, the choice heading and prompt, and two to four options, each an expert with their approach and branch video — in the admin, without code.

## Flows

**A doctor walks the course path (US-1, US-2, US-3, US-4):**

1. From the course page (feature 023) or the lesson of the day in the feed (018) the doctor reaches the course path → the path shows each step's computed state (done, you are here, open, locked with the reason, can be reached by passing a test on what was skipped); lessons are segments of the path made of consecutive steps, modules are sections of the path.
2. The doctor starts an open lesson → the lesson shows its steps with durations, the completion rule in plain words and what is already done.
3. The doctor goes through the steps in the order the rules allow; each step opens as its own screen and records its facts (watched to N %, opened, listened, answered).
4. The doctor takes the exit test → the result is recorded as a fact on the attempt; under the default «ДПО / аккредитация» preset the lesson is done when all elements are done and the exit test is at or above 80 % [owner, D6 as a default; proposed preset].
5. The lesson's status turns «done» → the path recomputes → the next lesson opens if the unlock rule says so.

**Test-out (US-5):** the doctor chooses «перейти сюда» on a locked part of the path where the rules allow test-out → takes the test-out test → at or above its threshold the skipped items count as done; below it, nothing changes and the doctor is told what to do next. Whether a failed test-out has a cooldown is a test setting [proposed].

**A mistake (US-6):** a wrong answer in a test → the doctor's percentage reflects it → the corrective material linked to that question is offered after the test (REQ-68).

**A guest (US-8):** a guest opens a lesson → description, element list and teaser are visible → each content element shows the registration gate → registration (feature 021) returns the doctor to the same lesson (REQ-20).

**An author applies a preset and overrides (US-13, US-14, US-15):**

1. The author applies «Путь (Duolingo)» to a course → strict order, unlock after the previous lesson, test-out enabled, repeat allowed.
2. The author overrides one module to free order → only that module changes; the rest of the course still inherits the preset.
3. The author sees, for any rule, the level it is inherited from.

**An author changes a rule on a live course (US-17, US-19):** the author raises a lesson's test threshold → chooses «keep earned completions» or «require again» → statuses recompute from the stored facts → a doctor whose status changed sees the reason on the lesson.

**The interactive series (US-21, US-22)** [lead, 2026-12-03, except where marked]:

1. The doctor opens an interactive-series step → the intro video plays. The website's series player has no «Пропустить» [owner, 2026-12-03, [decision in #4483](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7367296310)].
2. At the end of the intro the choice opens over the paused frame: the heading («Кто прав?»), one prompt line and two to four options, each an expert with name, photo and their approach in one line.
3. The doctor picks an option → that expert's branch video plays.
4. The branch ends → the closing screen says which opinion the doctor heard, offers «Посмотреть другое мнение» for each branch not yet watched and «Дальше» back to the path.
5. The step is done once the doctor has watched at least one chosen branch to the end [owner, 2026-12-03].
6. The doctor leaves a branch before its end through the lesson's own navigation («Дальше», the step strip, «К уроку») → the step stays not counted; on return the step offers to continue that opinion from the saved position.
7. The doctor returns to a done series → it replays, and any branch can be chosen.

## Product acceptance criteria

- **A lesson is a set of elements**, never a single video; each element has a type from the element-type catalog and an expected duration; the default template targets about one academic hour (≈ 45 min) [owner, D5; template proposed]. A lesson is published only as a whole — a lesson whose composition is incomplete is not shown to doctors [proposed, from CP O-169].
- **Every lesson belongs to a module of a course** [owner, D1, D3; direction]; 024 offers no free-standing lesson.
- **Completion, unlocking, order, visibility of locked items and test settings are settings**, editable by an author without a release; none of them is a constant in code [owner, P0].
- **Settings inherit** platform → school → course → module → lesson → element; the **nearest override applies**, and the author can see where each effective rule comes from [owner, direction; display proposed]. Course-level settings include module size (default six lessons) and the closing club (default on) [owner, D4 as a default].
- **Completion rules** combine conditions with «all of», «any of» and «N of M» [owner, direction]. The initial condition types are: watched to at least X %, file opened, podcast listened to at least X %, test at or above its threshold, club attended, manual mark [lead, 2026-11-12]. What «viewed» means for each element type is defined per type in the catalog, with a configurable percentage where it applies; the defaults are: a video or series episode watched to 100 % [owner, D15], a podcast listened to 90 %, a downloadable material opened once, microlearning — every card viewed, a clinical case — reached its end, a test — passed at its threshold [lead, 2026-11-12 — technical defaults, except the video], an interactive series — at least one chosen branch watched to the video «viewed» percent, by default 100 % [owner, 2026-12-03, [#4483](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7366910684)].
- **The interactive series** is an element type of the catalog (the growth path of US-18) [lead, 2026-12-03]:
  - **Content:** an intro video; the choice — a heading and one prompt line; two to four options, each an expert (name, photo), their approach in one line and the branch video [lead, 2026-12-03].
  - **Flow:** the intro plays → at its end the choice opens over the paused frame → the chosen branch plays → at its end the closing screen says which opinion was heard and offers «Посмотреть другое мнение» for each branch not yet watched, plus «Дальше» back to the path [lead, 2026-12-03].
  - **No skip on the website:** the website's series player has no «Пропустить» [owner, 2026-12-03, [decision in #4483](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7367296310)]. The doctor leaves a branch through the lesson's own navigation («Дальше», the step strip, «К уроку»), and the step stays not counted; on return to an unfinished branch the step offers to continue that opinion from the saved position [lead, 2026-12-03]. The application keeps its own «Пропустить» as its exit from a dead end; that is outside the website's scope, and the data stays the same [lead, 2026-12-03].
  - **Facts kept:** the branch chosen first, and each branch's watched position [lead, 2026-12-03].
  - **Completion:** the step is done once the doctor has watched at least one chosen branch to the video «viewed» percent (D15, by default 100 %) [owner, 2026-12-03, [decision in #4483](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7366910684)].
  - **Replay:** a done series can be replayed, and any branch can be chosen on replay [lead, 2026-12-03].
  - **Not on the website:** the application's game layer over the series — the «Исследователь» achievement, the Au / Pul reward for watching both branches and the «без достижений» wording — is not shown on the website (024 D11, #4274) [lead, 2026-12-03].
  - **Authoring:** the author builds the series as a lesson step in `apps/admin`, on a screen built from `@ds/design-system` with no canvas and no Stage A, as 024's other authoring screens; the mobile application reads the same series data [lead, 2026-12-03].
- **Unlock rules** cover: open at once, after the previous item is done, from a date, by an expression over other items, and by test-out [owner, direction; set proposed]; there is no unlock by payment — doctors buy nothing [owner, D10]. Registration gating (REQ-20) stays. **Order** is strict or free; **locked items** are hidden or shown with a lock [owner, direction].
- **Test settings** cover the pass threshold, the number of attempts, the pause between attempts, whether an exit test is required (on in every preset — the D9 default), whether an entry test is required and whether it counts toward completion, and the number of questions; mistakes lower the percentage and never remove points [owner, direction; set and the «mistakes» rule proposed, the latter from the PRD v1 rule].
- **Progress is kept as facts**; «done» and «open» are **computed** from the rules in force. Changing a rule recomputes statuses without a data migration and without losing any fact [owner, direction].
- **Earned progress on a rule change** follows a choice made at the time of the change — keep earned completions (the default) or require them again; a doctor whose status changed sees why [owner, D16; display lead, 2026-11-12].
- **Who changes rules:** on a course in draft, the staff who may edit that course change its rules; on a **published** course, the platform defaults and the presets, only staff holding the learning-rules grant of «Доступы» (047, the staff roles of 049 — no new role system) change them; before confirming a change on a published course the editor shows how many doctors' statuses would change and the D16 choice; every change is recorded by the 010 universal edit audit; no second person's approval is needed [lead, 2026-11-12].
- **Named presets** exist and apply in one action [owner, direction]. Their initial contents [lead, 2026-11-12; test-out owner, D17]:
  - **«Путь (Duolingo)»** — strict order, unlock after the previous item, test-out allowed [owner, D17], repeat of completed lessons allowed, locked items shown with a lock.
  - **«Открытый курс»** — everything open, free order; a lesson is done when all its elements are viewed and the exit test is passed.
  - **«ДПО / аккредитация»** — a lesson is done when all elements are viewed and the exit test is at or above 80 %; the entry test is required; strict order inside a module; test-out not allowed, and a per-course override may switch it on [owner, D17]. This preset carries the D6 default [owner, D6 as a default].
  - The default lesson composition (a free set of elements with mandatory tests) is the default of every preset, not a rule [owner, D9 as a default].
- **What stays code** is only the element-type catalog, the condition-type catalog and the evaluator; adding a type is a product change through the normal pipeline, adding a combination or a number is not [owner, direction].
- **The course path** is one continuous path through the whole course: sections are modules, nodes are steps, a lesson is a run of consecutive steps, each module is closed by its club node, the course by its document node [owner, D11, D14]. Every step shows its computed state — done · you are here · open · locked with the reason · can be reached by passing a test on what was skipped [owner, D11, D14] — and opens as its own screen [owner, D14]; a locked one shows the reason in the doctor's words [proposed].
- **One path data set on the website and in the mobile application:** the path, its nodes and their states are the same data, and the storefronts differ only in presentation; the application's game layer (day streaks, hearts, leagues, XP) is not shown on the website, the shared Pul / Bre / Con points stay [owner, D11]. The form of the path on the website is the «snake», as in the application prototype [owner, D12].
- **Gate (REQ-20):** a guest sees the description, element list and teaser of a lesson; content elements show an honest registration gate; no gated content is served to a guest.
- **Podcast companion (REQ-35)** is an optional element of a lesson; whether it counts toward completion is the lesson's completion rule [proposed].
- **Partner downloads (REQ-67)** are an element type and carry the partner/advertising label (REQ-66).
- **Advertising inside a lesson — the single rule (023 refers here):** partner or advertising content appears in a lesson only as a labelled partner element (REQ-66, REQ-67); there is no advertising inside microlearning or any other instructional element [proposed, from CP O-044].
- **Corrective material (REQ-68)** can be linked to a test question and is offered after a wrong answer.
- **Star ratings (REQ-92)** and **feedback on marketing materials (REQ-135)** are available to a signed-in doctor on the lesson.
- **Mobile parity (REQ-53, OWD-10):** the same lessons, facts and statuses, and one points account, on the site and in the mobile application; the screens work at the mobile breakpoint and meet the platform accessibility bar.
- **Points** are not decided here: 024 exposes learning facts and computed statuses; accrual and spending are feature 025 (#1794).
- **A recording of a live event (014) is not a lesson and not a course episode** [owner, D8].
- Interface copy makes no statement about money or who pays and never says «бесплатно» in any form [owner, 2026-11-10, #2534]; the word «проект» never appears in the doctor's interface.

## Out of scope

- **School, course and the course/module catalog** — feature **023**; the 023 course page shows the course path that 024 defines. 024 covers the path, its nodes and what happens inside the lessons.
- **Accrual, advance credit and spending of points** — feature **025** (#1794); 024 provides the learning facts. Points are earned, never bought.
- **Issuing the document on completion** (certificate, НМО) — feature **038**; verification of documents — **037**.
- **The structure editor for schools, courses and modules** — feature **023**. 024 owns the other authoring screens in `apps/admin`, because a setting without an editor is a hardcode («всё должно настраиваться, а не быть захардкожено»): lesson composition from element types, the rules editor (preset apply, per-level override, the «inherited from» display, completion, unlock, order, visibility and test settings) and the dialog of a change on a live course [lead, 2026-11-12], and the authoring of an interactive series [lead, 2026-12-03].
- **Content production routing** (who submits, methodologist, producer) — feature **040**.
- **Gamification layers over the path** (XP, hearts, streaks, leagues) — an application layer, not part of the lesson (CP 2026-04-30), not shown on the website [owner, D11]; the specialty top is 018 / 025 [owner, D7].
- **The mobile application itself** — a separate track; 024 fixes parity only.
- **Live event recordings** — feature **014**; they are not lessons [owner, D8].

## Open questions

None. The questions of the discovery are settled:

- **«Money and points are counted per lesson»** — doctors buy nothing [owner, D10], so no money is counted for the doctor; how points are counted is decided in **025 (#1794)**.
- **A single lesson from the 033 application** — six lessons per module is a default of presets, not a constraint, and a single-module course hides its module level (see 023).
- **What «viewed» means for each material type; test retakes; whether the entry test counts toward completion** — all three are settings, with the per-type «viewed» defaults in the acceptance criteria [lead, 2026-11-12].
- **Who changes rules on a live course** — the learning-rules grant, no second approval (acceptance criteria, «Who changes rules») [lead, 2026-11-12].
- **Earned progress on a rule change** — keep by default, require again per change [owner, D16].
- **Test-out under «ДПО / аккредитация»** — off, with a per-course override [owner, D17].
- **The theory share** — lesson duration and composition are template and preset defaults set by content production (040), not a platform rule; 024 carries no clause on it [lead, 2026-11-12].

## Capability owner

The [`capability-ownership.md`](../../product/two-site-ia/capability-ownership.md) row «Learning path — course page and lesson» names the owner: one shared package — working name `packages/learning` — owns the structure model, the rule model with inheritance and presets, the progress facts and the evaluator, with the doctor storefront (`apps/doctor`) adding only route files and host-config fields (ADR-0013 §A1), and the mobile application consuming the same API. The row's final shape is fixed by the EARS triplet ([`024-design.md`](./024-design.md) §1): the model, the evaluator, the course-path and step UI and the admin blocks in `packages/learning`, contracts in `packages/schemas/src/learning/`.

## Approved mockup

The course path (on the website the «snake», as in the application prototype [owner, D12]) is `design-source/doctor-course.dc.html`, Stage-A approved by the owner on v16, 2026-11-11 («теперь лучше»). The lesson screen `#d-lesson` is `design-source/doctor-lesson.dc.html` — one screen per step — Stage-A approved by the owner on v18, 2026-11-12 («Ок»). Record: [#1793 comment 6821468757](https://github.com/doctor-school/ds-platform/issues/1793#issuecomment-6821468757). The rule editor is an admin surface built from `@ds/design-system` per `build-ui-from-design-system`, with no canvas and no Stage A [lead, 2026-11-12, [c.6822255430](https://github.com/doctor-school/ds-platform/issues/1793#issuecomment-6822255430)]. The test body in the six question formats and the per-question result are the same canvas's «Тест» state, Stage-A approved by the owner on 2026-11-30 («Теперь ок - го», [#4272 c.7279880625](https://github.com/doctor-school/ds-platform/issues/4272#issuecomment-7279880625)). The look of the interactive-series step on the doctor storefront awaits the owner's Stage-A pick on a canvas on the ES95 board; its authoring screen is an admin surface built from `@ds/design-system`, with no canvas and no Stage A [lead, 2026-12-03].
