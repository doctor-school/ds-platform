---
"@ds/storefront-shell": major
---

`footer.hiddenOnPaths` is removed from the storefront shell config: the footer hides exactly where the chrome-wide `hiddenOnPaths` hides it. The field existed only so the shared footer could stand down on the Academy home, which painted its own footer; the home now closes with the shared footer (029 EARS-1, #4243), and no host sets the field.
