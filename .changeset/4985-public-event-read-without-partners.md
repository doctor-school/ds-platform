---
"@ds/api": major
"@ds/schemas": major
"@ds/api-client": major
---

020 EARS-17 / 004 EARS-1 (#4985): the public event reads of both storefronts no longer carry the `partners` field, which had answered an empty list since the names moved to the authenticated `GET /v1/events/:idOrSlug/partners`. That read and the partners plate are unchanged.

**Breaking:** the response field `partners` is removed from `GET /v1/public/events/:idOrSlug` and `GET /v1/storefront/doctor/events/:idOrSlug`, from the schemas `PublicEventPageSchema` and `EventPageViewSchema`, and from the generated client types. A consumer built against the previous schema rejects the new answer as incomplete.
