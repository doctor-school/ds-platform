---
"@ds/api": minor
"@ds/schemas": minor
"@ds/design-system": minor
"@ds/events-storefront": minor
---

020 EARS-31 (#4437): a doctor's registration on an event cancelled from `published` stays in «Мои события» → «Предстоящие» while its start is ahead, marked «Отменено», and the «Предстоящие» count includes it; it never enters «Записи», and an event cancelled as a draft is in neither tab. The `MyEvents` tab predicate admits `state = 'cancelled' AND cancelled_from = 'published'` in the upcoming window, and `MyEventItem.state` gains `cancelled`. `WebinarCard` gains `cancelled` / `cancelledLabel`: the «Отменено» badge inside the time plate on every width, the struck time and the muted card, with every participation signal (live, CTA, sign-up count, registered marker, cost, seats, recording and venue-time lines) suppressed — the one cancelled look the public lists reuse (004 EARS-21).
