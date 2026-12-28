---
title: "Design Spec — DS Platform Repository Strategy + Dev Workflow [RU]"
description: "Этот документ — реализационная детализация ADR-0008. ADR фиксирует «что и почему»; spec — «как именно»: содержимое каждого root-level manifest файла,..."
lang: ru
---

> **EN:** [`0008-repo-strategy-and-dev-workflow-design-en.md`](./0008-repo-strategy-and-dev-workflow-design-en.md) · **RU (this)**

# Design Spec — DS Platform Repository Strategy + Dev Workflow

**Дата:** 2026-05-15
**Статус:** Accepted
**Связан с:** ADR-0008, Plane DSO-31 (`fae57ab6-f09b-4a4d-9ede-9a4f1ca504c0`)
**Brainstorm:** superpowers:brainstorming skill, симметрично DSO-25..30 + DSO-60
**Наследует:** ADR-0001..0007

Этот документ — реализационная детализация ADR-0008. ADR фиксирует «что и почему»; spec — «как именно»: содержимое каждого root-level manifest файла, конкретные команды `gh api` для branch protection, AGENTS.md/CLAUDE.md sections для repo conventions.

---

## 1. Сводка решений (cross-ref ADR-0008)

| Решение                | Выбор                                                                                                                                                      | ADR-0008 §                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| GitHub org             | `doctor-school` (GitHub Free plan)                                                                                                                         | §2.1                        |
| Repo name + visibility | `doctor-school/ds-platform`, public                                                                                                                        | §2.1                        |
| Monorepo orchestrator  | Turborepo 2.x + pnpm workspaces (10.x до перехода по SD1)                                                                                                  | §2.2, A1                    |
| Node version pin       | `.nvmrc` (`24`) + `packageManager` + `engines` + строгая проверка версий среды                                                                             | §2.2, A1                    |
| Repo layout root       | `apps/`, `packages/`, `tools/`, `.github/`, `.changeset/`, manifest files                                                                                  | §2.3                        |
| Apps inventory         | api (NestJS) + doctor + login + promo + portal + admin + cms (Payload v3) + docs (Fumadocs) + mobile (Expo) + showcase (dev-only review surface). 10 apps. | §2.3                        |
| Packages inventory     | schemas, api-client, db, glossary, hooks, design-system, observability, utils, eslint-config, tsconfig, llm-utils                                          | §2.3                        |
| ADR location           | `apps/docs/content/adr/NNNN-<slug>.md` + companion `NNNN-<slug>-design.md`                                                                                 | §2.3                        |
| Feature spec location  | `apps/docs/content/specs/features/NNN-<slug>/{NNN-requirements.md, NNN-design.md, NNN-scenarios.feature}`                                                  | §2.3 (inherits ADR-0006)    |
| Tech spec location     | `apps/docs/content/specs/tech/<topic>.md`                                                                                                                  | §2.3 (inherits ADR-0006 §4) |
| Drizzle schema master  | `packages/db/src/schema/` per ADR-0006 §1 (supersedes ADR-0003 §4 location); migrations в `apps/api/drizzle/`                                              | §2.3                        |
| Release tooling        | changesets + `changesets/action` GitHub workflow                                                                                                           | §2.4                        |
| Commit convention      | conventional-commits (light, no enforce)                                                                                                                   | §2.4                        |
| Merge style            | squash-only                                                                                                                                                | §2.4                        |
| Pre-commit hooks       | simple-git-hooks + lint-staged                                                                                                                             | §2.5                        |
| Branch strategy        | trunk-based, ветки `feat/DSO-NN-<slug>` short-lived                                                                                                        | §2.6                        |
| Branch protection rule | Применён как repository ruleset на `main` per ADR-0008 §2.6 (required status check только `ci`; bypass админа сужен до `pull_request`)                     | §2.6                        |
| CODEOWNERS Phase 0     | `* @sidorovanthon`                                                                                                                                         | §2.7                        |
| CI runner              | GitHub-hosted `ubuntu-latest` для всех jobs; batched-топология, один checkout + install на batch (#1237, #1249)                                            | §2.8                        |
| Dependabot             | weekly, grouped, ecosystems npm + github-actions                                                                                                           | §2.9                        |
| Bootstrap steps        | extends AI-stack design spec §11 + steps 15–22                                                                                                             | §2.10                       |

---

## 2. Root-level файлы (примеры для начальной настройки)

Точные версии и состав рабочей области задают корневые файлы репозитория. Условия перехода на новую версию pnpm для §§2.1–2.3 и §2.6 приведены в SD1.

### 2.1 `package.json` (root)

```json
{
  "name": "ds-platform",
  "private": true,
  "version": "0.0.0",
  "description": "Doctor.School Platform monorepo",
  "license": "UNLICENSED",
  "packageManager": "pnpm@10.34.5",
  "engines": {
    "node": "^22.22.2 || ^24.15.0 || >=26.0.0",
    "pnpm": ">=10.0.0"
  },
  "scripts": {
    "bootstrap": "tsx tools/agent-bootstrap.ts",
    "build": "turbo run build",
    "dev": "turbo run dev",
    "lint": "turbo run lint",
    "test": "turbo run test",
    "typecheck": "turbo run typecheck",
    "changeset": "changeset",
    "version-packages": "changeset version",
    "release": "changeset publish",
    "prepare": "simple-git-hooks"
  },
  "devDependencies": {
    "@changesets/cli": "^2.27.0",
    "@changesets/changelog-github": "^0.5.0",
    "simple-git-hooks": "^2.11.0",
    "lint-staged": "^15.2.0",
    "turbo": "^2.3.0",
    "typescript": "^5.5.0",
    "tsx": "^4.19.0"
  },
  "simple-git-hooks": {
    "pre-commit": "pnpm lint-staged"
  },
  "lint-staged": {
    "*.{ts,tsx,js,jsx,mjs,cjs}": ["eslint --fix"],
    "*.{md,json,yaml,yml,css}": ["prettier --write"]
  }
}
```

**Notes:**

- Поле `packageManager` корневого манифеста задаёт точную версию pnpm для каждой установки (ADR-0008 §5, OQ-R1).
- `prepare` script вызывает `simple-git-hooks` install автоматически при каждом `pnpm install` (post-install не нужен — `prepare` lifecycle native).
- `lint-staged` config inline в root package.json — нет отдельного файла, меньше moving parts.
- Per-package `package.json` `name` field — `@ds/<name>` convention. `apps/docs/package.json` имеет `"name": "@ds/docs"` — это имя используется в `.changeset/config.json` ignore list (§2.10).
- `tools/reviewer-agent/` имеет собственный `package.json` (workspace member) + опциональный per-package `turbo.json` если script tasks отличаются от root pipeline. Минимальный `turbo.json` в packages/apps не обязателен — Turborepo делает fallback to root config.

### 2.2 `pnpm-workspace.yaml`

```yaml
packages:
  - "apps/*"
  - "packages/*"
  - "tools/reviewer-agent"
```

`tools/agent-bootstrap.ts` и `tools/cost-ledger-sync.ts` — single-file scripts вне workspaces, запускаются через `tsx` напрямую. `tools/reviewer-agent/` имеет несколько зависимостей (Anthropic SDK, OpenAI SDK, gh CLI wrapper) → отдельный package.

#### SD1 — Проверки установки и релизов для pnpm 12 (2026-12-28, #5145, ADR A1)

Для 10.x не требуется менять формат файла блокировки и отдельно скачивать исполняемый файл. Смена версии в `packageManager` в #5143 требует выполнения всех условий ниже.

- Перенести все пять настроек из §2.6 и все переопределения версий в `pnpm-workspace.yaml`. Сохранить проверку версий среды и правила разрешения одноранговых и локальных зависимостей. Оставить включённые по умолчанию в pnpm 12 ограничение по возрасту релизов и запрет на косвенные зависимости из нестандартных источников. Заменить `onlyBuiltDependencies` на `allowBuilds`. Разрешить сборку только уже одобренных пакетов, явно запретить остальные известные сборки и отклонять неизвестные настройки и несогласованные сборки.
- Зафиксировать в `pnpm-lock.yaml` два YAML-документа, один для pnpm и один для неизменного графа рабочей области. Проверка Version Packages должна отклонять изменения документа менеджера, отсутствие или добавление документов и любые изменения за пределами действующих правил обновления версий локальных пакетов.
- Проверить `pnpm install --frozen-lockfile` на Windows и Linux без изменений файла блокировки. Убедиться, что работают хуки, аудит, линтер с учётом типов, проверка типов и сборки, а OpenAPI и SDK не изменились.
- Проверить в Docker оба результата `pnpm deploy --legacy` (`@ds/api --prod` и `@ds/db` с зависимостями для разработки) и запуск приложения. При сборке образа сохранить в кеше исполняемый файл CLI. Проверить его запуск в образе миграций с отключённой сетью.

### 2.3 `turbo.json`

```json
{
  "$schema": "https://turbo.build/schema.json",
  "globalDependencies": ["**/.env.*local", "tsconfig.base.json"],
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "outputs": ["dist/**", ".next/**", "!.next/cache/**"]
    },
    "dev": {
      "cache": false,
      "persistent": true
    },
    "lint": {
      "outputs": []
    },
    "test": {
      "dependsOn": ["^typecheck"],
      "outputs": ["coverage/**"]
    },
    "typecheck": {
      "dependsOn": ["^build"],
      "outputs": []
    }
  }
}
```

**Remote cache:** не настраиваем в Phase 0. Trigger to add — OQ-R2.

### 2.4 `tsconfig.base.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "forceConsistentCasingInFileNames": true,
    "incremental": true
  },
  "exclude": ["node_modules", "dist", ".next", "coverage"]
}
```

Per-package `tsconfig.json` extends base + добавляет `paths`, `outDir`, `composite: true` для project references.

### 2.5 `.nvmrc`

```
24
```

### 2.6 `.npmrc`

```ini
engine-strict=true
auto-install-peers=true
strict-peer-dependencies=false
prefer-workspace-packages=true
link-workspace-packages=true
```

### 2.7 `.editorconfig`

```ini
root = true

