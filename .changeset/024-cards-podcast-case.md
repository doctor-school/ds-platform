---
"@ds/api": minor
"@ds/db": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": minor
"@ds/design-system": minor
"@ds/event-page": minor
"@ds/room": minor
"@ds/doctor": minor
"@ds/admin": minor
---

024 EARS-2 / EARS-4 / EARS-10 / EARS-11 / EARS-13 / EARS-16 / EARS-28 / EARS-31 (#4013): three step types of a lesson — `microlearning` (1…30 cards, each with an optional illustration), `clinical-case` (1…20 stages, each with an optional question) and `podcast` (one MP3 or M4A file of at most 100 MB), which may be the lesson's companion.

Server. `POST` / `PATCH /v1/admin/learning/steps` take the three payloads and `companion` (only a podcast, at most one per lesson); the ids of cards, stages and options are the server's. `PUT` / `DELETE /v1/admin/learning/steps/{id}/cards/{cardId}/image` store and release a card's illustration, and `PUT …/steps/{id}/media` takes a podcast's audio: each upload has its own size limit, is refused before its body is read when the step cannot take it, and names the file as the refused field. The doctor's facts gain `card-viewed`, `case-answered` (the first answer stands) and `case-end` (refused while a question has no answer), a podcast reports `position` as a video does, and every step read of a lesson with an unlocked companion carries `companion`. Every step read also carries `reader`, an opaque value of the person it was made for; a fact may send it back as the optional `reader` and is refused with `409 LEARNING_READER_CHANGED` when another person has signed in since. Publishing a lesson again keeps what a doctor had finished when a card or a question was added. The golden seed holds the course `golden-course-content-steps`.

The doctor reads a card at a time, walks a case a stage at a time and past a question only once the answer is stored, and starts the lesson's podcast from any of its steps: it plays on from step to step and stops when the doctor leaves the lesson. At the first report refused because another person has signed in or the session ended, the podcast and the step of any type stop and report nothing more, and one alert says which of the two happened and offers a reload; nothing is read for the new person before it, and the progress of the previous person is never counted for another. A video that starts pauses it; a podcast that starts pauses a Kinescope or Rutube video. `RecordingPlayer` gains `controlRef` with `pause()`, `@ds/room` `providerPauseCommand`, `@ds/design-system` the `icon-lg` size of `Button`.

Staff compose the three types on the admin lesson screen: they order cards and stages, upload an illustration or the audio with its progress shown, and take the podcast's length from the file. A refused save keeps what was typed, a refused audio file says that the step itself was saved, and a save over another window's change warns first.
