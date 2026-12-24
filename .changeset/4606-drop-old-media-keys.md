---
"@ds/api": patch
"@ds/db": patch
---

#4606 (ADR-0016 design §2.21): migration 0112 drops `experts.photo_ref`, `organisations.logo_ref` and `projects.cover_ref` with the triggers that kept them equal to the `files` links, and makes `files.size_bytes` and `files.checksum` required. It refuses to run while a key has no matching link or a file has no size and checksum. The hourly pass that filled both is removed. No API response changes.
