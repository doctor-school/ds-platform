# `addresses` — the region and settlement reference book's read

Spec: ADR-0016 design §2.15 (`apps/docs/content/adr/0016-core-domain-model-design-en.md`), #4603.

## What it owns

- `GET /v1/public/settlements/search?q=…&limit=…` — the type-ahead read the
  settlement pickers (profile, congress sign-up, event venue) call: settlements
  by word prefix and by similar spelling (pg_trgm, our own tables, no external
  service), each with its region. Retired settlements are not offered. Public:
  the book is open GAR data and a guest form needs it.
- Its limit (#4790), shared with the medical organisation search: 3000 requests
  per address per 15 minutes, and at most 4 searches hold a database connection
  at once, 40 more wait, the rest get `429` (`../reference-book/search-slots.ts`).

## What it does not own

- The tables `regions` / `settlements` (`packages/db/src/schema/addresses.ts`)
  and their only writer, the GAR loader (`packages/db/src/seed/gar/`,
  `pnpm gar:load <extracted-gar-dir>`). No API path writes the book.
- Matching old-platform city strings to settlements (`value_crosswalk`, #4490)
  and any picker UI (#4356, #4593).
