---
---

Pin unmodified Zitadel core and hosted Login 4.22.1 together in production. Its recovery
restores the state before the upgrade into a new database of the same cluster instead of
a new Postgres instance. A release now starts the IdP core alone and waits until it is
healthy before it converges the IdP, migrates and replaces the app. During that wait the
app containers keep running and people who are signed in keep working, but signed-out
visitors get a gateway error on their first page load, sign-in, registration and code
delivery are down, and admin changes that ask the IdP answer 503.

This empty-package release record covers unversioned infrastructure; it bumps no
workspace package.
