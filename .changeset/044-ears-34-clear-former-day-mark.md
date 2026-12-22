---
"@ds/api": minor
"@ds/admin": minor
"@ds/schemas": minor
"@ds/api-client": minor
---

044 EARS-34 (#4880): staff can clear an attendance mark on a day the event no longer has. After an event is moved, the registrants list and the participant card show the marks that stand on its former days (`former: true`), and `PUT …/attendance/:day { present: false }` clears them; clearing the last standing mark withdraws the learning attendance facts. The participant card keeps a cleared former day in its history of marks. A mark still cannot be set on such a day (422 `CONGRESS_DAY_UNKNOWN`).
