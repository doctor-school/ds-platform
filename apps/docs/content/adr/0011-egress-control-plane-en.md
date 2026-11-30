---
title: "ADR-0011 — Egress Control Plane [EN]"
description: '> Note: ADR-0010 is intentionally skipped in the numbering — reserved for a future "RF edge & comms providers" ADR if a separate document is needed...'
lang: en
---

> **RU:** [`0011-egress-control-plane-ru.md`](./0011-egress-control-plane-ru.md) · **EN (this)**

# ADR-0011 — Egress Control Plane

**Date:** 2026-05-18
**Status:** Accepted
**Related to:** Plane DSO-63 (cross-cutting finding #13), milestone DSO-24
**Design spec:** sections in `engineering-readiness §3` (telemetry classification — DSO-63 #12) + `ai-stack-design §6` (sanitizer pattern)
**Inherits:** ADR-0007 (AI zone), ADR-0008 (GitHub external dependency), ADR-0009 (PD lifecycle — erasure propagation)

> **Note:** ADR-0010 is intentionally skipped in the numbering — reserved for a future "RF edge & comms providers" ADR if a separate document is needed in Phase 1 (the current DSO-63 #8 resolution is design-spec-level, see engineering-readiness §5).

---

## 1. Context

The external review of the DS Platform architecture (DSO-63) found that egress of PD / secrets from the RF zone is possible not only through the main AI channel (Anthropic / OpenAI), but through **many disparate channels**: GitHub issues / PR bodies, reviewer agent prompts, cost ledgers, dependency registries, screenshots in crash reports, support tools, analytics events, prompt-eval corpora.

> "The same problem appears in many places, not only runtime AI: GitHub issues, PR bodies, reviewer agents, logs, traces, crash reports, cost ledgers, screenshots, support tickets, analytics events, and prompt-eval corpora. The architecture needs one shared egress policy that all ADRs inherit." — Claude review, cross-cutting concern.

The current architecture **correctly** isolates the AI zone from the RF zone (ADR-0007) but does not cover "soft" egress channels. Without a single policy, AI agents working on different modules do not have consistent rules for "what can be sent outside."

In parallel, ADR-0009 introduced cross-zone erasure propagation (PD lifecycle → AI-zone subscriber erases subject-derived payloads and soft-deletes the retained embedding/corpus rows). This requires a **formal contract** for cross-zone messaging: which events are allowed, what may be in them, who audits them.

**Hard requirements:**

- 152-FZ: PD does not leave RF territory except as a cross-border transfer under art. 12. The one such transfer is channel #12 (§2.2): a masked, person-linked technical trail the lead agent reads for one support case, under the operator's cross-border notification to RKN; **no other channel carries PD across the RF border**.
- УЗ-3 (assumption per DSO-63 #7): control of cross-border transfers.
- ADR-0007: AI zone is outside-RF with a PII filter; this ADR extends it: the PII filter applies to **all** outbound channels, not only runtime AI.
- [[feedback_rf_blocked_services]]: outbound dependencies on Cloudflare and other RF-blocked services are forbidden.
- [[feedback_docs_as_ssot]]: the approved channels list lives in code / CI config, not only in Notion.

---

## 2. Decision

### 2.1 Principles

1. **PD / secrets do not leave the RF zone**, except via explicitly approved channels from §2.2.
2. **Default deny:** a new external API / SaaS / outbound channel is a separate decision (mini-ADR or revision of this ADR). Not "agent decides ad hoc."
3. **Every approved channel has three guarantees:**

- **Sanitizer** (what may be sent right now) — implementation in code, not on trust.
- **Audit** (per-call log: what was sent, where, sanitization status).
- **Opt-out / kill switch** (fast channel disable).

4. **Cross-zone messaging** (RF ↔ AI) — formal outbox/inbox contract with explicit schema per event type.
5. **Cross-domain monitoring:** quarterly audit of egress channels; red-team tests against every channel at least once per quarter.

### 2.2 Approved egress channels

Table of approved channels for egress outside the RF zone or beyond the main backend perimeter. Each channel has its own enforcement configuration.

|   # | Channel                                                          | Purpose                                                                                                                                                                                                                                                                             | Allowed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Sanitizer                                                                                                                                                                                                                                                                                                                                                            | Audit                                                                                                                                                                                                                                                                                                                                                                       | Owner                |
| --: | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
|   1 | **Anthropic / OpenAI API** (RF→AI zone runtime)                  | LLM completions for AI features (recommendations, content gen v2/v3)                                                                                                                                                                                                                | Sanitized prompts only (PII filter from ADR-0007 §6). No raw subject_id / PD fields in prompt body.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `@ds/pii-filter` pre-call. Reject if patterns match.                                                                                                                                                                                                                                                                                                                 | Per-call log: model, tokens_in/out, sanitization_status, cost_estimate, request_id. Stored in `audit_ledger` (sub-class `ai_egress`).                                                                                                                                                                                                                                       | AI lead              |
|   2 | **GitHub** (repo, issues, PRs, commits)                          | Source code + spec docs + tracking. ADR-0008 sole hub.                                                                                                                                                                                                                              | Code, docs, ADR/spec text. **No real PD fixtures, no production-data dumps, no prod secrets.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | git pre-commit hook `tools/pii-scanner-precommit` (regex + structured AST). Fail → blocks the commit.                                                                                                                                                                                                                                                                | Quarterly git history audit (audit job). Per-PR — reviewer-agent checks diff.                                                                                                                                                                                                                                                                                               | Tech Lead / All devs |
|   3 | **GitHub Actions runs** (CI logs, artifacts)                     | Build / test / deploy automation.                                                                                                                                                                                                                                                   | Build outputs only. No runtime PD in logs (CI has no business reading prod DB; integration tests — synthetic data only).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Log scrubber post-job (drop env-secrets, regex PII). Artifact retention 30d.                                                                                                                                                                                                                                                                                         | CI log access audit (admin-only after 30d).                                                                                                                                                                                                                                                                                                                                 | DevOps               |
|   6 | **Dependency registries** (npm, pip, crates.io, EXPO)            | Pulling dependencies at build time.                                                                                                                                                                                                                                                 | Outbound code + manifest only. **Never** publish anything from private code to public registries.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `npm publish` blocked on private packages; CODEOWNERS + 2-person approval for public releases.                                                                                                                                                                                                                                                                       | Release log (per publication).                                                                                                                                                                                                                                                                                                                                              | DevOps               |
|   7 | **RF Edge providers** (SMS, email — DSO-63 #8)                   | Auth flows, magic links, transactional notifications.                                                                                                                                                                                                                               | Subject phone/email + content (transactional text); **not AI-zone derived**. RF-located processors only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Pre-call validation: provider listed in registry §8, subject consent active.                                                                                                                                                                                                                                                                                         | Per-message audit row (recipient hash, channel, provider, status). 152-FZ DPA.                                                                                                                                                                                                                                                                                              | Backend / Marketing  |
|   8 | **Outbox events RF→AI zone** (cross-zone messaging)              | PD lifecycle propagation (erasure), content updates for embeddings.                                                                                                                                                                                                                 | **Pseudonymous references** (sha256(subject_id) with pepper). Event payload sanitized per schema.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Schema validation (Zod) on emit; AI-zone subscriber rejects payloads not conforming to schema.                                                                                                                                                                                                                                                                       | Both-sides log: outbox emit + inbox consume + ack. Audit per event.                                                                                                                                                                                                                                                                                                         | AI lead / Backend    |
|   9 | **Ack events AI→RF zone**                                        | Acknowledgement of erasure propagation, embedding rebuild status.                                                                                                                                                                                                                   | Metadata only: event_id, status, processed_at. **No** AI-zone-internal data.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Schema validation on both sides.                                                                                                                                                                                                                                                                                                                                     | Audit per ack.                                                                                                                                                                                                                                                                                                                                                              | AI lead / Backend    |
|  10 | **Telegram Bot API** (`api.telegram.org`, outside RF)            | Reading the platform's own official Telegram channels into the materials feed (048 slice 2).                                                                                                                                                                                        | The bot token (URL path), the long poll (the offset, the update types), channel checks (channel username or id, the bot's own id), preview downloads by `file_id`. Methods `getUpdates`, `deleteWebhook`, `getMe`, `getChat`, `getChatMember`, `getFile` + file download only. **No PD**, no user content, nothing read from the DB beyond the source list.                                                                                                                                                                                                                                                                                                                                                                                                                  | One typed client (`apps/api/src/materials/telegram/telegram-bot-api.client.ts`) is the only caller: only those methods, Zod-validated parameters built from server config and the source list, Zod-validated responses; the token is redacted from every logged or thrown URL.                                                                                       | Per-call structured log line: method, HTTP status, duration, outcome (token redacted).                                                                                                                                                                                                                                                                                      | Backend              |
|  11 | **VK API** (`api.vk.com`, in RF)                                 | Reading the platform's own official VK community wall into the materials feed (048 slice 3).                                                                                                                                                                                        | The service key (request parameter), the pinned API version, the community id (`owner_id` = −group_id, `group_id`) or, before the community is bound, its screen name (`group_id` of `groups.getById`), the paging parameters `count` / `offset` / `filter=owner`. Methods `wall.get` and `groups.getById` only (`https://api.vk.com/method/*`). **No PD**, no user content, nothing read from the DB beyond the source list.                                                                                                                                                                                                                                                                                                                                                | One typed client (`apps/api/src/materials/vk/vk-api.client.ts`) is the only caller: only those methods, Zod-validated parameters built from server config and the source list, Zod-validated responses; the service key is redacted from every logged or thrown URL and body.                                                                                        | Per-call structured log line: method, HTTP status, VK error code, duration, outcome (key redacted); a monthly call counter for the VK ID account.                                                                                                                                                                                                                           | Backend              |
|  12 | **Prod support case reads → AI zone** (the lead agent's context) | One person's technical trail for one support case (a failed sign-in, an undelivered code, a missing account), read by the email, phone or user id the owner or support sends (release pipeline spec `2026-10-16-release-pipeline-off-workstation-en` §5 «Prod read verbs.» `case`). | Fixed technical columns of the named `PROD_CASES` entries only, over a window of at most 30 days; identifiers masked box-side in the entry's SQL — an email as its first character + `***@domain`, a phone as its last 2 digits, an IP as its /24 (IPv6 /48), a session id as its 8-character prefix. **Never** names, a full email or phone, free text, message or content bodies, payment data, tokens or codes. Legal precondition: the operator's (Doctor.School's) cross-border notification to RKN (152-FZ art. 12). The verb ships and is verified on a synthetic test account the lead creates (not a staff member, not a doctor); reading any real person waits for the owner's confirmation that the notice is filed, recorded on the RKN-notice gate Issue #4336. | The entry's fixed SQL (a root-owned installed file, run inside a read-only transaction) + the catalogue test in `tools/deploy/ds-deploy-entrypoint.test.mjs`, which fails on an undeclared column, a window over 30 days or an identifier not of its masked shape. The person reference reaches the box only encrypted and is checked there against its own pattern. | One root-owned box journal line per read (`logger -t ds-read-case`): GitHub run id, entry name, the `identifier_hash` of the reference (keyed HMAC, the same value as in `audit_ledger`; an unkeyed hash of a phone or email is reversible, #141), row count, exit code — never the reference. Host journals reach Loki, so who read whose trail and when survives the run. | Tech Lead            |

**Ingress of channel #10.** None: Telegram cannot open a connection to the RF hosting network, so the API long-polls `getUpdates` over this outbound channel, one API instance at a time, and no Telegram route is exposed on the public API host; `deleteWebhook` (keeping the pending updates) removes any webhook a bot had, since the two are mutually exclusive. Only the update types `channel_post` and `edited_channel_post` of channels listed and switched on in the admin source list are processed; the raw update is not stored beyond its processing, and only card data is kept (048 design «Slice 2»).

**Ingress of channel #11.** The VK Callback API delivers community events to `POST /v1/integrations/vk/callback` on the same public API host and port 443. The secret travels in the JSON body (`secret`), so the route reads the body (bounded at 1 MB) and accepts an event only when `secret` equals the configured callback secret (constant-time compare) and `group_id` is bound to a source listed and switched on in the admin source list; the `confirmation` event (with no `secret` or the right one) is answered with the configured confirmation string only when its `group_id` is bound to a listed source, switched on or not; only `wall_post_new` and `video_new` are processed; the raw event is not stored beyond its processing, and only card data is kept (048 design «Slice 3»). The Callback server is configured by a community administrator in the VK community settings, so the platform holds no community key.

**Person reference of channel #12.** The reference — a normalised lower-case email, an E.164 phone or a user UUID — never appears in plaintext in a public workflow input, log or artifact: `pnpm prod:case <name> <ref>` CMS-encrypts it to the box recipient certificate `infra/deploy/keys/prod-case-box.pem` (the same `openssl cms` AES-256-GCM envelope as the read results), whose private half is generated on ds-api-prod root-side by the first converge that finds it absent and never leaves the box; its certificate is published back through the read path (the plaintext verb `case-recipient`) and committed by the lead in a PR, as for the api-box secret intake key (`api-secret-recipient`). The box decrypts it, checks it against its own pattern (email | E.164 | UUID) and runs the entry; a reference that matches no person answers `{found:false}`, not an error. The answer leaves the box encrypted to the operator's result key like every prod read answer, and the lead agent reads its plaintext — that reading is the cross-border transfer this channel approves.

Forward reference for channel #1 (AI provider egress): any runtime LLM flow with tool use or untrusted user content MUST follow the **dual-LLM mandatory pattern** — Quarantined LLM ↔ Privileged LLM split, symbolic references. See **ADR-0010** plus design spec **`2026-05-18-ds-platform-dual-llm-pattern-design`**. `@ds/pii-filter` remains the first defensive layer; dual-LLM is the second (preventing prompt-injection escalation into actions).

### 2.3 Denied channels (until separate decision)

| Channel                                                | Why denied                                                                                                       | Reconsideration condition                                                                     |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **External telemetry SaaS** (Sentry SaaS, Datadog, …)  | Outside-RF; stack traces contain PD. GlitchTip self-hosted covers the need.                                      | If GlitchTip is insufficient — separate ADR.                                                  |
| **External analytics SaaS** (GA, Mixpanel, Amplitude)  | Outside-RF; events carry user behavior data. Self-hosted Plausible / Umami / Matomo are acceptable alternatives. | Self-hosted is available; external — separate ADR.                                            |
| **External CDN / WAF** (Cloudflare and any RF-blocked) | [[feedback_rf_blocked_services]]                                                                                 | Never (permanent deny).                                                                       |
| **Public LLM playgrounds / chat UIs** for debugging    | Sanitization cannot be guaranteed.                                                                               | Never; debugging only via approved channel #1.                                                |
| **Screenshots in crash reports** (mobile / web)        | Impossible to guarantee no PD in the UI screenshot.                                                              | GlitchTip configured without attachment support; mobile crash reports without UI screenshots. |

### 2.4 Enforcement

**CI gates** (blocking on PR):

- `tools/pii-scanner-precommit` — regex + AST on staged code. Runs locally (pre-commit) and in CI.
- `tools/audit-egress-channels` — verifies that every outbound HTTP call in code targets an allowlisted endpoint (regex match on base URL). A new external endpoint → CI fail → requires ADR update.
- `drizzle-kit check` + `lint-retention` (see ADR-0009 §10) — ensures PD fields are correctly classified for erasure propagation.

**Runtime sanitizers** (loaded at startup):

- `@ds/pii-filter` (sanitizer for AI-zone calls).
- GlitchTip `beforeSend` hook.
- OTel processor (trace attribute allowlist).
- Loki promtail processors.

**Quarterly audit:**

- Review git history for violations of the approved channel list.
- Review egress logs (audit_ledger sub-class `ai_egress`) for anomalies.
- Re-run red-team tests against every approved channel.

**Kill switch:**

- Per-channel feature flag in `.github/agents-config.json` (ADR-0007 §2.11) for channel #1 (AI-related). For channels #2, #6, #7, #8, #9 — environment-level disable via config. Channel #10 — environment-level disable by unsetting the bot token (no poller then runs and nothing is called), plus a per-channel switch-off in the admin source list. Channel #11 — environment-level disable by unsetting `VK_SERVICE_KEY`, `VK_CALLBACK_SECRET` or `VK_CALLBACK_CONFIRMATION` (the callback route then answers `404` and nothing is called), plus a per-community switch-off in the admin source list. Channel #12 — environment-level disable by revoking the `production-read` read key, or by removing the case-reference key from ds-api-prod (`case` then refuses with exit 3 until the next converge generates a new key pair, whose certificate no client holds until the lead commits it in a reviewed PR); an entry leaves `PROD_CASES` by a reviewed PR.

### 2.5 Cross-zone messaging contract

See **ADR-0009 §2.7 + design spec §8** for PD lifecycle. Common principles:

- **Schema-first:** every event type has an explicit JSON schema (Zod) with allowed fields.
- **Pseudonymization:** subject identifiers — hashed with pepper, not raw.
- **Idempotency:** `event_id`, consumer-side dedup.
- **At-least-once:** outbox pattern (Postgres → RF-zone publisher → AI-zone subscriber).
- **Ack required:** consumer emits an ack event, producer marks the outbox row as confirmed.
- **Audit:** both zones log emit + consume + ack.
- **Erasure event:** `erasure.subject_erased.v1`. `erased` means subject-derived vector/corpus payloads become unreadable and their rows receive lifecycle status + `deleted_at`; the subscriber never physically deletes an application-owned Postgres row. The event name is adopted before implementation, so there is no legacy `subject_purged` wire contract to preserve.

---

## 3. Alternatives considered

### 3.1 Per-ADR egress rules (distributed approach)

**Rejected.** Spreading the rules across ADR-0007 (AI), ADR-0008 (GitHub), ADR-0006 (docs/SSOT) leads to inconsistent enforcement. An AI agent adding a new external API does not know which rules to check. A cross-cutting policy is the only workable format.

### 3.2 "Just don't send PD" (no formal enforcement)

**Rejected.** AI agents routinely add `console.log(user)` or `Sentry.captureException(err, { extra: { user } })` — that is the norm outside compliance-bound systems. Without CI enforcement the rule does not hold.

### 3.3 Full air-gap of the RF zone

**Rejected.** Full air-gap makes AI-agent driven development impossible (GitHub, AI providers — all outside-RF). We accept the compromise: dev tooling may leave the RF zone; PD leaves it only through channel #12 (§2.2), masked, under the operator's cross-border notification to RKN.

### 3.4 Service mesh + L7 egress proxy

**Deferred.** Istio / Linkerd / Cilium egress gateways are more powerful than application-level sanitizers, but they require Kubernetes (absent pre-pilot, see tenancy design). Re-evaluate if we move to k8s in Phase 1+.

---

## 4. Consequences

### Positive

- One archetype document for AI agents / engineers / compliance: "what can / cannot be sent outside."
- CI gates turn policy into enforced reality, not "trust the dev."
- Cross-zone messaging contract — now architecturally defined, not ad-hoc.
- Quarterly audit + red-team — provides a regulatory-defensible answer to "how do you prevent leakage."
- Engineering-readiness BLOCKER "dual-LLM PII filter" (see DSO-63 mini-H) now has architectural footing.

### Negative / costs

- `@ds/pii-filter` + sanitizer tooling — implementation cost ≈ 1 week backend + 1 week CI tooling.
- Quarterly audit job — operational cost (4 hours / quarter).
- Every new external endpoint requires a revision of this ADR (overhead, but by design).

### Downstream dependencies

- **ADR-0009 §2.7 (cross-zone erasure)** — uses the concrete event type from §2.5 of this ADR.
- **ai-stack-design §6** — must reference §2.2 channel #1.
- **engineering-readiness §3** — telemetry policy (#12) embeds sanitizers from §2.4 of this ADR.
- **repo-strategy-design** — GitHub vendor risk note (DSO-63 #14) references §2.2 channel #2.
- **048 materials feed, slice 2** (`specs/features/048-materials-feed/048-design.md` «Slice 2 — Telegram channel connector», EARS-24…EARS-36) — the Telegram connector implements §2.2 channel #10 and its ingress.
- **048 materials feed, slice 3** (`specs/features/048-materials-feed/048-design.md` «Slice 3 — VK connector», EARS-38…EARS-52) — the VK connector implements §2.2 channel #11 and its ingress.
- **Release pipeline spec §5 «Prod read verbs.» `case`** (`specs/tech/2026-10-16-release-pipeline-off-workstation-en.md`, #4330) — the `case` verb and its `PROD_CASES` entries implement §2.2 channel #12.

---

## 5. Deferred / Open Questions

- **OQ-EG-1:** PII filter implementation: regex-based vs ML-based (entity recognition). Pre-pilot — regex (deterministic, simple, fast). Pilot+ — ML may be required for complex cases (free-text input). **Resolution:** regex pre-pilot, evaluate ML at pilot kick-off.
- **OQ-EG-2:** The cost ledger accumulates aggregate token counts. Statistical attacks could reveal who uses AI. **Resolution:** for pre-pilot — accept the risk; the ledger audience is internal. For scale — add noise injection.
- **OQ-EG-3:** Cross-zone messaging — does it need a separate security perimeter (VPN, mTLS, dedicated VPS)? **Resolution:** mTLS pre-pilot (cheap, standard); dedicated VPN — pilot+ if volume grows significantly.

---

## 6. Cross-references

- **Plane:** DSO-63 finding #13 (parent), #12 (telemetry), #5/#6 (PD lifecycle).
- **ADR:** ADR-0007 (AI zone), ADR-0008 (GitHub), ADR-0009 (PD lifecycle, erasure propagation).
- **Specs:** `ai-stack-design §6` (sanitizer pattern), `engineering-readiness §3` (telemetry classification, §5 dual-LLM blocker), `048-design.md` «Slice 2» (channel #10), «Slice 3» (channel #11).
- **Source:** `outputs/2026-05-18-ds-platform-external-validation-findings.md`.
- **Memory:** [[feedback_rf_blocked_services]], [[feedback_docs_as_ssot]].
