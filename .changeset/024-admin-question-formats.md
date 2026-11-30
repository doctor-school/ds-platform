---
"@ds/learning": minor
"@ds/admin": minor
"@ds/db": patch
---

024 EARS-28 / EARS-32 / EARS-4 (#4272): the admin test editor authors every question format. Per question, staff pick the format («Один верный ответ», «Несколько верных ответов», «Верно или неверно», «Расставить по порядку», «Сопоставить пары», «Выбор по картинке») and fill an optional context line, the text, an optional explanation and the format's own fields; the API's field errors show on their fields in words. An existing test is edited in place («Изменить вопросы»), and a saved image-choice question takes its image with alt text from the step row, showing «нужна картинка» until then. Until the doctor storefront renders the new formats, publishing a lesson whose test holds a format other than `choice` is refused with `409 PUBLISH_REQUIREMENTS_NOT_MET`, naming each such question («формат пока не показывается врачам»). The golden seed no longer writes learning status rows for a draft lesson.
