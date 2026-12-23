---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/event-page": minor
---

020 EARS-17 / 004 EARS-1 (#4985): a guest never sees an event's partners. The public event reads of both storefronts answer `partners: []`; the names moved to the authenticated `GET /v1/events/:idOrSlug/partners` (role `doctor_guest`, which every doctor account carries; `no-store`, a guest is 401, a draft and an unknown event are one 404). The shared event page renders the partners plate from that read, so a guest gets no plate and a failed read costs only the plate.
