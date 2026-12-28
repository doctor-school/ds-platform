---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
---

032 EARS-9/10 (#3495): `GET /v1/admin/organisations` takes `roleId`. `GET /v1/admin/organisations/similar?title&websiteUrl&excludeId` names at most 10 retained organizations with the same title, case and outer spaces aside, or the same website host, a leading `www.` aside.
