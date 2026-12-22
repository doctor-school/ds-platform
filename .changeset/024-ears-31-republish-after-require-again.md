---
"@ds/api": patch
"@ds/db": patch
"@ds/learning": patch
---

024 EARS-31 (#4960): what «Потребовать заново» takes from a doctor while a lesson of the course is unpublished for an edit is no longer given back, neither when that or another lesson is published again nor by a later rule change the doctor does not meet: the lesson, the module and the course stay not done until the doctor meets the new rules. The change is judged by the steps of the lesson as the doctors last saw them (new column `learning_lessons.seen_steps`, migration 0104), so the change dialog counts the doctors it takes the completion from whatever the edit adds, replaces or removes. A doctor who meets the new rules with the hidden lesson counted keeps the module and the course, and a republish with no such change keeps every earned completion, as before.
