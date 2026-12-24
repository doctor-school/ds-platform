---
"@ds/api": minor
"@ds/schemas": minor
---

032 EARS-24, 030 EARS-8, EARS-13 (#5008): the `investor` of an item of `GET /v1/public/projects` and every organization of `GET /v1/public/projects/{idOrSlug}` carry `slug`, the address of the partner page, or `null` when the organization is hidden from the partners catalogue and has no page.
