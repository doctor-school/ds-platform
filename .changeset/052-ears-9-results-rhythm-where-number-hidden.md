---
"@ds/api": patch
---

052 EARS-9 (#5128): in an event that hides its number of participants the live results of a poll no longer tell by their timing how many people voted. `poll-results` goes to the room every 5 seconds while a poll is open, whether votes came or not, and once more after a closing; a vote by itself sends nothing. An event that shows the number keeps the sending after votes, at most once a second. Polls stay switched off in production.
