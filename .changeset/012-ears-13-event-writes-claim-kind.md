---
"@ds/api": patch
---

012 EARS-13 (#4734): an event saved with a kind while that kind is being retired is no longer missing from the confirmed preview. An event create, an archival create, a copy and an edit that changes the kind now claim the kind, so the overlapping confirmation answers 412 `LIFECYCLE_IMPACT_STALE`, or the event write that waited behind the retire is refused. 012 EARS-5 (#4737): publishing an expert now locks the expert before its events, so it no longer deadlocks with an edit of the expert's link to the same event, which could end that edit with a 500.
