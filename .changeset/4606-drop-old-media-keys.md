---
"@ds/api": patch
"@ds/db": patch
---

#4606 (ADR-0016 design §2.21): migration 0113 drops `experts.photo_ref`, `organisations.logo_ref` and `projects.cover_ref` with the triggers that kept them equal to the `files` links. It refuses to run while a key has no matching link. `files.size_bytes` and `files.checksum` stay nullable: both are empty only for a file whose object was already lost when its row was made. The hourly pass that filled them is removed. No API response changes.
