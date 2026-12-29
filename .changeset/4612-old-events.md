---
"@ds/api": minor
---

#4612: `old-platform:events`, an operator command of the old-platform migration. It writes the old events into `events` with their projects, partners, associations, specialties and recordings. An event with the archive flag and a recording that plays goes to the archive of past events on the doctor storefront; every other one arrives hidden. It runs after `old-platform:cleanse` and `old-platform:projects`, takes `--dry-run` and `--raw-prefix`, prints one JSON report and writes nothing on a second run. The cleansing now reads the association names of the events too.
