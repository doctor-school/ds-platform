---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/design-system": minor
"@ds/events-storefront": minor
---

004 EARS-21 (#4435): an event cancelled after it was published keeps its slot on the date-ordered public lists of both storefronts — the Academy and doctor feeds, the month grid, dot grid and day agenda, and the project/direction event lists — marked «Отменено» with the shared `WebinarCard` cancelled look (badge inside the time plate, struck time, muted card, no participation signal). An event cancelled as a draft stays non-public. Cancelled events are excluded from the live and past sets, the home and specialty teasers and the yearly event counter. `UpcomingBroadcastCardState`, `MonthBroadcastEntryState` and `DoctorEventCardState` gain `cancelled`.
