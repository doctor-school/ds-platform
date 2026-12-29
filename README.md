# DS Platform

Doctor.School medical-education platform (B2B sponsor → B2D doctor).

## Status

Phase 0 (greenfield, brainstorm complete). Pre-pilot target: 2026 Q3 (TBD).

## Stack

- **Backend:** NestJS + Zod + REST + openapi-typescript (ADR-0002); `apps/api/`
- **Data:** Postgres 17 + Drizzle + pgvector (ADR-0003); schemas in `packages/db/`, migrations in `apps/api/drizzle/`
- **Frontend:** Next.js 16 + Refine; 5 apps — `apps/doctor/` (`doctor.school` storefront), `apps/portal/` (`academy.doctor.school`), `apps/promo/`, `apps/admin/`, `apps/cms/` (Payload v3 content-only) (ADR-0004, two-storefront topology ADR-0015)
- **Mobile:** React Native + Expo + WatermelonDB (ADR-0005); `apps/mobile/`
- **Docs:** Fumadocs (`apps/docs/`) + glossary in `apps/docs/content/product/glossary/` (ADR-0006)
- **AI dev loop:** Claude Code and local Codex with shared disciplines and independent interactive review (ADR-0007); no automated reviewer-bot
- **Repo:** pnpm workspaces + Turborepo + changesets + GitHub Actions CI on GitHub-hosted runners (ADR-0008 §2.8)
- **Identity:** Zitadel (ADR-0001 §8, closed per DSP-209) + Cerbos RBAC (ADR-0003 §5)

Full reference: `apps/docs/content/adr/`.

Runtime/operational tooling (Coolify preview, Caddy, GlitchTip, Loki, Vault, Unleash): see [engineering-readiness spec](apps/docs/content/specs/tech/2026-05-12-engineering-readiness-design-en.md).

## Prerequisites

- Node 24 LTS (`nvm use` reads `.nvmrc`)
- pnpm 12 (`corepack enable` auto-fetches from `packageManager`)
- gh CLI (`brew install gh` / `winget install GitHub.cli`)

CI and application images select Node 24; `engines.node` retains the supported
developer runtime range. `Runtime images` CI builds all four production
Dockerfiles, checks offline pnpm startup in the migration image, exercises
API `pnpm deploy --prod --legacy` packaging and migrations
against an isolated database, then verifies HTTP readiness inside each image.
It uploads the readiness result, Node version and image ID as CI artifacts.

## Install + Run

```bash
pnpm install
pnpm bootstrap            # AI-agent live state snapshot
pnpm backlog:triage       # per-Issue readiness from the blocked_by graph (not labels)
pnpm dev                  # all apps in parallel
pnpm --filter @ds/api dev   # single app
```

## Contribute

Read [AGENTS.md](AGENTS.md) and [portable agent discipline](apps/docs/content/agent-discipline.md) for both harnesses. [CLAUDE.md](CLAUDE.md) adds only Claude Code bindings; Codex loads roles from `.codex/agents/` and project skills through the `.agents/skills` bridge materialized by `pnpm install`. Hooks are capabilities to verify, not implied guarantees: see [adapter diagnostics](tools/hooks/README.md). Instruction budgets: `pnpm lint:instruction-budget` checks both root sets; `--harness codex` / `--harness claude` inspects one.

## Dependency security

Renovate owns automated update PRs. Dependabot alerts stay enabled with automated
security PRs disabled. The [pnpm audit workflow](.github/workflows/pnpm-audit.yml)
checks the full workspace lockfile daily at 04:23 UTC and on manual dispatch,
including transitive and development dependencies. Findings appear as a warning
and a table in the Actions run summary. Run `pnpm audit` at the same commit to
trace dependency paths. A failed run means the check could not complete.
The audit never edits dependencies or gates a release.

### Component review

The daily summary also lists the locked npm versions (including transitive
dependencies), Compose images, Docker base images and locked Terraform providers.
Reproduce it from the same checkout with `node tools/ci/component-review.mjs`.
The inventory runs independently of the registry result. A missing or failed
audit still needs a retry.

The engineer on dependency maintenance checks alerts immediately and reviews
the latest successful summary weekly, even when there are no advisories.

1. Match the commit and each affected version against [Renovate's dashboard](https://github.com/doctor-school/ds-platform/issues/1460),
   including updates awaiting schedule, [open PRs](https://github.com/doctor-school/ds-platform/pulls)
   and [existing work](https://github.com/doctor-school/ds-platform/issues?q=is%3Aissue+is%3Aopen+label%3Atrack%3Adependencies).
   Reuse the existing PR or issue. Leave Zitadel and Login to their separate track.
2. Read upstream release notes and advisories from the locked version through
   the candidate. Follow the PR's changelog or find the upstream repository via
   `pnpm view <package> repository.url`. Trace consumers with `pnpm why -r <package>`.
   Check fixes for incorrect results, data loss, crashes and regressions even
   without a security alert. Include build tools and Actions from the dashboard.
3. For images check the target architecture and compare the software versions
   inside both digests, including bundled extensions. A digest change can cross
   a major version. Check [PostgreSQL](https://www.postgresql.org/docs/release/),
   [pgvector](https://github.com/pgvector/pgvector/blob/master/CHANGELOG.md)
   and other upstream notes as applicable. Tags alone never establish what is
   running. Record missing evidence and defer until verified.
4. Prioritize exposed security fixes and data loss first, then relevant
   correctness fixes, then routine maintenance. Record the cycle on the related
   PR or issue using the fields below, including exclusions. Keep the usual
   major-version decision, testing, review and deployment gates.

```text
Date and commit | Component and consumer | Current → candidate | Release notes and impact
Priority | PR or issue | Update and checks, or deferral reason and revisit condition
```

## Owners

@sidorovanthon (Phase 0 single owner; CODEOWNERS splits at hire #2).
