---
"@ds/db": minor
"@ds/schemas": minor
"@ds/api": minor
"@ds/api-client": minor
"@ds/admin": minor
"@ds/portal": minor
---

030 EARS-12 / EARS-22 (#4564): projects gain the mark «Показывать на главной» (`projects.show_on_home boolean not null default true`, migration 0086 — every existing project and every new one starts marked). The admin project form sets and clears it under the project's `If-Match` version; `GET /v1/public/projects?onHome=true` returns only the marked public projects in catalog order and item shape (any other `onHome` value `400`); no public item carries the mark. The Academy home's «Что мы делаем» block now reads that selection, while the hero's projects count keeps reading the full catalog.
