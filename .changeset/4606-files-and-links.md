---
"@ds/api": minor
"@ds/db": minor
"@ds/learning": patch
---

#4606 (ADR-0016 design §2.21): the table `files` holds one row per stored photo, logo and cover, and `users`, `experts`, `organisations`, `projects` and `event_recordings` link to it. Migration 0110 makes the rows and links for the existing keys. An upload writes the file row with its size and SHA-256, the link and the old key; every read signs the URL from the link. A file two entities share is deleted only after its last link. No API response changes.
