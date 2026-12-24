---
"@ds/doctor": minor
"@ds/portal": patch
"@ds/api": minor
"@ds/events-storefront": minor
"@ds/learning": minor
"@ds/design-system": minor
"@ds/showcase": patch
---

031 EARS-5, EARS-7, EARS-9, EARS-16, EARS-20 (#3614): the expert page opens on doctor.school at `/experts/{slug}`. It is the page of the Academy, moved to `@ds/events-storefront/expert-page` and served by both sites from a host config; the Academy page looks and works as before. On doctor.school the names of an event's speakers, of a course author in the course header and in «Автор курса», and of a school's leading expert lead to it. There a broadcast for doctors opens on doctor.school, a broadcast for experts and a project on the Academy. The site has no experts catalogue, so `/experts` answers 404 and the page has no breadcrumb and no closing block.

`GET /v1/storefront/doctor/events/{idOrSlug}` fills `links.speakerPages`, empty before, with the address of the expert page of each speaker. In `@ds/design-system/blocks`, `ExpertProjects` requires `projectPage`, the base of the project pages.
