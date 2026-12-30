---
"@ds/portal": minor
"@ds/doctor": minor
"@ds/login": patch
"@ds/events-storefront": minor
"@ds/event-page": minor
"@ds/room-page": patch
"@ds/auth-flow": patch
"@ds/learning": patch
"@ds/design-system": minor
---

004 EARS-12, EARS-24 (#2547): an in-person event with a city shows its start in the time of that city, the same for every viewer, with a label that counts from Moscow («10:00 МСК+7»), and stands under the date of that city: on the event page, the card, the feed, the month, the day agenda, «Идёт сейчас», «Мои события», the expert and partner pages, the sign-in card and the room. The card and the page name the city. Without a city it stays in МСК. A day lists live events first and then goes by the time shown. A month cell always leaves room for the first letters of the title. A `Combobox` option can carry `keywords` it is found by and does not show; a word typed in full puts its option first.
