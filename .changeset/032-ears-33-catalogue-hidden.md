---
"@ds/api": minor
"@ds/schemas": minor
"@ds/db": minor
"@ds/admin": minor
---

032 EARS-33 (#5006): the organisation form of the admin has a third checkbox, «Скрыть из каталога партнёров», off by default. It is `catalogueHidden` in the create, update and detail contracts and `organisations.catalogue_hidden` in the database (additive migration `0109_5006_catalogue_hidden`, every existing organisation stays not hidden). The names of a hidden organisation on projects and events, and the partner count, do not change.
