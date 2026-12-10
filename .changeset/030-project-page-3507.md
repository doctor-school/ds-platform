---
"@ds/design-system": minor
"@ds/portal": minor
---

030 EARS-14, 15, 16, 20, 21 (#3507): the Academy project page `/projects/{slug}`, built from `design-source/academy-project.dc.html`. New server-safe blocks `ProjectHero`, `ProjectResults`, `ProjectOrganisations`, `ProjectEntry` in `@ds/design-system/blocks`; the «Результаты» block reads on its own with loading / error + «Повторить» states; an unknown or non-public slug answers the Academy not-found page with a 404 (the catalog page and its loading state move into the `(catalog)` route group so they no longer wrap the project page).
