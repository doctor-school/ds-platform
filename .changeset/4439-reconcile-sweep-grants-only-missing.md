---
"@ds/api": patch
---

#4439: the auth reconcile sweep reads the `doctor_guest` holders once per pass and grants only the active users who lack the role. Before, it sent one IdP `CreateAuthorization` per user on every pass. A failed holder read fails the pass before any write. Nothing changes for users: a user whose register or webhook grant was missed is still granted on the next pass.
