---
"@ds/db": patch
"@ds/api": patch
---

ADR-0016 design §2.15, §2.20 (#4789): cities reach the settlement book and the accounts that name them. `pnpm gar:load` reads an active GAR level 2 object of type «г.» as a settlement (28 cities in the export of 2026-12-08). `old-platform:cleanse` links settlement namesakes to the only city among them (`only-city`, confidence 0.9); several cities, a contradicting region or type, and a name whose known city is outside the book stay queued. The settlement key also reads «С.-Петербург», «В.Новгород» and spaces around a hyphen, and takes a trailing parenthesis as the region. `old-platform:people` replaces a settlement link it made from the same source text when the crosswalk now gives another one (`settlementRelinked`) and clears it when the crosswalk no longer applies that text (`settlementUnlinked`); a link beside another text is never touched.
