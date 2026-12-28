---
title: "053 — The 3D model of Doctor.School (Design)"
description: "How the Academy page /model turns server-rendered text into a 3D model: the package, its files, the life of the stage, the static files and their cache, input rules, and the text of the page."
slug: 053-product-model-page-design
status: In dev
lang: en
---

# 053 — The 3D model of Doctor.School (Design)

Requirements: [`053-requirements-en.md`](./053-requirements-en.md) · PRD: [`053-product.md`](./053-product.md).

The look comes from the owner-approved model source kept outside this repository. No canvas draws it, so the implementing pull request uses the `approved-non-canvas` route: entry `product-model-page-v1` of `tools/lint/ui-approved-sources.json`, with the states `whole`, `case`, `role`, `place` and `text`. The owner approved the model and the assembled page on 2026-12-24 ([record](https://github.com/doctor-school/ds-platform/issues/5072#issuecomment-8034223969)), and on 2026-12-25 the cards, the buttons and the switch in the style of `@ds/design-system` in both themes, the text version, and the three lines of the lead's wording ([record](https://github.com/doctor-school/ds-platform/issues/5072#issuecomment-8059765809)).

## 1. Files

```text
packages/product-model/                @ds/product-model
  src/copy.ts                          the text of the page, the only place for it
  src/assets.ts                        the file names with their hashes
  src/model/view.ts                    the views, their changes, the codec of the address; no DOM
  src/scene/unpack.ts                  gzip and geometry decoding
  src/scene/unpack-off-thread.ts       the unpacking handed to a worker
  src/scene/unpack.worker.ts           the worker itself
  src/scene/clock.ts                   the time of the drawn frames
  src/scene/framing.ts                 what a view shows, where the names go; no DOM, no three
  src/scene/shaders.ts                 the light of the scene
  src/scene/world.ts                   the scene: layout, camera, materials, particles
  src/route/model-route.tsx            the mount of the page
  src/ui/index.ts
  src/ui/product-model-page.tsx        server part: the poster and the story on the stage
  src/ui/model-stage.tsx               client part: heading, lead, label, overlay, focus, address
  src/ui/use-scene.ts                  life of the scene: loading, frames, the swap, the way back
  src/ui/use-gestures.ts               drag, pinch and Ctrl + wheel
  src/ui/measure.ts                    the boxes of the overlay the model keeps clear of
  src/ui/name-tags.ts                  puts the names in place with every frame
  src/ui/model-stage.module.css        height of the stage, touch rules, places of the overlay
  src/ui/model-labels.tsx              names of the places, circles and schools
  src/ui/model-card.tsx                card of a step, a person or a place
  src/ui/view-switcher.tsx             «Вся картина», «Один случай», «Чьими глазами»
  src/ui/model-story.tsx               poster and story as text
apps/portal/
  app/model/page.tsx                   metadata and <ModelRoute assetsPath="/model" />
  public/model/                        model, shadow pictures and poster, each with a hash in its name
```

The app also gets the wiring every feature package has: the dependency, `transpilePackages`, the `@source` line in `app/globals.css`, the cache header rule in `next.config.ts` (section 4), and the row of the route-file registry. The row is `permanent` with a reason and not `mounted`: the route exports `generateMetadata`, which a mounted route may not, as the expert page of both storefronts does. The files under `src/ui` and `src/route`, `page.tsx` and `globals.css` are the surface of `product-model-page-v1`; a render file outside this list needs the list changed first.

`generateMetadata`: title «Макет Doctor.School — Академия», description — the lead of the page, canonical address `/model` for every view, written as an absolute address of the storefront's own origin, which `requestOrigin()` gives at request time (the app sets no `metadataBase`).

## 2. The life of the stage

```mermaid
stateDiagram-v2
  [*] --> Text: HTML arrives
  Text --> Loading: JavaScript, WebGL and DecompressionStream are there
  Text --> Text: one of them is missing
  Loading --> Text: the file is refused, or cannot be unpacked
  Loading --> Model: the first frame is ready
  Model --> Text: the WebGL context is lost
```

- **Text and Loading look the same**: the poster in the stage with the heading, the lead and the label, and the story below it. The switch and the cards appear together with the model, so no button is ever dead.
- **The swap.** The canvas replaces the poster, and the story below the stage is removed, when the first frame is ready and the whole story lies below the visible part of the window with neither the focus nor the selection in it. Otherwise the swap waits until the stage alone is in view, with no focus or selection in the story. Only content below the visible part goes away and the poster and the canvas have the same box, so the scroll position does not jump, and the text never disappears under a reader.
- **The way back.** When the context is lost, the poster takes the box of the canvas and the story returns below it. A focus that was inside the stage goes to the heading of the page.
- **The address** is read before the first frame, so a link opens its view directly. In the text version it has no effect. Its rules are in section 3.
- **Frames** are drawn only while the stage intersects the viewport and the document is visible. Camera flights and particles take their time from the clock of the drawn frames, so a return after a pause does not jump. A flight begins with the first frame it is drawn in, and one frame moves the scene on by at most a quarter of a second, so on a slow device the camera flies longer and does not jump. For a visitor who asks for reduced motion a frame is drawn only when the picture changes: another view, turn, zoom or size.

```mermaid
sequenceDiagram
  actor V as Visitor
  participant P as /model
  participant S as Stage (client)
  participant F as /model/<name>.<hash>.bin
  V->>P: GET /model, after the silent check of 003 EARS-63 on a guest's first visit
  P-->>V: HTML: heading, poster, story
  S->>S: check WebGL and DecompressionStream
  S->>S: dynamic import of the scene and three
  S->>F: GET
  F-->>S: gzip bytes, immutable
  S->>S: unpack, build the scene, draw the first frame
  S-->>V: the model replaces the poster and the story
```

## 3. Views

```mermaid
stateDiagram-v2
  state "Whole picture" as Whole
  state "Step 1…11" as Case
  state "Person 1…6" as Role
  state "Place 1…9" as Place
  [*] --> Whole
  Whole --> Case: «Один случай», right arrow
  Whole --> Role: «Чьими глазами»
  Whole --> Place: a place or its name
  Role --> Place: a place or its name
  Case --> Case: «Назад», «Дальше», arrows
  Role --> Role: a person, arrows
  Case --> Whole: «Вся картина», «Дальше» after step 11, Escape
  Role --> Whole: «Вся картина», Escape
  Place --> Whole: «Вся картина», Escape
```

The switch leads from any view to any of its three. «Один случай» always starts at step 1 and «Чьими глазами» keeps the last person. While a place is open, the switch marks «Вся картина». The names of places are hidden in the case and at an open place; the schools are named on step 11 only.

**The address.** The view is the `view` parameter of the query, and only the stage reads it: the server renders the same poster and the same full story for every value. A change of view replaces the address in place with `history.replaceState`: no navigation, no server request, no history entry, and other parameters (`utm_*` and the like) are kept. An unknown value, or `view` given more than once, shows the whole picture. It is a parameter and not a hash because every callback of the silent check answers with an explicit empty fragment, a security rule (003 EARS-62, ADR-0015 §4): a guest who opens a link for the first time would lose the hash, while the path and the query come back.

Values for the steps: `case-1` … `case-11`; for the people: `doctor`, `expert`, `partner`, `clinic`, `patient`, `team`. Place names, after `place-`: `book`, `phone`, `club`, `practice`, `clinic`, `council`, `partner`, `fund`, `workshop`. `partner` is the person and `place-partner` is the place.

**Input.** The touch and wheel rules belong to the whole stage, with the canvas, the names of the places and the switch. The stage has `touch-action: pan-y`: the browser keeps vertical swipes for the page, and the stage gets horizontal drags and pinches. Its wheel listener cancels the event only with Ctrl pressed. A mouse drag turns the model both ways, up to 55° to a side; zoom goes from 0.7 to 5; both start afresh with a new view. A press that moved less than 6 px opens the nearest place, or the place whose name was pressed. The open card is outside these rules: it scrolls its own text, at the end of the text the wheel and the swipe go on to the page, and a drag, a pinch or Ctrl + wheel that starts on it does nothing to the model.

**Keyboard and focus.** The key listener sits on the stage, not on the document, and ignores an event that the focused control has already handled (`defaultPrevented`). The switch and the people are groups of plain buttons with a pressed state (`role="group"`, `aria-pressed`), not the `Tabs` of `@ds/design-system`, so they have no arrow keys of their own. The ends of the arrows are those of EARS-9. A press on the canvas gives the stage the focus; opening a link does not. Opening a place moves the focus to the title of its card, closing it returns the focus to the name of that place. «Назад» and «Дальше» keep the focus while the card changes; on step 1, where «Назад» becomes disabled, it goes to «Дальше». When the focused control goes away with its view in any other case, the focus goes to the title of the new card or, with no card, to «Вся картина» of the switch.

**Layout.** The stage takes the first viewport minus the header (`svh`). From 900 px the card stands on the left and the model takes the rest; below that the card lies above the switch and covers at most half of the stage. On low landscape screens the card stands on the left as well, the switch in the right corner, and the whole model beside the switch. The lead is hidden from view on these screens and below 380 px of width, so of the eight sizes of EARS-12 at 844×390 and 360×640, and stays in the document (EARS-3). In the case, for a person and at a place the heading is hidden from view and stays in the document. The label stays readable in every view: outside the whole picture the scene fades into its blue under it. The model has a wide and a tall arrangement; the scene takes the one in which it is larger. When the name of a place does not fit, it is moved, never hidden and never made smaller than the approved smallest size; the names of circles and schools without room are left out (EARS-12).

## 4. Static files

- The model is a gzip archive read with `DecompressionStream`. It is served as `application/octet-stream` with no `Content-Encoding`, so a proxy neither unpacks nor packs it again.
- The poster and the shadow pictures are WEBP. The poster has two files: the wide arrangement of the model, and the tall one for a stage where the scene takes the tall arrangement.
- `next.config.ts` gives `/model/:file` with a hash in its name `Cache-Control: public, max-age=31536000, immutable`. Next.js serves `public/` with `max-age=0` by default, and the page `/model` itself must not get the long cache.
- A new build of the model is a new file name in `assets.ts`; the old file is deleted in the same change. An open tab that asks for the old name falls back to the text.
- No file holds text or data about the product, only geometry, colour and light.

## 5. The WebGL library

`three` 0.160.0 (MIT) becomes a dependency of `packages/product-model` with an exact version, `@types/three` 0.160.0 beside it. The model was approved on this version, and its materials rely on how it handles light and colour; a later version is a visual change and needs a comparison with the approved look. A React wrapper for `three` is not taken: the scene is one object with its own frame loop, and a wrapper would add a second one. The scene and `three` sit behind a dynamic import that runs only on the open page, so the prefetch of a link to it does not load them.

The blue of the scene is one constant of the package, used for the scene and for the ground of the poster. It is not a design token because it does not follow the theme. The names on it are white.

## 6. Reuse

| Need                                 | Owner                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------- |
| Header, footer, theme                | `packages/storefront-shell`                                            |
| Buttons, card, link, container, text | `@ds/design-system`                                                    |
| The scene, the views, the text       | new: `packages/product-model`; the registry has no owner of a 3D scene |

## 7. Tests and risks

- The browser scenarios run on the Academy project of `packages/e2e` against the real page and the real model file. A step waits for the state of the stage, never for a time.
- The implementing pull request adds the journey of V-4 to the key-journey register (regression-contour tech spec §6.7).
- The model has about 950 thousand triangles and has not been tried on a low-end phone. The implementing pull request measures loading and drawing on a phone profile, and the page is opened on a real phone during Stage-B. If a phone cannot keep up, the text version is the fallback and a lighter model is a new file, not a change of this spec.

## 8. Text of the page

The text is Russian and is taken as is. A dash has a non-breaking space before it. Three lines of the last table are the lead's wording, which applies option 1 of the owner's decision; the owner approved them on 2026-12-25 ([record](https://github.com/doctor-school/ds-platform/issues/5072#issuecomment-8059765809)):

- «Эксперт», «Что видит»: «Свои уроки и сколько врачей их прошли»;
- «Партнёр», «Что это запускает»: «Появляются новые уроки, и по ним учатся врачи»;
- «Команда», «Что получает»: «Общий результат, в котором виден труд каждого».

**Page.** Heading «Опыт одного врача становится опытом всех». Lead «Врачи учатся на случаях друг друга, партнёры помогают появляться новым урокам.» Label «Картина готового продукта». Switch «Вся картина», «Один случай», «Чьими глазами»; its name for a screen reader «Как смотреть». Circles «doctor.school · круг врачей» and «academy.doctor.school · круг партнёров». Alternative text of the model: «Объёмный макет Doctor.School: раскрытая книга в центре, справа круг врачей, слева круг партнёров.»; of the poster: «Макет Doctor.School: книга в центре и два круга вокруг неё».

**Places.**

| Place      | Name          | Text                                                                                                                                                                                                                                                                                                             |
| ---------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `book`     | Платформа     | Здесь сходятся оба круга. Платформа устроена как живая книга: каждый урок вырастает из одного реального случая. Серия «Был один случай» показывает, как врач думал и что выбрал. К ней приложены короткие разборы, тесты, памятка и встречи с героями серии в разных форматах. Рекламы внутри учебной части нет. |
| `phone`    | Телефон врача | Врач называет специальность и сразу видит свой курс: что пройдено и что впереди. Урок делится на куски, хватает 15 минут в день. Приложение и сайт doctor.school показывают одно и то же.                                                                                                                        |
| `club`     | Эфир и клуб   | Герои серии разбирают решение и отвечают на вопросы. Это может быть эфир, подкаст, клуб, семинар или конгресс: у каждого курса свои встречи.                                                                                                                                                                     |
| `practice` | Практика      | Практическая школа, стажировка, операционная. Место здесь зарабатывают учёбой. Учит тот самый эксперт, чей случай был в уроке.                                                                                                                                                                                   |
| `clinic`   | Клиника       | Врач возвращается к своим пациентам с новым навыком. Клиника получает обученных врачей и сама может стать местом практики.                                                                                                                                                                                       |
| `council`  | Банк случаев  | Любой врач может прислать случай из своей практики, без имени пациента. Совет экспертов решает, в какой урок он войдёт. За случаем остаётся имя автора.                                                                                                                                                          |
| `partner`  | Партнёр       | Фармкомпания выбирает, обучение каких врачей поддержать. В кабинете видно, сколько врачей открыли урок, прошли его до конца и дошли до практики. На содержание уроков партнёр не влияет.                                                                                                                         |
| `fund`     | Общий фонд    | Вклад партнёра идёт на новые уроки, работу авторов и команды и на обучение врачей. Партнёр видит, на что он пошёл.                                                                                                                                                                                               |
| `workshop` | Цех уроков    | Сценаристы, медицинские редакторы, аниматоры и ИИ ведут случай по линии до готового урока. Эксперту не нужно сниматься в студии и монтировать.                                                                                                                                                                   |

**One case.** Parts of the way: steps 1–7 «Круг врачей», steps 8–10 «Круг партнёров», step 11 «Дальше».

| Step | Place       | Title                                | Text                                                                                                                                                                                          |
| ---- | ----------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `council`   | Врач приносит случай                 | У опытного врача есть случай, которого нет в учебнике. Обычно такой опыт остаётся с ним одним. Здесь врач отдаёт его в банк, и совет экспертов решает, в какой урок он войдёт.                |
| 2    | `book`      | Случай становится уроком             | Серия «Был один случай» показывает, как врач думал и что выбрал. Вокруг неё собраны короткие разборы, тесты, памятка и встречи с героями в разных форматах. Один урок — один реальный случай. |
| 3    | `phone`     | Урок открывает врач в другом городе  | Хватает 15 минут в день, в приложении или на сайте. Весь путь курса перед глазами. За учёбу врач получает очки трёх видов: дыхание, пульс и сознание.                                         |
| 4    | `club`      | Случай обсуждают вместе              | Герои серии разбирают решение и отвечают на вопросы. Эфир, клуб, семинар или конгресс: у каждого курса свои встречи.                                                                          |
| 5    | `practice`  | Учёба открывает дверь в операционную | Место на практике зарабатывают учёбой. Учит тот самый эксперт, чей случай был в уроке. Врач впервые делает руками то, что видел на экране.                                                    |
| 6    | `clinic`    | Знание доходит до пациента           | К врачу приходит похожий пациент, и врач уже знает, как поступить. Правильное решение принято потому, что кто-то однажды поделился своим случаем.                                             |
| 7    | `council`   | Теперь случай есть у него            | Вчерашний ученик приносит свой случай и становится автором. Круг врачей замкнулся: с каждым оборотом в книге больше страниц.                                                                  |
| 8    | `partner`   | Партнёр поддерживает обучение        | Фармкомпании нужно внимание врачей своей области. Она поддерживает их обучение и видит в кабинете, сколько врачей дошли до конца. Содержание уроков остаётся за врачами.                      |
| 9    | `fund`      | Вклад партнёра виден до конца        | Он идёт на новые уроки, работу авторов и команды и на обучение врачей. Партнёр видит, на что он пошёл.                                                                                        |
| 10   | `workshop`  | Цех выпускает следующий урок         | Сценарист, медицинский редактор, аниматор и ИИ ведут новый случай по линии. Круг партнёров тоже замкнулся: врачи открывают новый урок.                                                        |
| 11   | whole model | Первая школа — ортобиология          | Уроки складываются в курсы, курсы — в школу. Рядом на той же платформе открываются другие школы, у каждой свои эксперты и своя книга.                                                         |

Schools named on step 11: «Кардиология», «Ревматология», «Онкология», «Неврология», «Спортивная медицина», «Редкие болезни», «Ортобиология».

**Through whose eyes.** The bright places are in brackets.

| Person                                                                        | Куда заходит                              | Что видит                                                                                    | Что получает                                                                            | Что это запускает                                                  |
| ----------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Врач, `doctor` (`book`, `phone`, `club`, `practice`, `clinic`, `council`)     | На сайт doctor.school или в приложение    | Свою специальность, путь курса, ближайшие эфиры, коллег, которые уже записались              | Навык, очки, место на практике, документ об обучении                                    | Его случай становится новой страницей книги, а сам он — автором    |
| Эксперт, `expert` (`council`, `book`, `club`, `practice`, `fund`, `workshop`) | В кабинет автора в Академии               | Свои уроки и сколько врачей их прошли                                                        | Доход с урока, подготовленных учеников на своей практике, имя, которое остаётся в книге | К нему приходят ученики, и самые сильные сами становятся авторами  |
| Партнёр, `partner` (`partner`, `fund`, `book`, `phone`, `club`)               | В кабинет партнёра в Академии             | Темы, которые можно поддержать, число врачей и глубину их внимания, свой вклад в образование | Внимание врачей нужной специальности и понятный отчёт, куда пошёл вклад                 | Появляются новые уроки, и по ним учатся врачи                      |
| Клиника, `clinic` (`clinic`, `practice`, `council`)                           | На свою страницу в Академии               | Своих врачей на курсах и расписание практики на своей базе                                   | Обученных врачей и статус места, где учат                                               | Даёт операционную для практики и новые случаи для книги            |
| Пациент, `patient` (`clinic`, `book`)                                         | Никуда: он просто приходит к своему врачу | Врача, который уже разбирал похожий случай                                                   | Понятное решение и доверие к тому, кто лечит                                            | Его случай, рассказанный без имени, учит других врачей             |
| Команда, `team` (`workshop`, `fund`, `book`, `council`, `club`)               | В цех и в админку платформы               | Каждый урок на линии и место, где он ждёт                                                    | Общий результат, в котором виден труд каждого                                           | Выпускает уроки в ровном ритме, чтобы оба круга не останавливались |

**Buttons.** «Назад», «Дальше», «Вся картина».
