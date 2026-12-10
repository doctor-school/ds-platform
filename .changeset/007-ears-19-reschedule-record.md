---
"@ds/api": minor
"@ds/admin": minor
---

007 EARS-19 (#4429): a start change committed by `UpdateEvent` is recorded in the same transaction — one `event.rescheduled` audit row with the previous and the new instant on a `published` event, one `event.date_corrected` row on a `live` / `ended` event, nothing on a `draft` or when the start equals the stored one (so a retried edit records nothing twice). The reschedule letter to registrants is EARS-20 (#4430).

The admin edit form states under the date field «Записавшимся придёт письмо о новой дате.» while the start of a published event differs from the stored one.
