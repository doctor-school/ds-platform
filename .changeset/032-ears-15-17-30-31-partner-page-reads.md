---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/db": patch
---

032 EARS-15, 16, 17, 29, 30, 31 (#5006): the reads of the Academy partner page. For anyone, `GET /v1/public/organisations/{slug}` answers one public organisation with its roles and description, `…/projects` its public projects and `…/experts` the experts of those projects. For a signed-in visitor only, `GET /v1/organisations/{slug}/events` answers its events of both sites as running, upcoming and past ones, and `GET /v1/organisations/{slug}/experts` the experts of its projects and events together. All five answer the same `404` for an unknown, draft, retired, name-hidden or catalogue-hidden organisation. The golden seed holds a partner for each state of the page.
