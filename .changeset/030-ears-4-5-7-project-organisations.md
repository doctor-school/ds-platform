---
"@ds/api": major
"@ds/schemas": major
"@ds/api-client": minor
"@ds/admin": minor
---

030 EARS-4/5/7 (#3504): BREAKING — a project↔organisation link create now requires `roleId`. A link now carries the role the organisation plays in the project and an optional note. `POST /v1/admin/project-partners` requires `roleId` (one of the organisation's active 032 roles — otherwise 400 `VALIDATION_FAILED` on `roleId`) and takes `note` (trimmed, up to 160 characters); `PATCH` re-roles a link and edits or clears its note; the admin detail carries `roleId`, `roleTitle` and `note`. New `GET` / `PUT /v1/admin/projects/order` («Порядок показа»): every non-retired project in display order with the order's ETag; a save stores the whole order in one write under `If-Match` (stale → 412 `PRECONDITION_FAILED`), and a created or restored project goes last. Admin: the project's «Организации» tab adds and edits a link through one dialog (organisation, its role, a note, the «Инвестор проекта» mark) with every refusal on its field, and the new «Порядок показа» screen, reached from the project list, moves projects up and down and saves the whole order, refusing a stale save with «Обновить».
