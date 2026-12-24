---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/db": patch
---

032 EARS-21, 22, 26, 29, 32 (#5007): the reads of the Academy partners catalogue. For anyone, `GET /v1/public/organisations` lists the public organisations on the list contract of 050, with a search over the name, the facet «Роль» and the number of public projects on each card. For a signed-in visitor only, `GET /v1/organisations/event-counts` answers the number of events the page of each organisation of the catalogue shows. A draft, retired, name-hidden or catalogue-hidden organisation is in neither. The golden seed holds 62 organisations for the catalogue.
