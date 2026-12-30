---
"@ds/schemas": minor
"@ds/design-system": minor
"@ds/capabilities": patch
"@ds/portal": minor
"@ds/doctor": minor
"@ds/login": minor
---

004 EARS-12 (#5206): the zone label beside every event time counts from Moscow time — «МСК», «МСК+7», «МСК−1» (the minus sign U+2212), «МСК+2:30» — and replaces «GMT±N» on both storefronts, in the sign-in card and in the room. `formatEventTime` takes the difference between the shown zone and Moscow at the start of the event, so a zone with daylight saving can read differently in July and in January. Which zone an event is shown in does not change.
