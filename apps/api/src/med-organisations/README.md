# `med-organisations` — the medical organisation reference book's read

Spec: ADR-0016 design §2.16 (`apps/docs/content/adr/0016-core-domain-model-design-en.md`), #4605.

## What it owns

- `GET /v1/public/med-organisations/search?q=…&limit=…&settlementId=…&regionId=…`
  — the type-ahead read of medical organisations by the short or the full name:
  word prefix, then similar spelling of the short name (pg_trgm, our own
  table, no external service), each with its settlement and region. `settlementId` and `regionId`
  narrow it; an organisation whose settlement is unknown is found only without
  them. Retired organisations are not offered. Public: the book is the open
  FRMO register.
- Its limit (#4790), shared with the settlement search: 3000 requests per
  address per 15 minutes, and at most 4 searches hold a database connection at
  once, 40 more wait, the rest get `429` (`../reference-book/search-slots.ts`).

## What it does not own

- The table `med_organisations` (`packages/db/src/schema/med-organisations.ts`)
  and its only writer, the FRMO loader (`packages/db/src/seed/frmo/`,
  `pnpm frmo:load <csv>`). No API path writes the book.
- Matching old-platform workplace strings to organisations (#4607) and any
  picker UI.
