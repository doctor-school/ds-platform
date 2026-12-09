---
"@ds/db": patch
---

The GAR loader (`pnpm gar:load`, #4603) reads the real GAR export format: lower-case dotted short types (`респ.`, `обл.`, `г.`, `а.окр.`, `а.обл.`; settlement types with and without the dot) are read as one type — the stored settlement `kind` drops a single trailing dot (`д.` → `д`, `г.о.` → `г.о`); region titles are canonical («Республика Адыгея», «Чувашская Республика — Чувашия», «Ханты-Мансийский автономный округ — Югра»); the four federal cities (`г.`) load as both region and settlement; a region folder holding only retired objects is skipped and listed in the run report's new `skippedRegionCodes` instead of stopping the run.
