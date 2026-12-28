---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": patch
"@ds/db": patch
---

032 EARS-4/6/7/8 (#3493): an organization is published, and stays published through an edit, only with an active role (`409 PUBLISH_REQUIREMENTS_NOT_MET` on `roleIds`). `GET /v1/admin/organisations/{id}/lifecycle-impact`, `POST …/retire` and `POST …/restore` take it off publication behind the signed preview, which lists every public page, project, course, lesson, material and event that names it, and return it to a draft. `POST /v1/admin/organisation-roles/{id}/retire` is refused with `409 ORGANISATION_ROLE_IN_USE` while a draft or published organization holds the role; `…/restore` makes it active again. A material, a course and a lesson step that name an organization now claim its row, so none slips past a retire being confirmed; a course and a step that already name a retired one stay editable and keep it.
