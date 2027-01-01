---
"@ds/learning": patch
"@ds/api": patch
"@ds/doctor": patch
"@ds/admin": patch
---

024 EARS-18 (#5307): a required entry test holds only the steps that stand after it in the lesson. Before, it held every other step, so a lesson whose entry test was not its first step could not be started: the first step waited for the entry test and the entry test for the step before it. Now the steps before the entry test open in their usual order, the entry test opens by the rule of its own place, and the steps after it wait for its submission. A lesson that begins with its entry test is unchanged. The header of a one-lesson course names the order of the steps at any place of the entry test, and the hint at a test's kind in the admin says which steps wait.
