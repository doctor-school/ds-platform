---
"@ds/db": major
"@ds/schemas": major
"@ds/api": major
"@ds/admin": patch
---

007 / 020 EARS-17 (#4609): the code no longer knows the free-text partner of an event; an event's partners are its organisation links. Migration 0104 changes nothing in the database: the `events.partner_ref` column stays, unread, until its own later migration, so the previous release keeps running. The copy form in the admin names partners among the things a copy carries.

**Breaking:**

- `@ds/db`: `events.partnerRef` is removed from the table definition.
- `@ds/schemas`: `partnerRef` is removed from `CreateEventRequestSchema`, `UpdateEventRequestSchema` and `EventAdminDetailSchema`. A request that still carries the key is accepted and the key is ignored.
- `@ds/api`: the admin event reads no longer return `partnerRef`.
