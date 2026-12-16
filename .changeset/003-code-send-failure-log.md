---
"@ds/api": patch
---

003 EARS-6/7/11/25/34/53 (#4819): a one-time code that Zitadel, the account mirror or the challenge store kept from going out now leaves exactly one `evt=auth.code_send_failed` error line with the flow, the step and the failure class. The line holds no identifier, user id, code or response body (EARS-30); an unknown account, an unconfirmed phone and an unverified email stay silent, a mailer failure keeps its own line (EARS-32), and every HTTP answer is unchanged (EARS-16).
