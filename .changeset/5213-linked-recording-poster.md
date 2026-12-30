---
"@ds/schemas": minor
"@ds/api": minor
"@ds/admin": minor
---

014 EARS-20 (#5213): an editor sees the linked poster of a recording on the «Записи» tab and removes it with «Убрать постер». The admin read carries its signed address as `posterFileUrl`, and `PATCH /v1/admin/events/:id/recordings/:rid` takes `posterAction: "clear"`; an update without it keeps the linked file. `posterUrl` of the public read and the poster of the playback read take up to 2,048 characters, so a long signed address no longer drops the event card.
