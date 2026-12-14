---
"@ds/api": patch
---

012 EARS-13 (#4664): a link written while a project or direction is being retired no longer lands unseen. Event, organisation, expert, specialty and adjacency link writes, and an event copy, now claim the parent row, so the overlapping confirmation answers 412 `LIFECYCLE_IMPACT_STALE` or the write meets the retired parent. The direction lifecycle preview now also covers event-direction links: retiring a published direction lists its active links to public events, and a link added after the preview makes the confirmation stale. Retiring a draft direction or restoring a retired one lists no affected row, because nothing public changes.
