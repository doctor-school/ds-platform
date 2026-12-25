---
"@ds/api": patch
"@ds/db": minor
---

#4606 (ADR-0016 design §2.21): migration 0114 adds the kinds `event_photo` and `attachment` to `file_kind`. The operator command `old-platform:files` leaves no downloaded file out for want of a kind: a photo of an event's photo report becomes an `event_photo`, a file no known column holds an `attachment`, and `withoutKind` is gone from its report. A HEIC picture is stored as it is, as `image/heic`, and is never linked as the picture of a person, expert, organisation or project. No API response changes.
