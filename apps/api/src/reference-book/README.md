# `reference-book` — the load cap of the public reference-book searches

Spec: ADR-0016 design §2.15, §2.16 (`apps/docs/content/adr/0016-core-domain-model-design-en.md`), #4790.

## What it owns

- `SearchSlots` — at most 4 searches hold a database connection at once, and
  always fewer than `DATABASE_POOL_MAX` when the pool has more than one; 40 more
  wait in process, without a connection. Per api process.
- `SearchQueueFullFilter` — beyond that: `429`, the rate limiter's message,
  `Retry-After`, `Cache-Control: no-store`.

## What it does not own

- The searches themselves (`../addresses/`, `../med-organisations/`).
- The per-address limit, 3000 requests per 15 minutes over both searches
  (`../auth/rate-limit/`, scope `reference-book:search`).
