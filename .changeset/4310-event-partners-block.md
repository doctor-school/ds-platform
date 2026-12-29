---
"@ds/design-system": minor
"@ds/event-page": minor
"@ds/portal": minor
"@ds/doctor": minor
"@ds/admin": patch
"@ds/capabilities": patch
---

020 EARS-17 (#4310): on both storefronts a signed-in user sees the «Партнёры» block with the partners' logos at the end of the event page, in place of the text plate; a partner without a logo, or whose logo does not load, is shown by name. On the Academy a tile leads to the partner page where there is one. The admin hint of «Копировать» says that a copy keeps the partners.

`@ds/design-system` gains `EventPartnersSection`; `EventSectionHeading` takes `headingId` and is then the section's `h2`. The `name` tone of `Link`, which only the plate used, is gone.
