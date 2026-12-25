---
"@ds/portal": minor
"@ds/doctor": patch
"@ds/event-page": minor
"@ds/design-system": minor
"@ds/capabilities": patch
---

032 EARS-34 (#5009): on the Academy the name of a partner in the plate of the event page, which only a signed-in visitor sees, is a link to its partner page. An organization hidden from the partners catalogue has no page and stays plain text, and so does every name on doctor.school. The look of the plate at rest does not change.

`EventPageHostConfig` has the required `partnerPages`: whether the host serves the partner pages. `Link` of `@ds/design-system` has the tone `name`: page ink at rest, the action colour on hover.
