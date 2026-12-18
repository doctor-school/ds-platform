---
---

Run unmodified Zitadel core and hosted Login 4.22.1 together on the dev stand, in
CI and on stage. Give the Login its own session cookie secret there, and rewrite
the upgrade and recovery document for this version.

This empty-package release record covers unversioned infrastructure images; it
bumps no workspace package. Production keeps 4.17.3: its pin is a separate change
that needs the owner's word.
