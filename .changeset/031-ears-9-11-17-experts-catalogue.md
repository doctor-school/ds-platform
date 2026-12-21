---
"@ds/portal": minor
"@ds/design-system": minor
"@ds/listing": minor
"@ds/storefront-shell": minor
"@ds/showcase": patch
---

031 EARS-9, EARS-11…EARS-15, EARS-17 (#4828): the Academy has a catalogue of all published experts at `/experts`, with a search by name, the facet «Проект», 24 cards at a time and an invitation to join. The menu and the footer of the Academy have «Эксперты», the home has «Все N экспертов», and an expert's page has a breadcrumb and a closing block that lead to the catalogue.

In the packages: `ActionPlate`, `linkComponent` of `ExpertCard` and `catalogHref` of `ExpertHero` in `@ds/design-system/blocks`, the variant `footer-nav` of `Link`; `markCurrentSection` in the config of `@ds/storefront-shell`; a retried list of `@ds/listing` hands focus to its bar.
