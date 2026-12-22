---
"@ds/api": patch
---

ADR-0016 design §2.20 (#4895): the old-platform import no longer loses or doubles values of a person — a name with neither surname nor given name yields to any name that has one; a given name and a patronymic written one field too early go back to their fields; a queued settlement text takes the link of the intake payload's FIAS code when the crosswalk proposes that same settlement, and a payload code that is no FIAS id leaves the text to its crosswalk row; one phone written under `+7` and under `+8` or a bare `+` is one contact; one workplace written with and without a space in its title is one workplace.
