---
"@ds/learning": minor
"@ds/schemas": minor
"@ds/api": minor
"@ds/api-client": minor
---

024 EARS-35…38, EARS-43 (#4517): the `interactive-series` element type on the API. A series step holds an intro, the choice (heading, prompt) and two to four options, each naming an expert of the 012 registry and an approach; part ids are the server's, and each part's video source and length are set through `PUT /v1/admin/learning/steps/{stepId}/parts/{partId}/source` (also on a published lesson). Publishing names each missing series item (sources, heading, prompt, an expert published with a photo, the approach), and removing an option of a published series or one a doctor holds progress on is refused `409 LEARNING_SERIES_OPTION_REMOVAL_REFUSED`. Doctors record `branch-chosen` and per-part `position` facts (`422 LEARNING_SERIES_PART_INVALID` for a foreign part, a chosen intro or an unchosen branch); the step counts once a chosen branch is watched to `viewed.video.percent`, and `GET /v1/me/learning/steps/{stepId}` returns every part, each option's expert name and signed photo and the per-part progress for the website and the app.
