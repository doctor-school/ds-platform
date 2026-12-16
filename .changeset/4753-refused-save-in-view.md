---
"@ds/design-system": minor
"@ds/learning": patch
"@ds/admin": patch
---

#4753: after a refused save the staff learning editors (school, course, lesson, rules, presets) and the admin link panels (experts, directions, projects, partners, recordings) bring the reason into view and focus it, every time. `SaveRefusal`, `SaveRefusalLine` and `reveal` now live in `@ds/design-system`; `Dialog` and `AlertDialog` leave the focus on a refusal shown while they close, and return it to the trigger otherwise.
