---
"@ds/api": minor
"@ds/db": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": minor
"@ds/doctor": minor
"@ds/admin": minor
---

023 EARS-1, EARS-5, EARS-10, EARS-11, EARS-13 (#4755): a course can lead to no document. The document kind gains `none` («Без документа» in the admin course form; the default stays `certificate`; migration 0094 only adds the enum value). For such a course the course card, the course header, the rules summary, the path and its outline name no certificate, НМО or document; the path read answers `document: null`. Courses of the two existing kinds read and render as before.
