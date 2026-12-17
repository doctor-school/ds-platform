---
"@ds/portal": minor
"@ds/design-system": minor
"@ds/events-storefront": minor
"@ds/listing": minor
"@ds/api": patch
"@ds/showcase": patch
---

031 EARS-1…EARS-8, EARS-10, EARS-15 (#4827): the Academy has a page for every published expert at `/experts/{slug}`. It shows the person in the header, their broadcasts on both sites as running, upcoming and past ones with «Показать ещё», and their projects with the role in each. A section without content is absent; one that could not be read says so and offers «Повторить». The expert cards of the Academy home and the speaker names on the Academy event pages lead to it; an unknown, draft or retired expert answers the site's 404. doctor.school has no such page and its speaker names stay plain.

New in the packages: `href` of `ExpertCard`, `ExpertHero`, `ExpertSection`, `ExpertSectionSkeleton` and `ExpertProjects` in `@ds/design-system/blocks`; `@ds/events-storefront/expert-broadcasts`, with `BlockFailed` and `RecoveredBlock` in `./block`; `ListFailed` of `@ds/listing` with an own `retry`; `singleTabStop` of `WebinarCard`.
