---
"@ds/room": minor
"@ds/room-page": patch
"@ds/doctor": minor
"@ds/portal": minor
---

006 EARS-25 (#5236): when staff change the stream during a broadcast, every open room of both storefronts replaces its player by itself, without a page reload. The new player asks its provider to start playing at once. A room that missed the message follows with its next heartbeat, a hidden tab when it becomes visible. The same config saved again does not restart a playing video.
