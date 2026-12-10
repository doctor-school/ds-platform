---
"@ds/api": minor
---

043 EARS-6 (#4363): `old-platform:import` takes a person whose key belongs to an existing DS Platform account — one the `users` mirror holds, or one the identity provider holds while the mirror missed it — through the same `AuthService.createPasswordlessAccount` path: the account keeps every non-empty value, its role, its e-mail verification and its consent rows; the callback writes the person's `old_platform_people` row or updates it (empty old ids and source date filled, `last_imported_at` moved, `first_imported_at` kept) and runs the fill-only-empty field writers (`field-writers.ts`; none registered yet). `report.updated` / `report.unchanged` count them; the dry run counts the same decisions from the mirror and writes nothing.
