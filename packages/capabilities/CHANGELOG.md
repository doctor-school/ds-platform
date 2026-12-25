# @ds/capabilities

## 0.1.1

### Patch Changes

- [#5037](https://github.com/doctor-school/ds-platform/pull/5037) [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-19, EARS-20…EARS-23, EARS-25, EARS-27, EARS-29, EARS-32 ([#5007](https://github.com/doctor-school/ds-platform/issues/5007)): the Academy has a catalogue of all partners that may be shown at `/partners`, with a search by name, the facet «Роль», 24 cards at a time and «Стать инвестором» after the list. A card holds the logo or two letters, the name, the roles, the description and the number of projects; a signed-in visitor also sees the number of events, and an answer to a guest holds no word of them. «Партнёры» stands in the menu and the footer of the Academy, and a partner page leads to the catalogue by its breadcrumb and by «Все партнёры».

  In `@ds/design-system/blocks`: `OrganisationCard`, `OrganisationCardSkeleton`, `organisationCounts`, and `catalogHref` of `OrganisationHero`.

- [#5083](https://github.com/doctor-school/ds-platform/pull/5083) [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-34 ([#5009](https://github.com/doctor-school/ds-platform/issues/5009)): on the Academy the name of a partner in the plate of the event page, which only a signed-in visitor sees, is a link to its partner page. An organization hidden from the partners catalogue has no page and stays plain text, and so does every name on doctor.school. The look of the plate at rest does not change.

  `EventPageHostConfig` has the required `partnerPages`: whether the host serves the partner pages. `Link` of `@ds/design-system` has the tone `name`: page ink at rest, the action colour on hover.
