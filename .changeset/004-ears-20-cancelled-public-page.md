---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/events-storefront": minor
"@ds/event-page": minor
---

004 EARS-20 (#4434): the public page of a `cancelled` event answers by the state it left. One cancelled from `draft` stays not-found on both hosts (`GET /v1/public/events/:idOrSlug`, `GET /v1/storefront/doctor/events/:idOrSlug`), indistinguishable from a non-existent event, and so do its speakers, projects and directions reads. One cancelled from `published` answers 200 with `state: "cancelled"` and `cancellation: { publicText, replacement }` — the replacement's slug, title and start only while the replacement is `published`, `live` or `ended` (007 EARS-23), so a hidden, archived, draft or cancelled replacement is not named; never the reason category or the left state. Every other page carries `cancellation: null`.

The event page's hero badge reads «Отменено» for a cancelled event; the full cancelled render (notice, public text, replacement) is 020 EARS-30.
