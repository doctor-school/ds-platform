---
"@ds/db": minor
"@ds/schemas": minor
"@ds/api": minor
"@ds/api-client": minor
"@ds/admin": minor
---

020 EARS-17 (#4609): an event's partners are organisations picked from «Организации», not typed text. Migration 0103 adds `event_organisations` (role, partnership level, note, one active primary per event), the `partnership_levels` reference book and `project_organisations.partnership_level_id`, and carries every name of `events.partner_ref` into a link: a published organisation with the same title is reused, otherwise one is created. New `/v1/admin/event-partners` endpoints and `GET /v1/admin/partnership-levels`; the event page in the admin gains the «Партнёры» tab in place of the free-text field, and copying an event carries its active partner links. The public event read fills `partners` from the links — one entry per organisation, the primary first — so a page that read «A, B» now reads «A · B».
