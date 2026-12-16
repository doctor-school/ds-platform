---
"@ds/api": minor
"@ds/schemas": minor
"@ds/events-storefront": patch
"@ds/portal": patch
---

050 EARS-19 (#4821): `createPublicListContract` is the one contract of a public list — its read (`q`, facets, `limit`), its answer (`{ data, total, listTotal, facets }`) and its URL state. `GET /v1/public/experts` answers on it: search by name, the facet `project`, 24 experts by default and up to 1000; the cursor is gone. A bad value in a list link, the events pages' links included, is dropped alone instead of voiding the whole link.
