---
"@ds/api": patch
---

#5290: `presence:export` gives its whole JSON through a pipe, whatever its size, and exits with 0 only after that; a reader that closes early gives 1. Its stdout holds the JSON alone: the logs of the api and the number of doctors go to stderr.
