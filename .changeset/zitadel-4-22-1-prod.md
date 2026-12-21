---
---

Pin unmodified Zitadel core and hosted Login 4.22.1 together in production. Its recovery
restores the state before the upgrade into a new database of the same cluster instead of
a new Postgres instance. A release now starts the IdP core alone and waits until it is
healthy before it migrates and replaces the app, so the storefronts serve meanwhile.

This empty-package release record covers unversioned infrastructure; it bumps no
workspace package.
