---
"@ds/admin": minor
"@ds/design-system": minor
---

051 (#4979): the admin section «Что умеет платформа», open to every staff role. A colleague searches the questions in their own words, narrows them by status, place and topic, and opens the answer in its row; the address keeps the whole view, and a question without an answer is copied for the team chat. The browser receives the records without their sources.

`DisclosureSummary` takes `variant="text"`, a line of text that opens its content under it. `DataTable` takes `rowAlign="first-line"` for a record that opens inside its row, and an inert record title is now a block element. The search and text fields of `FilterBar` no longer lose typed letters in a list that trims its query or shows it late, and an outside change (a removed chip, «Сбросить всё») cancels a text whose pause has not ended.
