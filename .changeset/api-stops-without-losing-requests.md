---
"@ds/api": patch
---

The api stops on SIGTERM without losing a request: it finishes the requests in flight while the database is still open, answers one that arrives while it is closing, and closes its connections instead of waiting out their keep-alive timeout.
