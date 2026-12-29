---
"@ds/api": minor
---

#4612: `old-platform:projects`, an operator command of the old-platform migration. It writes the old partners into `organisations`, the old projects into `projects` and the partners of projects into `project_organisations`, with the investor role and the partnership level. Organisations and projects arrive as drafts; an organisation that is in DS already under the same title is reused. It takes `--dry-run` and `--raw-prefix`, prints one JSON report and writes nothing on a second run. Run `old-platform:files` after it to set the logos and covers.
