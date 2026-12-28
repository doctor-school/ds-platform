---
"@ds/api": patch
---

The api stops on SIGTERM at once and without losing a request: it finishes the requests in flight while the database is still open, answers one that arrives while it is closing, and closes its Redis connections, which kept the stopped process alive until it was killed.
