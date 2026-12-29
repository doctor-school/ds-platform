---
"@ds/api": minor
"@ds/schemas": minor
"@ds/admin": minor
---

007 EARS-25 (#1719, #1720): saving an event and its stream config requires the `If-Match` of the version it was read at — 428 without it, 412 when it is unusable or outdated, the 409 of the state first — so one administrator's save never silently replaces another's, and a refused save leaves no uploaded programme file behind. The admin forms send the version they were rendered from, say in Russian that nothing was saved, keep the input and offer the current data; an event whose state allows no edit shows its data read-only with the reason. `@ds/schemas` exports `isEventEditable` and `isStreamConfigurable`.

012 EARS-7 (#1978): a refused expert link keeps the dialog, the role and the position; a taken position is said at its field.
