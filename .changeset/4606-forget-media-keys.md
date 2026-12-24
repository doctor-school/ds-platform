---
"@ds/api": patch
"@ds/db": patch
---

#4606 (ADR-0016 design §2.21): the code no longer names `experts.photo_ref`, `organisations.logo_ref` and `projects.cover_ref`; a photo, logo or cover is read and written only through its `files` link. The columns stay until a later migration drops them; until then the triggers of migration 0111 keep key and link equal, whichever a write changes. Once an hour the API reads the objects of the `files` rows made from old keys and fills their size and SHA-256. No API response changes.
