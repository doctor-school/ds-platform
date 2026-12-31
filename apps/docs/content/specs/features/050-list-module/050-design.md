---
title: "050 — One list module for both sites (Design)"
description: "Where the list module lives and what moves into it: the package packages/listing and its edges, the page settings, the URL codec with per-value validation, the read contract in packages/schemas, the one text-search helper of the API, the states and focus rules, and the five slices with the private code each deletes."
slug: 050-list-module
lang: en
---

# 050 — One list module for both sites (Design)

Requirements: [`050-requirements-en.md`](./050-requirements-en.md) · Builds on: [`019-design.md`](../019-doctor-events-feed/019-design.md) (URL as state, the portable codec), [`014-design.md`](../014-event-recordings/014-design.md) §9 (facet counts), ADR-0013 §A1 (one owner per capability).

## Lead decisions (2026-12-15)

| #   | Decision                                                                                          | Reason                                                                                                                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | A new package `packages/listing` (`@ds/listing`, `@ds/listing/server`)                            | `design-system` is `next`-free and the module needs the router; `storefront-shell` may not take a capability; a home in `events-storefront` would make experts and projects depend on events                                                                         |
| D2  | The module is made by moving the generic parts of the events filter, not by writing beside them   | a second filter next to `EventsFilter` is the defect #4810 was opened for                                                                                                                                                                                            |
| D3  | The URL is the only state; the page reads the whole visible extent in one server read             | reload, «назад» and a shared link restore the list with no client state; events already work this way (019 LD-1)                                                                                                                                                     |
| D4  | `limit` is the visible extent, not a page with a cursor; events keep the length rules of 019 LD-2 | a cursor restores only its own page; at hundreds of records the whole extent is one cheap query                                                                                                                                                                      |
| D5  | A wrong URL value is dropped alone                                                                | a link checked as a whole loses every filter to one bad value, as the events links did before S1                                                                                                                                                                     |
| D6  | Options arrive whole, with the records, up to 500                                                 | 200 projects are a few kilobytes; one read keeps records, total and options consistent                                                                                                                                                                               |
| D7  | No visitor sorting                                                                                | no page has a second order a visitor would need                                                                                                                                                                                                                      |
| D8  | The admin keeps `AdminDataList`                                                                   | operators need numbered pages, column sorting and status filters; the admin already has one module for all its lists                                                                                                                                                 |
| D9  | Every storefront page declares its list, and CI fails an undeclared one (#4824; added 2026-12-24) | review alone let a page keep its own list; the `list` column of the «Route-file registry» says `—`, `module` or `exception: <reason>`, and `lint:route-mount` (BLOCK) checks it against what the page uses, because a list cannot be told from other repeated markup |

## The package

```mermaid
flowchart LR
  S["@ds/schemas<br/>listing contract + codec"] --> DS["@ds/design-system<br/>facet fields, chips, states"]
  S --> L["@ds/listing"]
  DS --> L
  L --> ES["@ds/events-storefront"]
  L --> LE["@ds/learning"]
  L --> P["apps/portal"]
  L --> D["apps/doctor"]
  ES --> P
  ES --> D
  LE --> D
```

`eslint.import-boundary.config.mjs`: a node `listing: ["schemas", "design-system"]`, and `listing` added to the edges of `events-storefront` and `learning`. `next` and `react` are peers.

What goes where:

| From                                                                                                      | To                                                   | Part                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/design-system/src/blocks/events-filter.tsx`                                                     | `packages/design-system/src/blocks/facet-fields.tsx` | the presentational fields with no event in them: `ComboFacet` (field, chips, focus after removal), `ChipFacet`, the switch, the mode-or-list field, the debounced search. The module composes them |
| `packages/events-storefront/src/ui/facet-panel.tsx`                                                       | `packages/listing/src/ui/`                           | the binding to the URL and the «Фильтры (N)» sheet; `FacetPanel` and `FacetSheet` become thin event settings over it                                                                               |
| `packages/schemas/src/events/event-listing-query.schema.ts`                                               | `packages/schemas/src/listing/list-query.ts`         | the URL grammar (it owns no event field already); events import it from the new place in the same change                                                                                           |
| `packages/events-storefront/src/model/{facets,feed-url}.ts`: applying facets, reset, resetting the extent | `packages/listing/src/model/`                        | the generic half; the tense, the month, the day and the horizon stay in events                                                                                                                     |

The fields stay in the design system, and not in the package, because `design-system` may not import `listing`, and they know nothing of a list.

## What a page supplies

```ts
interface ListSettings<Item> {
  path: string; // the page's route; the canonical address
  search?: { label: string; placeholder: string };
  facets: readonly ListFacet[]; // below
  step: number; // what «Показать ещё» adds; the first size is the contract's `first`
  layout: {
    className: string; // the grid or stack of the cards
    skeletons: number; // how many card shapes the first load draws
    renderSkeleton: () => ReactNode;
  };
  itemKey: (item: Item) => string;
  renderItem: (item: Item) => ReactNode;
  copy: ListCopy; // the noun in three plural forms, no-match, error and loading texts
}

type ListFacet =
  | ({ key: string; kind: "pick" } & PickLabels)
  | {
      key: string;
      kind: "chips";
      label: string;
      values: readonly { value: string; label: string }[];
    }
  | { key: string; kind: "switch"; label: string }
  | ({
      key: string;
      kind: "mode-or-list";
      modes: readonly { value: string; label: string }[];
      defaultMode: string;
    } & PickLabels);

interface PickLabels {
  label: string;
  placeholder: string;
  addPlaceholder: string;
  searchPlaceholder: string;
  searchLabel: string; // names the search inside the opened list
  totalLabel: string; // the size of that list («Всего проектов»: 62)
  emptyLabel: string; // what that search says when it finds nothing
}
```

These settings draw the `top` bar. The events pages take the `side` bar and the horizon length. They draw their records themselves, in several blocks and two views, so their settings are the smaller `SideListSettings`: `layout: "side"`, `extent: "horizon"`, `search`, `facets` and the texts of the panel. The page mounts `ListPanel` in its column, `ListPanelSheet` below 1024 px and `HorizonMore` under its feed inside one `ListNavigationScope`, and gives the panel its own address of an applied set (`hrefOf`), because the events URL also carries the view, the month and the tense.

The page reads its list with `readPublicList` (`@ds/listing/server`) and passes the answer to `PublicList`, with its own empty state. The read takes the settings too: a list without `search` ignores `q` of the link. A section that only pages its records mounts `PagedSection` with the length from `readShownCount` (EARS-21).

**Length of the events pages.** The `limit` extent, its bounds 1–1000 and the stop at 1000 do not apply to them. With `extent: "horizon"` the module draws «Показать ещё» from the `horizon` fields the events reads answer today, and the keys stay those of 019 LD-2:

| Tense       | URL and read                                                                                                            | Bounds                                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| «Будущие»   | `count` events from `from`; a stated `to` is a whole-day extent and wins over it                                        | 1–100 000; 10 more at a time, and the last step takes everything when 11 or fewer are left |
| «Прошедшие» | `from` / `to` in whole days as the events show them (004 EARS-12); «Показать ещё» moves `from` back; `count` is ignored | the served years; the next 10 events at a time, the day of the last one shown whole        |

On `GET /v1/public/events` the parameter `limit` (1–50) stays the page size of the `cursor` mode for other callers; the module never sends it. The doctor feed has no `limit`.

Fixed filters belong to the page's read, not to the settings: the visitor never sees them. First size and step differ where a page's spec says so (031: five past broadcasts, then ten; 032: six projects of a partner, then twelve; eight experts, then twelve; five past events, then ten).

| List            | Search in                 | Facets                                                                    | First / step       | Order             |
| --------------- | ------------------------- | ------------------------------------------------------------------------- | ------------------ | ----------------- |
| Experts         | surname, name, patronymic | `project` — pick                                                          | 24 / 24            | 029 EARS-16       |
| Partners        | name                      | `role` — pick                                                             | 24 / 24            | 032 EARS-21       |
| Projects        | title, description        | `stage` — chips; `output` — pick                                          | 12 / 12            | 030 EARS-8        |
| School courses  | title                     | none                                                                      | 10 / 10            | school order, 023 |
| Events, doctor  | title, school             | format, kind — chips; specialty — mode-or-list; city — pick; НМО — switch | 10 / 10 (019 LD-2) | 019               |
| Events, Academy | title                     | project, expert, topic — pick                                             | 10 / 10 (019 LD-2) | 019               |
| «Мои события»   | title                     | none                                                                      | 10 / 10 per tab    | 014 EARS-9        |

Project facets come from what a public project carries today: its stage and the kinds of its results. «Специальность» of the REQ-138 wireframe is left out, because a project has no link to a specialty. The partner is left out, because an organisation may forbid showing its name (032 EARS-5). Stage «chips» are drawn only for stages at least one public project has.

## URL state

Keys: one per facet (repeated for several values, `?project=a&project=b`; `a,b` is still read), `q`, `count`. The facet keys come first in declared order, then `q`, then `count`, so one state has one address.

```mermaid
sequenceDiagram
  participant V as Visitor
  participant B as Bar (client)
  participant P as Page (server)
  participant A as API
  V->>B: picks a facet
  B->>P: router.push(url without count), in a transition
  Note over B: the previous list stays, marked busy
  P->>P: codec: each value checked on its own, bad ones dropped
  P->>A: GET list ?q&facets&limit
  A-->>P: { data, total, listTotal, facets }
  P-->>B: new list, options, total
```

- **Validation per value.** Each key is parsed by its own schema; a list key drops only the values that fail. The whole object is then valid by construction. The codec test «an invalid value … encodes to nothing» (`event-listing-query.schema.spec.ts`) is rewritten with the rule.
- **Unknown values.** The page cannot know them before the read, so the API ignores a well-formed slug that is not an option of the list: it names no public record, or one that no record of the list carries. If every value of a facet is unknown, the facet is not applied. The page shows chips only for values found in `facets`. A draft and a nonexistent slug give the same answer. On the Academy events reads the rule does not look at the tense: a value is ignored only when it names no public record, so the feed, the month and the live strip of one link ignore the same values; a picked public record that no event of the reading carries is answered as an option with `count` 0. The doctor page drops a kind and a specialty their dictionaries do not name before any read; a `city` follows the read as the Academy values do: no read offers one before the settlements of #4952, so until then the doctor reads ignore it and the page drops it.
- **`count`**, every list but events (their length: «What a page supplies»). Absent = the first size. Below the first size it reads as the first size, above 1000 as 1000. At 1000 «Показать ещё» is gone and the count line still says how many matched, so the way on is to narrow the list.
- **Other keys** of the page (`tab`, `view`, `tense`) pass through untouched.
- **History.** Facet, reset and «Показать ещё» are `push`; the search text is `replace`; both without scrolling. «Показать ещё» and the reset are real links, so they work before hydration. The router writes a step when the answer is drawn, so changes that follow each other before the answer arrives share one step: «назад» returns to the list that was last on the screen. A search text that supersedes a pushed change keeps that step and is pushed with it.
- **Canonical.** The page names its address without the list keys: a catalogue in `alternates.canonical`, the events pages in the `<link rel="canonical">` of their frame.

## Read contract

`packages/schemas/src/listing/`: `createPublicListContract({ item, facets, first })` returns the query schema, the answer schema and the URL codec, so a list cannot have three descriptions of one facet.

| Query     | Rule                                                                              |
| --------- | --------------------------------------------------------------------------------- |
| `q`       | NFKC, then trimmed, then at most 160 characters; empty = absent                   |
| `<facet>` | an array of slugs (or of the closed set), repeated keys; a malformed one is `400` |
| `limit`   | 1–1000, the visible extent; default = the list's first size; not on events reads  |

Answer: `{ data: Item[], total: number, listTotal: number, facets: Record<key, { value, label, count }[]> }`.

- `total` counts the matches, `count` of an option the matches under the **other** facets and the search, as in 014-design §9. The interface does not print the option counts: neither the approved canvas nor the shipped events filter does.
- `listTotal` counts all public records of the list under the page's fixed filters, before the search and the facets. It tells an empty list from a search without a match (States). For events the fixed filters are the content set and the tense.
- The base of the options is the whole list under the page's fixed filters. An option whose count is 0 stays (EARS-4).
- The 500-option limit is a guard, not a feature: no facet is near it. A facet that reaches it gets a search of its options on the server through the paging props the design-system `Combobox` already has (`onSearchChange`, `hasMore`, `onLoadMore`); it is built then, not now.
- A read of 1000 records must not run one query per record: photos, first projects and covers are resolved for the whole set.

Existing reads:

- **`GET /v1/public/experts`** — the cursor envelope is replaced. Its only consumer in the repository is the Academy home block (`apps/portal/app/academy-home-counts.ts`), which asks for `limit=7` and reads `data`; both stay valid. `firstProject` stays the first project of the expert; under the facet `project` it is the first of the **picked** ones, so the card names a project the visitor chose (PRD 031, «Filter by project»).
- **`GET /v1/public/projects`** — gains the contract. Four consumers read it without `limit` today. The catalogue page moves to the module. The «Первый проект» card of the application page takes `data[0]` (`readFirstProject` in `packages/applications/src/route/apply-route.tsx`, 033 EARS-21): it takes `limit=1`, and its strict answer schema changes with the contract. Two expect the whole catalogue: the home block (`onHome=true`, keeps its filter, takes `limit=3`) and the 029 hero, which counts the `running` projects in it. The hero takes that number from the `running` option of `facets.stage`.
- **`GET /v1/learning/schools/{slug}`** — unchanged, because the mobile app reads it too (023 EARS-25). The rows get their own read, `GET /v1/learning/schools/{slug}/courses`, without the courses of «Вы учитесь».
- **`GET /v1/me/events`** and **`GET /v1/storefront/doctor/me/events`** — gain `q` and `limit`, and `data`'s `total` and `listTotal` beside the shipped tab counts. Here a call without `limit` answers the whole tab, as today: the «Мои события» cut of the events page and the specialty feed read the same path, and so may the mobile app. Only the «Мои события» page sends `limit`.
- **Events reads** — the Academy reads of the feed and the month (`GET /v1/public/events`), of the month counts (`/month-counts`) and of the live strip (`/live`) gain `q`, matched against the title; the doctor live read takes it already. `from`, `to` and the other horizon fields stay as their extension of the contract. The mobile app reads the same doctor feed, so `total` and the option names `value` / `label` are added beside the shipped `totalCount`, `slug` / `title`. The panel tells no empty list from a search without a match (States), so these reads answer no `listTotal`.
- **Admin reads** are untouched.

## Text search

One helper in `apps/api/src/common/`: given the columns and `q`, it returns one SQL condition.

1. `q`: NFKC, lower case, «ё» → «е», split by spaces; the first 20 words are used, so a pasted title works and one request cannot ask for 80 conditions per count.
2. The searched text: the columns joined by a space, lower case, «ё» → «е».
3. Every word must occur in it (`LIKE '%word%'`), with `\`, `%` and `_` escaped.

It replaces the private `ilike` of each public read as that read moves. The admin repositories keep their own `escapeLike`.

No index is added. Five lists hold tens to hundreds of rows, and a condition with a leading `%` reads them all. From about 5 000 rows in one list (an estimate, to be checked against the plan of the real query), a `pg_trgm` GIN index on the folded expression is added, as `settlements` and `med_organisations` already have.

## States

```mermaid
stateDiagram-v2
  [*] --> FirstLoad
  FirstLoad --> Shown: records
  FirstLoad --> NoRecords: listTotal = 0
  FirstLoad --> NoMatch: total = 0, listTotal > 0
  FirstLoad --> Failed: read failed
  Shown --> Busy: search, facet, reset, «Показать ещё»
  NoMatch --> Busy: a change or the reset
  Busy --> Shown
  Busy --> NoMatch: total = 0, listTotal > 0
  Busy --> NoRecords: listTotal = 0
  Busy --> Failed
  Failed --> Busy: «Повторить»
```

`NoRecords` and `NoMatch` are told apart by the answer, not by the URL: `listTotal = 0` is the page's empty state with no bar, whatever the URL carries; `total = 0` with `listTotal > 0` is no match, with the bar. The `side` events page keeps its panel and the empty states of 019 EARS-9 in both cases.

**Copy** follows the canvas: «Всего: N», «Найдено: N», «· показаны первые N», «Сбросить всё», «Показать ещё», «Эксперта «…» в каталоге нет», «Никого не нашли», «Не удалось загрузить экспертов», «Повторить». A page replaces a text only through `copy`: the school keeps «Показать ещё 10», events keep «Показать ещё N (осталось M)».

**Failed read.** As on the canvas, the `top` bar is not drawn: a facet has no options without the read, and the message with «Повторить» is the one thing to act on. Nothing is lost, because the URL keeps the state (EARS-8): a successful repeat draws the bar again with the typed text and the picks. The `side` events panel is a column of its own and stays, as `design-source/events-feed.dc.html` draws it and the page does today.

## Phone and accessibility

- `top`: below 640 px one column. Search and a single facet stand one under another (canvas). Two or more drawn facets go into the sheet.
- `side`: below 1024 px the sheet, as the events page does now; the events search stands inside the panel, where the doctor page has it today, and the Academy page gets it in the same place.
- The count line is `role="status"`. The list region carries `aria-busy` while a change is read.
- Focus after «Показать ещё»: the link keeps it. When the link disappears, focus goes to the first added card's link.

## Slices

Every slice deletes the private code it replaces, updates the registry row, turns the `list` value of its pages into `module` (D9), and carries its Playwright journey. The canvas of the page is redrawn in place and vendored before it.

| Slice | Delivers                                                                                                                                                                                                     | Deletes                                                                                                                                                                                                                                                                                       |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1    | `packages/listing` with the `top` bar and the `limit` extent, the contract, the text search, the read of experts with `q` and `project`; the page itself is 031                                              | the cursor paging of `listPublished` in `apps/api/src/taxonomy/experts.repository.ts`, `PublicExpertListQuerySchema`'s cursor; the combobox, chip and search fields inside `events-filter.tsx`; the URL binding and sheet inside `facet-panel.tsx`                                            |
| S2    | projects: `q`, `stage`, `output`, `limit`; closes REQ-138 for 030                                                                                                                                            | `ProjectsGrid` with its `useState` paging and `PROJECTS_PAGE_SIZE` in `apps/portal/app/projects/projects-catalog.tsx`                                                                                                                                                                         |
| S3    | the read of a school's courses and the rows on the module                                                                                                                                                    | the search, filter and paging state of `packages/learning/src/ui/school-course-list.tsx`; the file keeps «Вы учитесь» and the row                                                                                                                                                             |
| S4    | the `side` bar and the `horizon` extent of the module; events of both sites on its settings; per-value validation for them; the Academy search by event title in the feed, the month view and the live strip | `packages/design-system/src/blocks/events-filter.tsx` with its test and showcase entry, `packages/events-storefront/src/ui/facet-panel.tsx`, the generic half of `src/model/facets.ts` and `src/model/feed-url.ts`, the `ilike` pair in `apps/api/src/storefront/doctor-events.repository.ts` |
| S5    | «Мои события»: `q` and `limit` in each tab                                                                                                                                                                   | the unpaged rendering of `packages/events-storefront/src/ui/my-events-route.tsx`; the read itself stays, its other callers take the whole tab                                                                                                                                                 |

S4 is proven by the suites that exist: `events-listing-page*.test.tsx`, `facets.test.ts`, `feed-url.test.ts` and the events Playwright suites of both sites stay as they are, except the codec case named above and the Academy cases that list its filter fields. The Academy search is a difference visitors see, so the S4 PR carries the owner's GO on the running page.

The paged broadcasts of an expert's page (EARS-21) come with 031. The project page shows no broadcasts today (030 EARS-14); when it does, it takes the same part. The projects, past events and experts of a partner's page come with 032, which gives `PagedSection` and `readShownCount` a key per section, so that several sections of one page keep their own lengths.
