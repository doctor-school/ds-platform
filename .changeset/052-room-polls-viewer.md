---
"@ds/schemas": minor
"@ds/api": minor
"@ds/api-client": minor
---

052 EARS-5, EARS-6, EARS-8 and EARS-13 (#5026), server part: the poll of a viewer in the broadcast room. `GET /v1/events/{idOrSlug}/poll` answers the open poll or the one closed last, the caller's own vote and, after a vote or the closing, the results in percent. `POST /v1/events/{idOrSlug}/polls/{pollId}/vote` stores one final vote per account; a vote counts when the whole request arrived before the deadline. Both have the room's gate and a per-account limit of 60 reads and 30 votes a minute. Every opening and closing sends a `poll-state` message to the room channel. The number of voters is withheld while the event hides its number of participants.
