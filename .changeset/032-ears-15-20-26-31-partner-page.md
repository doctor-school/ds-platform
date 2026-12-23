---
"@ds/portal": minor
"@ds/design-system": minor
"@ds/events-storefront": minor
"@ds/listing": minor
"@ds/showcase": patch
---

032 EARS-15…EARS-20, EARS-26…EARS-31 (#5006): the Academy has a page for every partner that may be shown, at `/partners/{slug}`: who the partner is, its projects, the experts of them and «Стать инвестором». A signed-in visitor also sees the partner's events and their experts; an answer to a guest holds nothing of them. Nothing links to the page until the catalogue of partners (#5007).

In the packages: `OrganisationHero`, `OrganisationMark`, `organisationMonogram` and the density `compact` of `ActionPlate` in `@ds/design-system/blocks`, where `ExpertSection` may have no line above its heading and `projectFeedCard` may leave the partner out; `@ds/events-storefront/organisation-events`; `name` of `PagedSection` in `@ds/listing`, so that several sections of one page keep their own lengths in the address.
