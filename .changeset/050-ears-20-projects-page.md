---
"@ds/portal": minor
"@ds/design-system": minor
"@ds/listing": patch
---

050 EARS-20, EARS-17, EARS-18, 030 EARS-10 (#4824): the Academy projects catalogue `/projects` stands on the list module: search by title and description, the facets «Стадия» and «Результат», the number of projects, «Показать ещё» by 12 and the state in the address. A failed read is told by the plate of the module. The project card of `FeedCard` takes the router's link as `linkComponent` for both of its links, so «назад» returns to the same place in the list. The three catalogues of the Academy share one `CardLink`. A card of the list module is never wider than its column: a long line without a break in it is cut by the card's own rule.