[*]
indent_style = space
indent_size = 2
end_of_line = lf
charset = utf-8
trim_trailing_whitespace = true
insert_final_newline = true

[*.md]
trim_trailing_whitespace = false  # Markdown trailing spaces = line breaks
```

### 2.8 `.gitignore`

```gitignore
# Dependencies
node_modules/
.pnpm-store/

# Build artifacts
dist/
build/
.next/
.turbo/
out/
coverage/
*.tsbuildinfo

# Environment
.env
.env.local
.env.*.local

# Editor
.vscode/*
!.vscode/extensions.json
!.vscode/settings.json
.idea/
*.swp

# OS
.DS_Store
Thumbs.db

# Logs
*.log
npm-debug.log*
pnpm-debug.log*

# Tests
.vitest-cache/
playwright-report/
test-results/

# Tooling state
.changeset/.changeset-version
```

### 2.9 `.gitattributes`

```gitattributes
* text=auto eol=lf
*.{cmd,[cC][mM][dD]} text eol=crlf
*.{bat,[bB][aA][tT]} text eol=crlf
*.{png,jpg,gif,ico,webp,avif,woff2,pdf} binary
```

### 2.10 `.changeset/config.json`

```json
{
  "$schema": "https://unpkg.com/@changesets/config@3.0.0/schema.json",
  "changelog": [
    "@changesets/changelog-github",
    { "repo": "doctor-school/ds-platform" }
  ],
  "commit": false,
  "fixed": [],
  "linked": [],
  "access": "restricted",
  "baseBranch": "main",
  "updateInternalDependencies": "patch",
  "ignore": ["@ds/docs"]
}
```

- `access: restricted` — никакой случайный `pnpm publish` не уйдёт в публичный registry. Publishing strategy решается per-package позже (Phase 1+).
- `ignore: ["@ds/docs"]` — `apps/docs/` не имеет смысла версионировать (это статика).

---

## 3. `.github/` skeleton

### 3.1 `.github/workflows/ci.yml`

Multi-job workflow с meta-job `ci-result` который depends-on все required jobs и выставляет единый status check `ci`. Все required-jobs параллельно после `setup`; meta-job suffix чтобы branch protection видел один `ci` check.

Скелет ниже — PRE-IMPLEMENTATION набросок: читать как форму решения, а не как текущую топологию. Реальный workflow с тех пор осознанно разошёлся: `setup` свёрнут в `core`, guards собраны в батчи `guards-block` / `guards-warn` (#1235), jobs path-gated через классификатор `changes` (#1251), а `db-drift` выполняется шагом `guards-block`, а не отдельной job (#1236). Источник истины — `.github/workflows/ci.yml`.

```yaml
name: CI

on:
  pull_request:
    branches: [main]
  push:
    branches: [main]

concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

env:
  TURBO_TELEMETRY_DISABLED: 1

jobs:
  setup:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # changesets + lychee need full history
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: pnpm
      - run: pnpm install --frozen-lockfile

  # ─── Core build/test/lint (parallel after setup) ─────────────────────
  lint:
    needs: setup
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version-file: .nvmrc, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm lint
  types:
    needs: setup
    runs-on: ubuntu-latest
    # ... аналогично lint, runs pnpm typecheck
  unit:
    needs: setup
    runs-on: ubuntu-latest
    # ... pnpm test
  build:
    needs: setup
    runs-on: ubuntu-latest
    # ... pnpm build
  docs-build:
    needs: setup
    runs-on: ubuntu-latest
    # ... pnpm --filter @ds/docs build  (ADR-0006 §7)

  # ─── Drift guards from ADR-0006 §7 (12 checks) ───────────────────────
  api-drift:
    needs: setup
    # ... Spectral lint apps/api openapi.json + diff against openapi.snapshot.json
  db-drift:
    needs: setup
    # ... pnpm --filter @ds/db exec drizzle-kit check
  events-drift:
    needs: setup
    # ... pnpm exec tsx tools/lint/events-lint.ts
  generated-artifacts:
    needs: setup
    # ... pnpm generate:all --check
  markdown-links:
    needs: setup
    # ... lycheeverse/lychee-action@v2 with args: --no-progress --include-fragments .
  # module-readme — WARN: это STEP батча `guards-warn` ниже, а не отдельный job.

  # ─── Glossary 4-layer validation from ADR-0006 §6 ────────────────────
  glossary-mdx:
    needs: setup
    # ... pnpm exec tsx tools/lint/glossary-mdx-lint.ts
  glossary-ids:
    needs: setup
    # ... ESLint rule glossary-canonical-ids runs as part of pnpm lint (already covered) — отдельный job для visibility WARN-line; folds into `lint` если хочется минимизировать jobs
  glossary-roundtrip:
    needs: setup
    # ... pnpm exec tsx tools/lint/glossary-roundtrip-lint.ts

  # ─── AI-specific guards from ADR-0007 §2.6 ───────────────────────────
  spec-link:
    needs: setup
    # ... pnpm exec tsx tools/lint/spec-link-lint.ts (BLOCK)
  # ears-tests / tdd-signal / spec-status-fresh / prior-decisions — WARN:
  # steps батча `guards-warn` ниже, а не отдельные jobs.

  # ─── WARN-guards одним батчем (ADR-0007 §2.6) ────────────────────────
  # SEVERITY ЖИВЁТ В EXIT-КОДАХ, а не в имени job'а — и `continue-on-error`
  # ставится на STEP, НИКОГДА на job. Job-level `continue-on-error` всё равно
  # оставляет CHECK-RUN в состоянии FAILURE, а merge gate блокирует на любом
  # красном check-run: одна WARN-находка заблокировала бы все открытые PR, пока
  # обязательный check `ci` остаётся зелёным. WARN-кодировка — это два exit-кода:
  #   (1) `continue-on-error: true` на КАЖДОМ step'е guard'а и
  #   (2) финальный `if: always()` WARN-report step, который перечисляет все
  #       сработавшие guard'ы в job summary и ВЫХОДИТ С 0.
  # Поэтому run с WARN-находками ЗАВЕРШАЕТСЯ SUCCESS, оставаясь полностью
  # видимым (красная аннотация на step'е + лог + summary). Сам job никогда не
  # `continue-on-error`: инфраструктурный сбой (checkout/install/мёртвый runner)
  # обязан его уронить — после вышесказанного это единственное, что может
  # означать красный `guards-warn`, и он должен блокировать, потому что на доске
  # неотличим от «всё чисто».
  guards-warn:
    needs: setup
    runs-on: ubuntu-latest
    steps:
      # ... checkout / pnpm / node / pnpm install --frozen-lockfile
      - name: WARN · module-readme
        id: warn_module_readme
        continue-on-error: true # всегда на уровне STEP
        run: pnpm exec tsx tools/lint/module-readme-lint.ts
      - name: WARN · ears-tests
        id: warn_ears_tests
        continue-on-error: true
        run: pnpm exec tsx tools/lint/ears-test-lint.ts
      - name: WARN · tdd-signal
        id: warn_tdd_signal
        continue-on-error: true
        run: pnpm exec tsx tools/lint/tdd-signal-lint.ts
      - name: WARN · spec-status-fresh
        id: warn_spec_status_fresh
        continue-on-error: true
        run: pnpm exec tsx tools/lint/spec-status-lint.ts
      - name: WARN · prior-decisions
        id: warn_prior_decisions
        continue-on-error: true
        run: pnpm exec tsx tools/lint/prior-decisions-lint.ts
      # Вторая половина кодировки — поверхность видимости батча.
      - name: WARN report (job summary — non-blocking by contract)
        if: always()
        env:
          WARN_OUTCOMES: |
            module-readme=${{ steps.warn_module_readme.outcome }}
            ears-tests=${{ steps.warn_ears_tests.outcome }}
            tdd-signal=${{ steps.warn_tdd_signal.outcome }}
            spec-status-fresh=${{ steps.warn_spec_status_fresh.outcome }}
            prior-decisions=${{ steps.warn_prior_decisions.outcome }}
        run: |
          failed="$(printf '%s\n' "$WARN_OUTCOMES" | grep -E '=failure$' | cut -d= -f1 || true)"
          echo "### WARN guards (ADR-0007 §2.6 posture)" >> "$GITHUB_STEP_SUMMARY"
          if [ -z "$failed" ]; then
            echo "All WARN guards clean." >> "$GITHUB_STEP_SUMMARY"; exit 0
          fi
          printf -- '- `%s`\n' $failed >> "$GITHUB_STEP_SUMMARY"
          exit 0 # WARN виден, но никогда не блокирует merge

  # ─── Meta-job: единый status check для branch protection ─────────────
  ci-result:
    needs:
      [
        lint,
        types,
        unit,
        build,
        docs-build,
        api-drift,
        db-drift,
        events-drift,
        generated-artifacts,
        markdown-links,
        glossary-mdx,
        glossary-roundtrip,
        spec-link,
      ]
    if: always()
    runs-on: ubuntu-latest
    steps:
      - name: Aggregate
        run: |
          if [ "${{ contains(needs.*.result, 'failure') }}" = "true" ]; then
            echo "Required job failed"; exit 1
          fi
          echo "All required jobs green"
```

**Status check naming:** branch protection rule (§2.6 / §4) reference `ci` — это GitHub job name `ci-result` показывается как `CI / ci-result`. Чтобы избежать confusion, можно явно `name: ci` на meta-job через `jobs.ci.name`. Батч `guards-warn` НЕ перечислен в `ci-result.needs` — он показывается как отдельный check, который остаётся зелёным, неся видимые WARN-находки (они его не краснят), и краснеет только если guard'ы вообще не отработали.

**Severity transition:** WARN v1 → BLOCK v2 (AI-stack design spec §11 Phase 1 transition) = перенести STEP guard'а из `guards-warn` в батч `guards-block` (обычным step'ом, без `continue-on-error`) и убрать его строку из WARN-report; `guards-block` уже в `ci-result.needs`. Никогда не через `continue-on-error` на job'е — эта форма оставляет check-run в FAILURE на WARN-находке и блокирует merge gate (дефект, который убрал #1253).

### 3.2 `.github/workflows/agent-review.yml`

> **Reference design only — в Phase 0 не реализовано.** ADR-0007 §2.10 ввёл interactive review modes (Mode (a)/(b)/(c)) вместо автоматического reviewer-bot'а, поэтому `agent-review.yml` и `cost-ledger.yml` (§3.3) в репозитории отсутствуют (`agents-config.json` (§3.5) присутствует как stub от ранней scaffolding и не используется, пока §3.2 dormant). Скетчи ниже сохранены как отправная точка на случай, если будущая ADR вернёт автоматический reviewer.

Sketch (kept here as reference design only — no longer anchored in ADR-0007 after the §2 restructure that removed automated reviewer-bot from Phase 0):

```yaml
name: agent-review

on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  pull-requests: write
  contents: read

concurrency:
  group: agent-review-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - name: Check kill switch
        id: kill
        run: |
          ENABLED=$(jq -r '.agents_enabled' .github/agents-config.json)
          echo "enabled=$ENABLED" >> $GITHUB_OUTPUT
      - name: Run reviewer-agent
        if: steps.kill.outputs.enabled == 'true'
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: pnpm exec tsx tools/reviewer-agent/run.ts --pr ${{ github.event.pull_request.number }}
      - name: Mark as skipped if kill switch off
        if: steps.kill.outputs.enabled != 'true'
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: |
          gh pr comment ${{ github.event.pull_request.number }} --body "[REVIEWER-DISABLED] Agent kill switch off; merge gates relaxed."
          # NB: workflow exit 0 → status check `agent-review` becomes `success` automatically.
          # Это критично: branch protection требует `agent-review` passing. Если бы мы exit'или non-zero
          # при kill switch off, все PR были бы заблокированы и kill switch стал бы кирпичом.
```

**Status check name = `agent-review`** (соответствует `workflow.name`). Branch protection требует passing — workflow всегда exit 0 если kill switch off (success), либо exit code reviewer-agent run.ts (который сам returns 0 даже если посчитал findings; mаrkers `[BLOCKING]` в комментариях, не в exit code — human-merge gate решает).

### 3.3 `.github/workflows/cost-ledger.yml`

Per ADR-0007 §2.10. Sketch:

```yaml
name: cost-ledger

on:
  schedule:
    - cron: "0 9 * * 1" # каждый понедельник 09:00 UTC = 12:00 МСК
  workflow_dispatch:

permissions:
  contents: write
  pull-requests: write

jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - name: Pull usage + open PR
        env:
          ANTHROPIC_ADMIN_KEY: ${{ secrets.ANTHROPIC_ADMIN_KEY }}
          OPENAI_ADMIN_KEY: ${{ secrets.OPENAI_ADMIN_KEY }}
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: pnpm exec tsx tools/cost-ledger-sync.ts
```

### 3.4 `.github/workflows/release.yml`

```yaml
name: release

on:
  push:
    branches: [main]

concurrency:
  group: release
  cancel-in-progress: false

permissions:
  contents: write
  pull-requests: write

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - name: Create release PR or publish
        uses: changesets/action@v1
        with:
          version: pnpm run version-packages
          publish: pnpm run release
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          NPM_TOKEN: ${{ secrets.NPM_TOKEN }} # только если apps публикуются в registry; иначе omit
```

В Phase 0 ни один package не публикуется (`access: restricted`), `changesets/action` будет открывать "Version Packages" PR без publish step. Это OK — PR показывает what would change, Tech Lead merge'ит для версионирования + changelog обновления.

### 3.5 `.github/agents-config.json`

```json
{
  "agents_enabled": true,
  "cross_vendor_review_required": true,
  "reviewer_vendor_default": "openai",
  "soft_cost_cap_weekly_usd": 50
}
```

Read by `agent-review.yml` (kill switch) и `cost-ledger-sync.ts`. Default `reviewer_vendor_default = openai` per ADR-0007 §Negative (Claude primary author → OpenAI reviewer).

### 3.6 `.github/CODEOWNERS`

```
# Phase 0 — single owner, all paths
*    @sidorovanthon
```

Phase 1 trigger (hire #2): replace на per-path patterns + GitHub Teams.

### 3.7 `.github/pull_request_template.md`

```markdown
## Summary

<!-- 1-3 sentences: what changed and why -->

## Linked

- Closes #<issue-number> (or "Relates #N" if partial)
- Spec: <link to apps/docs/content/specs/features/NNN-<slug>/ if feature-PR>
- ADR: <link to apps/docs/content/adr/NNNN-\*.md if architectural decision>

## Type

<!-- One label MUST apply; tracker enforces -->

- [ ] feature
- [ ] bug
- [ ] chore
- [ ] refactor
- [ ] docs

## Author

<!-- For reviewer-bot vendor detection (ADR-0007 §Negative) -->

- [ ] author:claude
- [ ] author:codex
- [ ] author:human

## Checklist

- [ ] Tests green (unit + e2e where applicable)
- [ ] `pnpm generate:all` artifacts up-to-date
- [ ] Linked spec status updated if applicable
- [ ] Changeset added if user-facing change (`pnpm changeset`)
- [ ] Glossary updated if new domain terms introduced
```

### 3.8 `.github/ISSUE_TEMPLATE/feature.md`

```markdown
---
name: Feature implementation
about: One EARS-handler / one piece of functionality from a feature-spec
labels: ["feature"]
---

**Linked feature spec:** apps/docs/content/specs/features/NNN-<slug>/

**EARS reference:** EARS-N (link to `NNN-requirements.md` line)

**Acceptance criteria:**

- [ ] ...

**Notes:**

<!-- context, blockers, related Issues -->
```

`bug.md` и `chore.md` — аналогично короткие шаблоны.

### 3.9 `.github/dependabot.yml`

```yaml
version: 2
updates:
  - package-ecosystem: npm
    directory: /
    schedule:
      interval: weekly
      day: monday
      time: "03:00"
      timezone: UTC
    open-pull-requests-limit: 5
    groups:
      minor-and-patch:
        update-types: [minor, patch]

  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
      day: monday
    open-pull-requests-limit: 3
```

Не настраиваем per-directory npm sub-configs — pnpm-monorepo single root install handles everything.

---

## 4. Branch protection + repo settings — конкретные `gh api` вызовы

Per ADR-0008 §2.6, step 21. Admin запускает §4.1 один раз; §4.2 применён и работает. Механизм защиты — **repository ruleset**, а не legacy branch protection: у legacy-эндпоинта нет bypass actors, а без них bot-ветка Changesets `changeset-release/main` (у которой нет ни одного check-run) была бы навсегда неmergeable под required-check `ci`. Required status checks содержат только `ci` (single meta-job из §3.1); автоматического reviewer-bot'а в Phase 0 нет (ADR-0007 §2.10 заменил его на interactive review modes). Обоснование каждого правила и тех пунктов контракта, что сознательно оставлены на процессном уровне: ADR-0008 §2.6.

**4.1 Repository settings — enforce squash-only:**

```bash
gh api \
  --method PATCH \
  -H "Accept: application/vnd.github+json" \
  /repos/doctor-school/ds-platform \
  -F allow_squash_merge=true \
  -F allow_rebase_merge=false \
  -F allow_merge_commit=false \
  -F delete_branch_on_merge=true \
  -F squash_merge_commit_title=PR_TITLE \
  -F squash_merge_commit_message=PR_BODY
```

Без отключения `allow_rebase_merge` + `allow_merge_commit` любой контрибьютор может выбрать rebase-merge или merge-commit, что ломает changesets parsing (changesets ожидает один squashed commit на PR) и AI-agent reasoning о history.

**4.2 Branch ruleset на `main` — применён:**

```bash
# создание (однократно); повторное применение после правки — --method PUT на /rulesets/<id>
gh api \
  --method POST \
  -H "Accept: application/vnd.github+json" \
  -H "X-GitHub-Api-Version: 2022-11-28" \
  /repos/doctor-school/ds-platform/rulesets \
  --input branch-protection.json

# read-back того, что реально enforce'ится
gh api /repos/doctor-school/ds-platform/rulesets
```

`branch-protection.json` в корне репо содержит точный payload: правила `deletion`, `non_fast_forward`, `required_linear_history`, `pull_request` (0 required approvals, без требования resolve тредов, `allowed_merge_methods: ["squash"]`), `required_status_checks` (`ci`, non-strict); один bypass actor — `RepositoryRole` id 5 (Admin) в режиме `bypass_mode: pull_request`.

`required_linear_history` enforces squash или rebase merge (matches §2.4 squash-only).

`require_code_owner_review: false` Phase 0 — CODEOWNERS = одна строка `* @sidorovanthon`, и Tech Lead обычно author'ит PR; включение создавало бы recursion («ты не можешь approve свой PR»). Phase 1 (hire #2) — переключить в `true` и одновременно поднять `required_approving_review_count` до `1`.

`required_review_thread_resolution: false` и `strict_required_status_checks_policy: false` — сознательно: при одном человеке и параллельных волнах PR любой из них делает merge невозможным; эквивалентный intent живёт в gate `pnpm pr:land <N>` (ADR-0008 §2.6).

`bypass_mode: pull_request` — самая узкая лазейка, сохраняющая живым release train: админ может смержить PR ветки `changeset-release/main`, у которой нет ни одного check-run, но прямые push'и, force-push'и и удаление `main` остаются заблокированы для всех, включая админов.

---

## 5. AGENTS.md / CLAUDE.md sections для ds-platform

Сверх baseline из ADR-0006/0007, добавить repository conventions section:

### 5.1 AGENTS.md "Repository conventions" section (skeleton)

```markdown
## Repository conventions

**Monorepo:** pnpm workspaces (`packageManager`) + Turborepo. Root commands run via `pnpm <script>`; per-package via `pnpm --filter <name> <script>`.

**Apps live in `apps/<name>/`**: api (NestJS backend), promo, portal, admin, cms, docs, mobile. Shared code in `packages/<name>/`. Build/dev tooling in `tools/`.

**Branch strategy:** trunk-based. New work goes into `feat/DSO-NN-<slug>` or `fix/<N>-<slug>` short-lived branches. Squash-merge into main; ветка удаляется автоматически.

**Commits:** Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`). Light convention — squash-merge title is enforced via PR title, not commit-message linter.

**Versioning:** changesets. Любой user-facing PR → добавь changeset через `pnpm changeset` (interactive). Bug fixes = patch, new features = minor, breaking = major. Internal-only PR (refactor, docs, chore) — без changeset.

**Pre-commit:** simple-git-hooks runs lint-staged on staged files (ESLint --fix + Prettier). Если hook ломает commit спутанно — `git commit --no-verify` valid escape hatch, но залогируй reason в PR description.

**PR template обязателен** — ставь правильный label (feature/bug/chore/refactor/docs), линкуй Issue (`Closes #N`), помечай author (claude/codex/human) для reviewer-bot vendor detection.

**Branch protection:** repository ruleset на `main` enforce'ит на сервере — PR обязателен, `ci` зелёный, linear history, no force push, no deletion (§4). Глубина ревью и свежесть чеков остаются за локальным merge-gate `pnpm pr:land <N>` (привязанные к head-SHA чеки + вердикт Mode-a); админ обходит правила только при merge PR — ради ветки Version-Packages без check-run'ов.

**ADRs live in `apps/docs/content/adr/`**, render через Fumadocs at `/adr/<slug>`. Парный design spec — `NNNN-<slug>-design.md` рядом.

**Feature specs live in `apps/docs/content/specs/features/NNN-<slug>/`** (3 файла: `NNN-requirements.md`, `NNN-design.md`, `NNN-scenarios.feature`). One spec → one GitHub Milestone → multiple Issues per EARS-handler.
```

### 5.2 CLAUDE.md "Repository conventions" overlay (Claude Code-specific)

```markdown
## Repository conventions (Claude Code overlay)

[inherit AGENTS.md "Repository conventions" — listed above]

**SessionStart hook** в `.claude/settings.json`:
\`\`\`json
{
"hooks": {
"sessionStart": {
"command": "pnpm bootstrap",
"captureToAdditionalContext": true
}
}
}
\`\`\`

Output bootstrap'а (≤2 KB live state snapshot) автоматически в `additionalContext` каждой свежей сессии. Не нужно вручную читать git log / gh issue list — bootstrap всё даёт.

**Tool priority в ds-platform repo:**

1. `gh` CLI — для GitHub Issues, PRs, releases (primary, AI-friendly через JSON output)
2. MCP `mcp__plugin_github_github__*` — только для read-tasks которые не покрывает `gh` (rare)
3. `pp-plane` CLI — для cross-tracker references (когда нужно сослаться на Plane DSO-XXX из ADR/spec). Не для code-level Issues.

**Plane vs GitHub Issues split** (ADR-0006 §9):

- DS Platform code-level Issues → GitHub Issues в этом repo (`gh issue ...`)
- Strategic Issues, cross-team milestones → Plane workspace `doctor-school`

**Не дёргать `pp-plane` CLI для code-tasks** — это создавало бы duplicate sources.
```

---

## 6. README.md (ds-platform root)

Skeleton, конкретное содержимое заполняется на step 15:

```markdown
# DS Platform

Doctor.School medical-education platform (B2B sponsor → B2D doctor).

## Status

Phase 0 (greenfield, brainstorm complete). Pre-pilot target: 2026 Q3 (TBD).

## Stack

- **Backend:** NestJS + Zod + REST + openapi-typescript (ADR-0002); `apps/api/`
- **Data:** Postgres 17 + Drizzle + pgvector (ADR-0003); schemas в `packages/db/`, migrations в `apps/api/drizzle/`
- **Frontend:** Next.js 15 + Refine; 4 apps — `apps/doctor/`, `apps/portal/`, `apps/admin/`, `apps/cms/` (Payload v3 content-only) (ADR-0004)
- **Mobile:** React Native + Expo + WatermelonDB (ADR-0005); `apps/mobile/`
- **Docs:** Fumadocs (`apps/docs/`) + glossary.yaml в `apps/docs/content/product/glossary/` (ADR-0006)
- **AI dev loop:** Claude Code + Codex async + reviewer-bot (ADR-0007)
- **Repo:** pnpm workspaces + Turborepo + changesets + GitHub Actions CI на GitHub-hosted раннерах (ADR-0008 §2.8)
- **Identity:** Zitadel (ADR-0001 §8, закрыто по DSP-209) + Cerbos RBAC (ADR-0003 §5)

Full reference: `apps/docs/content/adr/`.

Runtime/operational tooling (Coolify preview, Caddy, GlitchTip, Loki, Vault, Unleash): see [engineering-readiness spec](apps/docs/content/specs/tech/2026-05-12-engineering-readiness-design-ru.md).

## Prerequisites

- Node.js (`nvm use` reads `.nvmrc`)
- pnpm (`corepack enable` uses the root `packageManager` pin)
- gh CLI (`brew install gh` / `winget install GitHub.cli`)

## Install + Run

\`\`\`bash
pnpm install
pnpm bootstrap # AI-agent live state snapshot
pnpm dev # all apps in parallel
pnpm --filter @ds/api dev # single app
\`\`\`

## Contribute

See AGENTS.md (universal constitution) и CLAUDE.md (Claude Code overlay).

## Owners

@sidorovanthon (Phase 0 single owner; CODEOWNERS splits at hire #2).
```

---

## 7. Open follow-ups (ссылки на ADR-0008 §5)

Все open questions (OQ-R1..R12) перечислены в ADR-0008 §5 с triggers. Spec их детализирует только когда trigger fires — без premature speculation.

Конкретный workflow когда trigger fires (any of OQ-R1..R12):

1. Tech Lead или AI-агент замечает условие (CI minutes исчерпаны, hire #2, blocked PR из-за GitHub down)
2. Открывается новый Plane work-item с описанием trigger
3. Запускается brainstorm (superpowers:brainstorming) → новый ADR (ADR-0009+) → companion design spec
4. Implementation шаги — children work-items

---

## 8. Cross-refs

- **ADR-0001** §8 — IdP = Zitadel (закрыто по §8 / DSP-209): при появлении team SSO для GitHub Enterprise plan — reuse того же tenant, не отдельный.
- **ADR-0002** §6 — `apps/api/` имплементирует NestJS + BullMQ.
- **ADR-0002** §3-5 — `packages/schemas/` (Zod SSOT) + `packages/api-client/` (openapi-typescript generated SDK).
- **ADR-0003** §4 — Drizzle TS schemas в `packages/db/src/schema/` + drizzle-kit SQL diff migrations в `apps/api/drizzle/`; §7 — pgvector в той же Postgres.
- **ADR-0004** §2 — 4 frontend Next.js apps (`apps/doctor/`, `apps/portal/`, `apps/admin/`, `apps/cms/`).
- **ADR-0004** §7 — Payload v3 в `apps/cms/` (content-only, `cms.*` schema namespace shared Postgres).
- **ADR-0004** §13 — `packages/eslint-config/` экспортирует `no-vercel-only-api` rule.
- **ADR-0005** — `apps/mobile/` — Expo SDK 53, отдельный build/release pipeline (Expo EAS).
- **ADR-0006** §1, §2, §3, §6, §7, §9, §10 — doc topology, Fumadocs, glossary, drift guards, task-tracker split: воплощается в layout §2.3 + tooling §3.
- **ADR-0007** §2.4 (orchestrated iteration cycle), §2.5 (bootstrap), §2.6 (drift guards), §2.8 (reviewer-bot), §2.10 (cost-ledger), §2.11 (autonomy + kill switch); **AI-stack design spec §11** (14-step migration plan): этот ADR-0008 + spec — operational ground для §11 migration steps.
- **Engineering-readiness spec** (`../specs/tech/2026-05-12-engineering-readiness-design-ru.md`) — runtime tooling defaults: Caddy/Traefik, Coolify, GlitchTip, Loki+Prometheus+Tempo, Vault, Unleash, Beget DNS. Referenced from `README.md` § Runtime tooling. Не дублируется в ADR-0008.

---

## 9. Source

- Brainstorm-сессия 2026-05-15 с Tech Lead (superpowers:brainstorming)
- Inherited decisions: ADR-0001..0007 (DSO-25..30 + DSO-60)
- Plane DSO-31 ticket scope (открытые decisions + scope-notes)
- Текущий контекст ds-platform repo: `doctor-school/ds-platform`
