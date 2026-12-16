---
"@ds/api": minor
"@ds/admin": minor
"@ds/schemas": minor
"@ds/db": minor
"@ds/learning": patch
---

012 EARS-13/14 (#1295, #1296, #1977): an expert is withdrawn and restored through the lifecycle-impact preview. New `GET /v1/admin/experts/:id/lifecycle-impact` and `POST /v1/admin/experts/:id/retire|restore` (If-Match + `Lifecycle-Impact-Token`; a moved world answers 412 `LIFECYCLE_IMPACT_STALE`). The sole curator of a published project is refused with 409 `PUBLISHED_PROJECT_REQUIRES_CURATOR` naming the projects; a content-removed expert is never restored. The preview gets the row kinds `material` and `lesson` and lists a project only when it has a public page. A new project link and a curator handover on a draft project refuse a retired expert. In a lesson's interactive series an expert who is not published, a restored draft included, reads without name and photo; a series write and a lesson publish claim the experts they name. In the admin, the expert «Публикация» tab offers «Снять с публикации» / «Вернуть». The shared confirmation dialog now asserts the version its preview was read at, so a record edited in another tab no longer refuses every later confirm. A preview the api refuses (a 4xx) is never retried: the dialog closes with that refusal and the page re-reads the record, so the status and the offered action are the server's, while an unsaved edit stays. The expert preview lists event links last.
