---
"@ds/api": minor
"@ds/schemas": minor
"@ds/portal": patch
"@ds/applications": patch
---

050 EARS-19, EARS-20, 030 EARS-8 (#4824): `GET /v1/public/projects` answers on the list contract of 050 (`PUBLIC_PROJECT_LIST`): search by title and description, the facets `stage` and `output`, 12 projects by default and up to 1000, both totals and the options of the facets. `onHome=true` stays beside the contract as a fixed filter; any other parameter or value is `400`. The Academy home takes the number of running projects from the stage facet and three projects from the home selection, the application page takes one project; all of them show what they showed before.
