---
"@ds/api": minor
---

#4612: `old-platform:programmes`, an operator command of the old-platform migration. It writes the people of the old events and projects, the old programmes with their moderators and speakers, the programme files, the photo reports and the posters of the recordings. A person of an old programme without a speaker card gets a draft expert linked to their account. It runs after `old-platform:speakers`, `old-platform:events` and `old-platform:files`, takes `--dry-run` and `--raw-prefix`, prints one JSON report and writes nothing on a second run. A later run of `old-platform:events` keeps a measured length while the stored recording stays, and gives a new video its own length.
