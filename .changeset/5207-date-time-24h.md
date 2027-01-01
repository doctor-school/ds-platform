---
"@ds/design-system": minor
"@ds/admin": minor
---

007 EARS-26, EARS-27 (#5207): the date-time fields of the admin («Начало», «Окончание» and the start of a copy) read and take «дд.мм.гггг чч:мм», 24 hours, in any browser language. The field takes no date and no time that do not exist: such a key, paste or drop changes nothing. An unfinished value is refused at the field and stays typed. New in `@ds/design-system`: `DateTimeInput` with `dateTimeProblem`; its calendar is the one of the browser and sets the day only.
