---
"@ds/api": minor
"@ds/db": minor
---

Release-pipeline spec A1 (#4399): the read schema `agent_ro` — the `NOLOGIN` role `agent_ro`, the non-login view owner `agent_ro_owner`, views over users, events, stream config, recordings, event role grants, registrations, attendance and presence beats with technical columns only, and the column manifest `@ds/db/agent-ro`. An api e2e checks the manifest, the views' dependency graph and the role's effective privileges.
