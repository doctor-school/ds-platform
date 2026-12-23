---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
---

020 EARS-17 / 004 EARS-1 (#4985): the public event reads of both storefronts no longer carry the `partners` field, which had answered an empty list since the names moved to the authenticated `GET /v1/events/:idOrSlug/partners`. That read and the partners plate are unchanged.
