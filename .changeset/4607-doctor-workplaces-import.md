---
"@ds/api": minor
---

ADR-0016 design §2.1, §2.20 (#4607): `old-platform:people` writes a doctor's workplaces to `doctor_workplaces` — one row per old workplace and position, with the string as written and the link to the FRMO organisation. The list is written once, to an account that has no workplace yet. The link then follows the crosswalk and is refused when the organisation lies in another region than the doctor's settlement or is retired; a row the doctor chose is never touched. `old-platform:cleanse` keeps the abbreviations of medical universities and their former academies that fit several cities («ФГБОУ ВО СГМУ», «ФГБОУ ВО КГМА») queued.
