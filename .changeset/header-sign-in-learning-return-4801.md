---
"@ds/schemas": patch
"@ds/auth-flow": patch
"@ds/storefront-shell": patch
"@ds/doctor": patch
"@ds/portal": patch
---

On the doctor storefront the header «Войти / Регистрация» brings the visitor back
to the course, step or school page they were on (#4801), after a sign-in and after
«Создать аккаунт». Only the page's path is carried, so no interest in a school is
recorded. Event pages, home, feeds, the room and the Academy behave as before.
