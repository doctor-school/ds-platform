# `@ds/listing`: the list module

One module draws every public list of both sites: the search, the facets, the
removable chips, the count line, «Показать ещё» and the list states. All state is
in the URL. Spec: `apps/docs/content/specs/features/050-list-module/`. Registry
row: «List module» in
`apps/docs/content/specs/product/two-site-ia/capability-ownership.md`.

## How a page mounts it

1. Describe the list once with `createPublicListContract({ item, facets, first })`
   from `@ds/schemas`. The read, the answer and the URL state come from it
   (`PUBLIC_EXPERT_LIST` is the first one).
2. In the server page call `readPublicList(contract, settings, raw, url)` from
   `@ds/listing/server`, and take `alternates.canonical` from `listMetadata`.
3. Render `PublicList` with the answer, the page's `ListSettings` and its own
   empty state. `ListSkeleton` draws the first load from the same settings.
   A card that leads to its own page opens it through the router's link: after a
   full page load «назад» meets the skeleton and loses the place in the list.
4. Declare the page: `module` in the `list` column of its row in the «Route-file
   registry» of `capability-ownership.md`. `pnpm lint:route-mount` fails a page
   that declares nothing.

The experts catalogue `apps/portal/app/experts/(catalog)/page.tsx` is the first
page built this way.

`ListSettings` holds functions (`renderItem`, `copy.noMatch`), so `PublicList` is
rendered by the server page and the settings module carries no `"use client"`.

A section that only pages its records mounts `PagedSection` and reads its length
with `readShownCount`; it has no bar. On a page with several such sections both
take the section's `name`, the URL key of its own length. When such a section cannot be read it shows
`ListFailed` with its own `retry`; without one «Повторить» reads the page again and
`PublicList` then hands focus to the bar of the list it brought.

## Entry points

| Import               | Holds                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------- |
| `@ds/listing`        | `PublicList`, `ListSkeleton`, `PagedSection`, `ListFailed`, `FilterSheet`, `useListNavigation`, model |
| `@ds/listing/model`  | pure rules: the URL of a change, applied facets, the count line; no React, no router                  |
| `@ds/listing/server` | `readPublicList`, `listMetadata`, `readShownCount`                                                    |

It imports `@ds/schemas` and `@ds/design-system` only. The fields themselves are
`@ds/design-system/facet-fields`, shared with `EventsFilter` until #4822 moves the
events pages onto these settings together with the `side` bar and the horizon
length.
