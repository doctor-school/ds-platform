---
"@ds/learning": minor
"@ds/event-page": minor
"@ds/room": minor
---

024 EARS-39…41 (#4517): the doctor storefront plays an `interactive-series` step per `design-source/doctor-series.dc.html`. The intro plays in a 9:16 player inside the lesson step; at its end the choice opens over the paused frame with each option's expert photo, name and approach; a pick records `branch-chosen` and plays that branch only once the server answered it `recorded` or `duplicate` — a pick it cannot take keeps the choice open with «Не получилось. Попробуйте ещё раз.», a network error, 5xx or 429 retried after the reporter's backoff under the same event id — whose positions go out through the same reporter as the `video` step (now `usePositionReporter`) with the part's id. The closing screen shows «Шаг засчитан» or «Шаг пока не засчитан», each opinion's state and «Посмотреть другое мнение» / «Выбрать другое мнение»; a not-done series with a chosen branch short of its end reopens at the resume form «Продолжить с <mm:ss>», and a done series replays from the intro. «На весь экран» / «Свернуть» switch to the full-screen stage and back without re-mounting the player. `RecordingPlayer` gains `startSec` and a `portrait` aspect; `resolveEmbed` gains each provider's start parameter.
