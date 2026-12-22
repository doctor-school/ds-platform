---
"@ds/api": patch
"@ds/db": patch
"@ds/learning": patch
---

024 EARS-31 (#4960): what «Потребовать заново» takes from a doctor while a lesson of the course is unpublished, or before it is, is no longer given back, neither when that or another lesson is published again, nor by a later rule change the doctor does not meet, nor by a repeated fact that finishes nothing or a cleared attendance mark: the lesson, the module and the course stay not done until the doctor meets the new rules. The change is judged by the steps of the lesson as the doctors last saw them (new column `learning_lessons.seen_steps`, migration 0106), so the change dialog counts the doctors it takes the completion from whatever the edit adds, replaces or removes. A module or course the doctor has is judged without the unpublished lessons they finished it without; a doctor who meets the new rules keeps it, and a republish with no such change keeps every earned completion, as before.
