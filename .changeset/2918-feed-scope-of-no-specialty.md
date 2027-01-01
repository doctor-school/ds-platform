---
"@ds/api": patch
---

`targeting.defaultScopeEmpty` of the doctor events reads is now `true` for a visitor who has chosen no specialty (a guest, or a signed-in doctor with none), because their default feed reads every specialty (019 LD-9, #2918). The events page therefore reads «События по всем специальностям» and shows «Все специальности» selected, as the feed does. A visitor with a specialty is unaffected.
