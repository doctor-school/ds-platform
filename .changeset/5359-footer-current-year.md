---
"@ds/storefront-shell": major
"@ds/doctor": patch
"@ds/portal": patch
---

The copyright line of the footer on both storefronts shows the current year in Moscow time instead of the literal 2026 (#5359). The shared footer adds the year on the server; the shell config takes the rights holder in the new required field `footer.copyright`, and `footer.note` holds only the lines above it.
