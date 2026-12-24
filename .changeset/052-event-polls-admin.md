---
"@ds/db": minor
"@ds/schemas": minor
"@ds/api": minor
"@ds/api-client": minor
"@ds/admin": minor
---

052 EARS-1 to EARS-4, EARS-12 and EARS-13 (#5025): polls of a live event, prepared and run by staff. Migration 0112 adds `event_polls`, `event_poll_options`, `event_poll_votes` and `event_poll_vote_options`. New `/v1/admin/events/{id}/polls` endpoints for a platform admin and a broadcast director create, change, delete, open and close a poll; one poll is open at a time, and it closes by hand, at its deadline or with the broadcast. Copying an event copies its polls as drafts. The event card in the admin gains the «Опросы» tab with the drafts, the time left and the results, read again every 3 seconds while a poll is open. Polls are off until `ROOM_POLLS_ENABLED=true`: the tab is then absent and no poll can be opened.
