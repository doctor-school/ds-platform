---
"@ds/db": minor
"@ds/schemas": minor
"@ds/api": minor
"@ds/admin": minor
---

030 EARS-21 (#3507): projects gain the optional free-text field «Кого ищет проект» (`projects.sought_expert`, migration 0085; trimmed, 1–120 characters, empty ⇒ `null`). The admin project form edits it, the admin project contract validates it, and `GET /v1/public/projects/{idOrSlug}` carries it as nullable `soughtExpert`.
