---
"@ds/api": major
"@ds/admin": minor
---

012 EARS-13/14, 030 EARS-4/7 (#4656): a project is withdrawn and restored through the lifecycle-impact preview. New `GET /v1/admin/projects/:id/lifecycle-impact` and `POST /v1/admin/projects/:id/retire|restore` (If-Match + `Lifecycle-Impact-Token`; retire keeps every link and result, restore returns the same row as a draft). The project-organisation link's retire/restore now require the same preview token (428 without it, 412 `LIFECYCLE_IMPACT_STALE` on a moved world). In the admin, the project «Публикация» tab offers «Снять с публикации» / «Вернуть», and the «Организации» panel's «Снять связь» / «Вернуть связь» open the same confirmation listing the affected public rows.
