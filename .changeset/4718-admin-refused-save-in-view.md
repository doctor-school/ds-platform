---
"@ds/admin": patch
---

A refused save on an admin form (#4718) scrolls its reason into view and moves the focus to it, so the operator who pressed «Сохранить» at the bottom of a long form sees why nothing was saved. The same holds for a refusal the browser makes itself: an empty picker or a file of the wrong type.
