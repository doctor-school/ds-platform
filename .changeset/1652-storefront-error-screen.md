---
"@ds/storefront-shell": minor
"@ds/portal": minor
"@ds/doctor": minor
"@ds/e2e": patch
---

#1652: a page of the Academy or of the doctor storefront that fails on the server shows the failed-page state of the platform's one error page («Нам самим нужна минута на осмотр» or «Сервер взял больничный», one of the two at random, with «Повторить» and «На главную») instead of the stock Next.js screen: inside the header and footer where they are alive, alone on the page in the live room and when the layout itself fails. The retry reads the server data again; the page is not indexed.
