---
"@ds/api": minor
---

ADR-0016 design §2.20 (#4604): the people level of the old-platform cleansing step — a pure, deterministic person matcher (exact keys: the same old id or e-mail; probable rules with named thresholds: phone + surname, full name + birth date, full name + settlement + specialty), the never-auto rules (a shared phone, a bare full name, two rows that both have an IdP subject, a pair into a live account on anything but a contact verified on it at the IdP, a group that would join a queued relation), per-field survivorship (confirmed > newer > more complete > source priority), and the merge itself: the merged person row is retired and one `merge_log` row written in one transaction; a merge with dependent rows, a retired or missing side refuses with no write; an undo restores the exact pre-merge state; `resolvePerson` follows active merges from the crosswalk to the live row. Queued pairs are returned, not persisted; the report carries counts only.
