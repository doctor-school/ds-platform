---
"@ds/design-system": major
"@ds/events-storefront": minor
"@ds/doctor": patch
"@ds/portal": patch
---

019 EARS-2 (#4803): in-person, online and hybrid events read apart on every event surface by an icon and a word.

- `@ds/design-system`: new `EventFormatMark` (`plate` and `row` looks, muted for past and cancelled) and `EventFormatCalendarIcon`. `WebinarCard` takes `format` + `formatLabel` and renders the mark under the time, the `city` inside it; the kind kicker carries `kindLabel` alone, and the `venueLabel` prop and the separate city chip are removed. `MonthGridPill` takes `format` + `formatLabel` (an icon before the time, the word for screen readers), the month legend takes `offline` / `hybrid` labels, and `DayAgendaRow` takes `formatMark`.
- `@ds/events-storefront`: one format vocabulary — «Онлайн» / «Очно» / «Очно и онлайн» — for the card, the agenda and «Мои события» rows, the month grid and legend and the «Формат» filter; the city hint reads «Только для очных событий».
