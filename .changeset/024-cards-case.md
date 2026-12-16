---
"@ds/api": minor
"@ds/db": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": minor
"@ds/event-page": minor
"@ds/room": minor
"@ds/doctor": minor
"@ds/admin": minor
---

024 EARS-2 / EARS-4 / EARS-10 / EARS-13 / EARS-16 / EARS-28 / EARS-31 (#4013): two step types of a lesson — `microlearning` (1…30 cards, each with an optional illustration) and `clinical-case` (1…20 stages, each with an optional question).

Server. `POST` / `PATCH /v1/admin/learning/steps` take the two payloads; the ids of cards, stages and options are the server's. `PUT` / `DELETE /v1/admin/learning/steps/{id}/cards/{cardId}/image` store and release a card's illustration: an upload is refused before its body is read when the step cannot take it, and names the file as the refused field. The doctor's facts gain `card-viewed`, `case-answered` (the first answer stands) and `case-end` (refused while a question has no answer). Every step read carries `reader`, an opaque value of the person it was made for; a fact may send it back as the optional `reader` and is refused with `409 LEARNING_READER_CHANGED` when another person has signed in since. Publishing a lesson again keeps what a doctor had finished when a card or a question was added. The golden seed holds the course `golden-course-content-steps`.

The doctor reads a card at a time, and walks a case a stage at a time and past a question only once the answer is stored. At the first report refused because another person has signed in or the session ended, the step of any type stops and reports nothing more, a playing Kinescope or Rutube video is paused, and one alert says which of the two happened and offers a reload; nothing is read for the new person before it, and the progress of the previous person is never counted for another. For that pause `RecordingPlayer` gains `controlRef` with `pause()` and `@ds/room` `providerPauseCommand`.

Staff compose the two types on the admin lesson screen: they order cards and stages and upload an illustration. A refused save keeps what was typed, and a save over another window's change warns first.
