---
"@ds/api": patch
---

ADR-0016 design §2.20 (#4858, #4854): the old-platform import puts name parts into the right fields before the matching — surname and patronymic exchanged by the January 2024 load take the order of the intake payload, and the surname / given-name rule no longer counts the exchanged records as evidence against itself; the old platform's placeholder «No_name», form labels, e-mail addresses, URLs and values with no letter are no name, so such a person gets no display name and matches nobody by it.
