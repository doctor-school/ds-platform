---
"@ds/api": patch
---

#4606 (ADR-0016 design §2.21): the operator command `old-platform:files` puts the old platform's downloaded pictures and PDFs into object storage, once per distinct content, writes a `files` row for each and a crosswalk row for every address, and links the photos, logos and covers whose owner is in DS and has no picture. One failing media cleanup job no longer stops its batch, and the reclaim of abandoned uploads keeps its lease longer than its store calls.
