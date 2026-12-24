---
"@ds/api": patch
---

003 EARS-12 (#5049): a completed password reset ends every session of the person, the admin tier included — each admin session with one `auth.session.terminated` row (`reason: force`, `tier: admin`), and every pending admin sign-in. The first accepted code of an unverified account (EARS-41) goes through the same step. A storefront sign-out still leaves the admin session alone (011 EARS-2).
