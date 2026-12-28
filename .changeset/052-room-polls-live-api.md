---
"@ds/schemas": minor
"@ds/api": minor
"@ds/api-client": minor
---

052 EARS-9 and EARS-10 (#5027), server part: the results of a poll build up in the broadcast room. After votes come in, `poll-results` goes to the room channel without history, at most once a second per event and with the last vote always counted; the number of voters is in it only while the event shows its number of participants. The heartbeat answer carries `pollVersion`, which every opening and closing moves and a vote does not. The poll a viewer gets says what closed it (`closedBy`). Polls stay switched off in production.
