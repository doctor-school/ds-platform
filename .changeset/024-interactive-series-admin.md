---
"@ds/learning": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/admin": minor
---

024 EARS-42 (#4517): the lesson composition screen edits an `interactive-series` step. The new-step form takes the choice heading, the prompt line and two to four options, each with an expert picked through the 012 registry search (`GET /v1/admin/experts`) and its approach; a saved series shows each picked expert's name and photo from the registry record, edits, reorders, adds and removes options, sets the intro's and each branch's video source with its media length through the part-source endpoint, and previews the step with the doctor's own `SeriesBody` (recording no fact). A fifth option, a removal below two, a removal on a published lesson or of an option a doctor has played, and an addition on a published lesson are unavailable with their reason; a refused write and a refused publish name each series field in words. The admin step read gains `playedPartIds` (the series parts any doctor holds a fact on). The editor shows the published-lesson add refusal (`409 INVALID_TRANSITION`) as unavailable before the write. On a published lesson an option switched to an expert that is not publishable (unpublished, retired or without a photo) is refused with a field error naming that expert; the choice heading, the prompt line and every part's video source stay editable there.
