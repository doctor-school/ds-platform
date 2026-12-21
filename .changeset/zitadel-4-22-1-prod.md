---
---

Pin unmodified Zitadel core and hosted Login 4.22.1 together in production, let the box
hold an optional session cookie secret for that Login, and restore the state before the
upgrade into a new database of the same cluster instead of a new Postgres instance.

This empty-package release record covers unversioned infrastructure; it bumps no
workspace package.
