---
"@ds/api": minor
"@ds/schemas": minor
"@ds/listing": minor
"@ds/design-system": minor
"@ds/events-storefront": patch
"@ds/portal": patch
"@ds/doctor": patch
---

050 EARS-19 (#4821): `createPublicListContract` is the one contract of a public list — its read (`q`, facets, `limit`), its answer (`{ data, total, listTotal, facets }`) and its URL state. `GET /v1/public/experts` answers on it: search by name, the facet `project`, 24 experts by default and up to 1000; the cursor is gone. A bad value in a list link, the events pages' links included, is dropped alone instead of voiding the whole link.

050 EARS-1…18, EARS-21 (#4821): `@ds/listing` is the one list module of both sites: the bar with search and facets, the removable chips, the count line, «Показать ещё» and the list states, with the URL as the only state. The fields stand in `@ds/design-system/facet-fields`; the events filter is composed of the same fields and looks as before.
