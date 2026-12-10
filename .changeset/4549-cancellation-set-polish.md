---
"@ds/admin": patch
"@ds/api": patch
---

#4549: the admin cancel confirm and the «Отменено» step of the lifecycle graph now say what a cancellation actually does — a cancelled published event stays in «Будущие» and «Мои события» marked «Отменено» until its start, its page stays open with the notice, registrants get a letter, and a cancelled draft appears nowhere (007 EARS-18 spec text corrected the same way). The read-only cancellation panel labels the public text «Текст для зрителей» without «(необязательно)». The plain-text part of the cancellation letter sets the organisers' message apart from the closing sentence with a blank line.
