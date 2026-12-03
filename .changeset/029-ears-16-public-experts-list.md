---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
---

029 EARS-16: `GET /v1/public/experts` — a public, no-auth cursor page (`limit` default 12, at most 48) of the published experts of the 012 registry, earliest `first_published_at` first with the slug tie-break; each item is exactly the 012 public expert summary (id, slug, name, role, credentials, affiliation, a read-time signed `photoUrl` or null) plus `initials` and `firstProject` — the first item of the reverse read `GET /v1/public/experts/{slug}/projects`, read for the whole page in one batched query. Drafts, retired and content-removed experts, storage keys and admin fields never appear.
