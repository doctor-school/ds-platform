---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/db": patch
---

031 EARS-1, 3, 7 (#4827): the public reads of the Academy expert page. New `GET /v1/public/experts/{slug}` answers one published expert with the biography, and `GET /v1/public/experts/{slug}/broadcasts` every public broadcast the person takes part in, for both sites, as running, upcoming and past ones with the number of all past ones. The items of `GET /v1/public/experts/{slug}/projects` carry `outputs`. All three answer the same `404` for an unknown, draft, retired or removed expert. The golden seed holds an expert for each state of the page.
