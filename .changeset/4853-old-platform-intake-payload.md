---
"@ds/api": patch
---

ADR-0016 design §2.1, §2.20 (#4853, #4862): the old-platform import reads the 2024 intake payload as one more source of its person — settlement by the FIAS code, birth date, gender, social links, phones and e-mails — where the payload belongs to one record by one order of keys; a settlement text with no link takes the link of the payload's code when both name the same place; specialty titles typed in `WebUser.specialties` in place of ids are read, and the Minzdrav book matches without the term printed in a name.
