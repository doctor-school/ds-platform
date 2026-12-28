---
description: Production releases — see whether a merged change is live and why not, clear a hold, release by hand with deploy-prod.yml, verify, roll back, stop releases; pnpm deploy:prod is break-glass only.
---

# /deploy — production release runbook

Typing `/deploy` means: **read the `run-prod-deploy` catalog skill now and execute it.** That skill —
[`apps/docs/content/skills/run-prod-deploy/SKILL.md`](../../apps/docs/content/skills/run-prod-deploy/SKILL.md) — is the **single canonical, authoritative source** of the prod release procedure: the automatic release and its holds, what needs the owner's word, the readiness checklist, the `deploy-prod.yml` dispatch by hand, polling and verification (Deployment record, `/v1/health`, digest), the rollback mode, and break-glass `pnpm deploy:prod`. This file is only a thin entry pointer; it deliberately restates **no** step detail (that duplication is the drift this pattern avoids — "the path is the contract", AGENTS.md).
