---
title: "ADR-0001 — Identity / Auth / RBAC для DS Platform [RU]"
description: "DS Platform — самостоятельная платформа, заменяющая текущий Bubble + Directual + Supabase стек. Нужна identity-инфраструктура, поддерживающая:"
lang: ru
---

> **EN:** [`0001-identity-provider-shortlist-en.md`](./0001-identity-provider-shortlist-en.md) · **RU (this)**

# ADR-0001 — Identity / Auth / RBAC для DS Platform

**Дата:** 2026-06-02 (текущая редакция; полная история эволюции — в `git log`).
**Статус:** Accepted — IdP = Zitadel
**Связан с:** Plane DSO-25 (`0a8f2276-956f-4f4e-9134-2f197ff4bab8`), milestone DSO-24, DSO-63 (внешняя валидация), DSP-209 (IdP финальный выбор)
**Design spec:** `apps/docs/content/adr/0001-identity-provider-shortlist-design-ru.md`

---

## Context

DS Platform — самостоятельная платформа, заменяющая текущий Bubble + Directual + Supabase стек. Нужна identity-инфраструктура, поддерживающая:

- ~10–65k существующих врачей (миграция из Directual) + рост до 1M MAU в v3.
- 9 product-ролей (PRD §13) + admin/operational-роли (целевая модель — продуктовая задача, **не 1:1 миграция** 7 ролей из Directual), multi-role per user.
- email + phone + magic-link + 2FA (TOTP/SMS).
- РФ-OAuth (VK ID, Yandex ID, Telegram) с v2; Apple Sign-In с v3 при iOS App Store distribution.
- Headless UI на нашем домене (не IdP-hosted login pages).
- 152-ФЗ — hosting в RF, ПД врачей не покидают RF-контур.
- AI-agent driven разработка — стек должен быть LLM-friendly.
- Эксплуатация командой 1–2 человек.

## Decision

### 1. RBAC = гибрид

- IdP хранит coarse roles в v1: `guest`, `doctor_guest`, `doctor`, `legacy_admin`, `platform_admin` (минимизация — остальные группы из 9 product-ролей добавляются инкрементально по мере появления функционала: `expert/moderator/support/investor` в v2, `clinic_admin` в v3).
- Целевая admin/operational-ролевая модель — параллельный продуктовый track (не блокер identity-слоя).
- Backend хранит fine-grained и object-level permissions + domain audit log (append-only, 3-летняя ретенция).
- JWT claims минимальные: `sub`, `roles[]`, `mfa`, `sid`, `iat`, `exp`, `jti`. Никаких `permissions[]` в токене.
- PD lifecycle, consent, retention, erasure — см. ADR-0009.

### 2. UI — headless для credentials, near-headless для social

- Credentials (login/register/reset/MFA/magic-link) — формы на `doctor.school` через IdP headless API.
- Social — classic OAuth Authorization Code Flow + PKCE с redirect через `auth.doctor.school` (наш subdomain). 1-сек видимый hop под нашим брендом.
- **Zitadel Login v2 — рассмотрен и отклонён для credentials.** Zitadel поставляет self-hosted MIT Login v2 (Next.js поверх Session API), который сократил бы объём кастомного UI-кода, но требует redirect-хопа на auth-субдомен — что противоречит выбранным выше seamless inline-формам для _credentials_ (redirect-модель принята только для _social_). Headless inline-формы сохраняют выбранный UX, а auth-примитивы в любом случае остаются нативными. Зафиксировано, чтобы выбор не пере-обсуждался; пересмотр потребовал бы ревизии этого раздела.

### 3. Identifiers = dual + UUID PK

- UUID — единственный FK-ключ.
- Phone и email оба unique, оба login-методы.
- Phone-first UX на mobile/doctor-flow, email-first на admin/expert-flow.
- CHECK constraint `phone OR email NOT NULL`.

### 4. Auth-методы v1

email+password, email+magic-link, phone+SMS-OTP, biometric unlock (mobile, локальный):

- **MFA TOTP обязательно** для `expert / clinic_admin / investor / platform_admin`.
- **MFA SMS acceptable trade-off** для `moderator / support` в v1 (low-cardinality, low ops-capacity); upgrade на TOTP в v2.

### 5. OAuth — phased rollout

| Этап          | Providers                            |
| ------------- | ------------------------------------ |
| v1            | — (без social)                       |
| v2            | VK ID, Yandex ID, Telegram Login     |
| v3 mobile     | + Apple Sign-In (если iOS App Store) |
| По требованию | Max ID, Google                       |

Обоснование откладывания: v1 user-base ≤200 из существующей Doctor.School базы — у всех уже email-аккаунты, social не даёт incremental conversion. Решение остаётся переоткрываемым, если product-команда даст evidence-обоснование на A/B прототипа.

**Account linking требует verified-email с обеих сторон** (защита от pre-auth account takeover, CVSS 9.0+). См. spec §6.2.

### 6. Tokens — OAuth 2.0 BCP (RFC 9700)

- Access: JWT 15 мин, RS256/ES256.
- Refresh: opaque, rotating single-use, **30d web / 14d mobile** (пересмотрено с 90d).
- **PKCE обязателен** для public clients (mobile + SPA web).
- **Sender-constrained refresh для mobile:** device-id binding в v1, DPoP (RFC 9449) — в v2.
- Session store: Redis, server-side. Force-logout = DELETE session.
- **Two-tier validation:** JWT fast-path для ≥99% запросов (read + low-stakes write); IdP `/introspect` (RFC 7662) для <1% high-stakes endpoints (payments, AU withdrawal, role-change, admin mutations, PII export).
- **Step-up authentication** для действий повышенного риска (admin user-management writes, account/erasure execution, payment-method change, MFA change, role grant/revoke, logout-all) — отдельный elevated session со свежим MFA, TTL 30 мин, claim `acr=mfa-fresh`. Полная политика — §10.
- Mobile storage — Keychain/Keystore; web — HttpOnly + Secure + SameSite=Lax cookie с `__Host-` prefix (НЕ localStorage). **Каждое приложение держит свою host-only session cookie**, scoped только на свой origin. Непрерывность между двумя витринами (`doctor.school`, `academy.doctor.school`) — Zitadel как сервер авторизации плюс собственный хост входа `login.doctor.school`: каждая витрина — конфиденциальный OIDC-клиент, чей интерфейс входа — этот хост, хост отрисовывает наши собственные формы и держит одну общую браузерную сессию на браузер, каждая витрина выпускает свежую сессию из кода авторизации Zitadel (PKCE, точный `redirect_uri`, аутентификация клиента), а **один выход** завершает на сервере общую сессию и каждую связанную с ней сессию витрин. Поток, доказательство, почему не подходят ни размещённый вход Zitadel, ни собственный обмен кодом на `api.doctor.school`, и двенадцать обязательных требований безопасности (RFC 9700, OIDC Core, OIDC Back-Channel Logout) — ADR-0015 §4. Хост админки вне механизма: его сессия под TOTP (фича 011) никогда не создаётся из сессии витрины и не создаёт её. Shared cookie через границы trust-zone (например, `__Secure-ds_session` на `.doctor.school`) отвергается: same-origin XSS или subdomain takeover в любом субдомене скомпрометирует admin-сессию, а стандартные mitigations (fingerprint binding, CSRF double-submit) обходятся same-origin XSS.
- **Fingerprint binding (обязательно):** метаданные сессии ОБЯЗАНЫ содержать стабильный client fingerprint = hash(UA + IP /24 + accept-language); при mismatch сессия инвалидируется и пользователь проходит re-auth через IdP. Общая сессия хоста входа из ADR-0015 §4 привязана так же, а её сессия Zitadel несёт тот же 30-дневный потолок веб-сессии как явный `lifetime`. Это не защита от same-origin XSS (см. выше), а базовый барьер против replay украденной cookie с другого network/UA.
- JWKS rotation — graceful overlap window 24ч.

### 7. Security baseline (mandatory for v1)

- Rate limiting: per-user (10 попыток / 15 мин, прощается при успешном login или password-reset-complete), per-IP (20 / 15 мин), per-ASN (100 / hour).
- SMS toll-fraud защита: per-phone (3/hour) + per-IP (10/hour) + per-ASN (100/hour) + **global daily budget circuit-breaker** (≤2000 SMS/день).
- Подбор пароля ограничивается частотой, а не блокировкой: блокировка по паролю в IdP выключена (`maxPasswordAttempts = 0`), потому что блокировка завершает все сессии человека, а вызвать её может любой, кто знает адрес (OWASP WSTG weak lock out; NIST SP 800-63B §5.2.2 предпочитает throttling). Подбор ограничивают окна per-user / per-IP / per-ASN выше и CAPTCHA; срабатывание окна per-user отправляет человеку одно письмо-уведомление на каждое сработавшее окно. Срабатывание окна записывается в аудит один раз на окно как `auth.login.failure` с reason `throttled` (включая admin-tier). Второй фактор администратора сохраняет собственную блокировку (10 неудачных проверок / 30 мин, 011 EARS-7).
- Refresh token theft detection: re-use → invalidate цепочки (RFC 6819).
- Email/phone enumeration protection: idempotent responses на login/reset/register с timing delta ≤50ms. Это (вместе с rate-limit выше) — **наш** backstop, а не единственная линия защиты: Zitadel неоднократно выпускал обходы login-UI enumeration, где его собственная защита «ignore unknown usernames» давала сбой — флаг соблюдался непоследовательно (CVE-2024-41952), страница «select account» (CVE-2025-57770) и endpoints password-reset + Login UI V2 (CVE-2026-23511). **Definition of Done для любого деплоя Zitadel: пин на релиз, пропатченный против всех трёх — ≥ 4.9.1 (ветка v4) или ≥ 3.4.6 (ветка v3).**
- CAPTCHA: **Yandex SmartCaptcha** (RF-доступная; hCaptcha/reCAPTCHA deprecated в РФ).
- CSRF protection + cookie security profile (`__Host-` per app, no shared cookies между субдоменами — см. §6; полный security profile описан здесь, не дублируется во frontend-spec).
- **Content Security Policy (CSP) profile-per-zone** — обязательная защита от XSS/clickjacking, дифференцирована по уровню чувствительности зоны:

| Zone                          | Профиль              | Особенности                                                                                                                                                   |
| ----------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `admin.doctor.school`         | strictest            | `default-src 'self'`; no `unsafe-inline`, no `unsafe-eval`, no 3rd-party origins (включая analytics); strict nonce-based script-src; `frame-ancestors 'none'` |
| `portal.doctor.school` (app)  | standard             | `default-src 'self'`; allow Centrifugo WS endpoint, Timeweb CDN, Sentry, разрешённые embed origins (видео-провайдеры из CMS); nonce-based scripts             |
| `doctor.school` (promo SSG)   | relaxed              | разрешает analytics (Plausible self-hosted), pixel-marketing endpoints (если будут); все равно no `unsafe-eval`; `frame-ancestors 'none'`                     |
| `docs.doctor.school`          | Fumadocs default     | поверх — наш `report-uri`; никаких исключений для admin/portal/promo                                                                                          |
| `cms.doctor.school` (Payload) | strict (admin-level) | по аналогии с admin; редакторы внутри VPN/IdP только                                                                                                          |

Cross-zone constraints: все профили отдают `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`. CSP-violations со всех зон уходят на единый `csp-report-collector` endpoint (`apps/api/`-level), пишутся в `audit_log` + alerting в Sentry на pattern-spikes. Admin zone дополнительно отдаёт `Permissions-Policy: geolocation=(), microphone=(), camera=()`. Конкретные `default-src` / `script-src` / `style-src` / `img-src` / `connect-src` / `frame-ancestors` / `form-action` / `report-uri` directives — frontend design spec §3.2 + §3.2.2; они могут эволюционировать как operational change, но изменение профилей-зон или релакс-уровней требует новой редакции ADR.

- PII в логах маскируется; полные значения только в шифрованном audit log с RF-resident KMS.
- Полный список обязательных auth audit-событий — spec §7.3.

### 8. IdP — Zitadel

**Решение.** IdP для DS Platform — **Zitadel** (2026-05-25, DSP-209).

**License discipline (AGPL 3.0).** Zitadel сменил лицензию Apache 2.0 → AGPL 3.0 в 2025. Source-disclosure обязательство (§13 AGPL) срабатывает ТОЛЬКО при патче исходников Zitadel с network-доступом для юзеров. Для self-host без модификаций практическая разница с MIT = 0. Норма:

- ✅ Разрешено: deploy, configure, integrate via API/gRPC/REST, custom Actions (JS-хуки в Zitadel — application code, не модификация исходников), кастомный фронт, branding.
- ⚠️ Триггер AGPL §13: патч в src Zitadel → обязаны offer modified source юзерам, которые взаимодействуют через сеть (public git mirror покрывает).
- 🛡 Дисциплина: баги фиксим upstream PR'ом или обходим через Action/config; src не патчим. Это часть Definition of Done для любого Zitadel-related PR.

**Known trade-offs.**

- Magic-link: кастомом строится только транспорт кликабельной ссылки поверх session API — сам одноразовый секрет нативен (`otp_email`); кастомная часть — это обёртка-ссылка и её доставка по email (не core-фича Zitadel, GitHub #2075). Security-review обязателен для link-формы.
- Self-hosted база Zitadel ~13.4k★ — в v1 ≤200 юзеров не давит; пересмотр триггерится только если в v2+ возникнут production-проблемы зрелости.

**Операционный fallback.** Keycloak при критических проблемах с Zitadel в v1 (наиболее зрелая OSS-альтернатива).

**Consequences.** DSP-157 (local-dev compose IDP) разблокирован.

### 9. Миграция из Directual — hard domain cutover (изменено 2026-05-18, DSO-63 #4)

**Модель:** жёсткое переключение DNS/auth-redirect с Directual на новый стек. Юзеры физически не имеют доступа к Directual после переключения. **Никакого dual-system PII периметра не существует** — БД мигрируется единократно, legal-доступ только в новой системе.

- **Pre-cutover** (Phase 0 discovery, 2–3 недели): count + hash format + consent re-acquisition strategy. PD export из Directual → staging новой системы (encrypted at rest, restricted access).
- **Hash-compatibility decision:** старый bcrypt cost compatibility check → решение «use-as-is» (silent first-login) или «forced password reset» (magic-link на первый логин). Решается до cutover.
- **Notification campaign:** трёхэтапная (T-14d / T-3d / T-0) email + SMS-уведомления о переключении домена и first-login требованиях.
- **Cutover window** (часы): DNS / auth-redirect перенаправляются на новый стек. Directual блокирует пользовательский доступ (read-only либо off). Финальная синхронизация delta (если применимо).
- **First-login flow** на новом стеке: магик-линк/SMS-OTP → consent re-capture (per-purpose, версия v1, см. ADR-0009) → (опционально) password set.
- **Sunset criteria:** Directual окончательно выключается при достижении X% активных пользователей через новый стек (target ≥50%) ИЛИ при истечении 120 дней с момента cutover (whichever first). Подписывается data deletion certificate с legal sign-off.

**Operational artifact:** `Directual hard cutover runbook + first-login spec` — DSO-задача (см. DSO-63 findings #4), готовится до момента готовности нового стека.

**MFA bootstrap для legacy admin** — отдельный flow elevated-session magic-link → принудительный TOTP/SMS enrollment в 7-дневное окно, иначе manual unlock через support (spec §8.5).

### 10. Live-ревалидация authority и step-up для high-risk actions

Базовая session, выданная после первичного login (§6), несёт общий security level, единый для read- и write-операций любого назначения, и является _кэшированным_ утверждением о principal'е: оно было истинным в момент login и воспроизводится неизменным до истечения session. Для действий повышенного риска — деструктивных admin-операций над пользователями (role grant/revoke, lock, erasure-execute), approval erasure-плана по ADR-0009, account-level deletion / erasure-request от subject'а, payment-method change, изменения MFA, инициирования PD export, logout-all — этого кэшированного общего level недостаточно по двум независимым осям:

- **Authority могло исчезнуть.** Аккаунт мог быть отключён, а grant `platform_admin` отозван на IdP секунды назад; session не скажет об этом ничего до собственного истечения.
- **Presence могло устареть.** Атакующий с украденной long-lived session не должен иметь возможности выполнить катастрофическое действие без свежей re-аутентификации.

На каждую ось отвечает своя декларация на endpoint'е; обе несёт **endpoint-authorization-matrix**, и обе исполняет один глобальный guard (`AdminAuthorityGuard`), а не код в каждом handler'е — утверждение полноты состоит в том, что ни один handler _не может_ их обойти, а соглашение такой гарантии не даёт.

**Authority: `@Authz({ revalidate: "live" })` (колонка matrix `revalidate`).** До входа в handler backend спрашивает IdP, держит ли principal требуемый grant, используя СОБСТВЕННЫЙ service-credential поверх обёрнутого IdP session id. Ни access-, ни refresh-token пользователя при этом не читается и не хранится — admin-session token-free по построению (§6.1), и эта проверка сохраняет это свойство. Вердикт — один из четырёх, отображение нормативно:

| вердикт                    | ответ                                                                  |
| -------------------------- | ---------------------------------------------------------------------- |
| активен, grant на месте    | handler выполняется                                                    |
| session исчезла / inactive | `401` `errorCode: ADMIN_SESSION_REQUIRED`                              |
| grant отозван              | `403` `errorCode: PLATFORM_ADMIN_REQUIRED` (или `PD_OFFICER_REQUIRED`) |
| provider недоступен        | `503` `errorCode: IDP_REVALIDATION_UNAVAILABLE`                        |

Строка `unavailable` — несущая, а не оборонительная формальность. Любой сбой провайдера — transport error, timeout, `429`, `5xx`, отклонённый service-token, отсутствующий config, некорректный payload — обязан приходить как `503`, никогда как отказ по credential. Реализация, схлопывающая их в `401`, превратила бы кратковременный сбой IdP в «ваша сессия истекла» одновременно для всех администраторов и приучила бы операторов отвечать на аварию повторным логином.

**Presence: `@Authz({ stepUp: true })` (колонка matrix `step_up`).** Нормативный список step-up endpoints — это проекция matrix по строкам с этим флагом; `step_up` ортогонален и виду `auth_check`, и `revalidate`, поэтому это независимый boolean, а не режим auth-check. Поскольку admin-tier не держит access-token, elevated state — не claim `acr`: сервер записывает момент проверки MFA в саму session-запись при её создании, а guard требует, чтобы этот timestamp присутствовал и укладывался в **30 минут**. Отсутствующий timestamp читается как УСТАРЕВШИЙ — fail-closed, никогда не «считаем, что было недавно». При неуспехе — `401` с телом Problem Details, несущим `errorCode: STEP_UP_REQUIRED` и `stepUpUrl`, адрес повторной элевации оператора. Этот контракт ошибки нормативен; frontend и mobile обязаны его обрабатывать.

**Порядок нормативен: authority старше presence.** Live-вердикт берётся ПЕРВЫМ, проверка свежести — второй. Оператору, у которого аккаунт отключён или grant отозван, говорят именно это (`401 ADMIN_SESSION_REQUIRED` / `403 …_REQUIRED`), а не отправляют переподтверждать credential, который больше не действует, — обратный порядок заканчивается тем, что администратор с отозванным доступом успешно проходит MFA и только после этого получает отказ.

**Где выполняются проверки.** Обе — на уровне guard, поэтому любой отказ предшествует валидации запроса, резервированию idempotency-ключа, любой загрузке в object storage и любой audit-записи. Свойство «отказы предшествуют всей работе» следует из позиции в pipeline запроса, а не из аккуратных ранних возвратов, повторённых в каждом handler'е.

**Session lifetime после step-up.** Elevated state — свойство серверной session-записи, не отдельная session и не claim в token'е. Базовая session (§6) продолжает существовать независимо; 30-минутное elevated-окно просто истекает, и следующий high-risk action заново требует step-up. Step-up не продлевает базовую session expiration.

**IdP requirements.** Service-аутентифицированные чтения session, пользователя и grants поддерживаются Zitadel (§8), как и `prompt=login` + custom `acr_values` для тех поверхностей, которые по-прежнему аутентифицируются через OIDC-flow.

**UX implications.** Admin-консоль обязана перехватывать `401 STEP_UP_REQUIRED`, отправлять оператора на `stepUpUrl` без потери текущего контекста и после возврата повторять исходный запрос. Она также обязана отличать `503 IDP_REVALIDATION_UNAVAILABLE` от отказа по credential в том, что показывает: правильное действие там — retry, а не повторный вход. Серия step-up-операций в пределах 30-минутного окна не требует повторной аутентификации (UX-критично для admin-консоли).

**Audit.** Каждая step-up попытка (success + fail) обязана писаться в `audit_ledger` (ADR-0003 §6, ADR-0009 §2.4 — audit class `auth.step_up.{requested,succeeded,failed}`) с полями `user_id`, `endpoint`, `acr_before`, `acr_after`, `mfa_method`, `ip24` (замаскированная сеть вызывающего — IPv4 `/24`, IPv6 `/48`; полный IP клиента не пишется никогда), `ua`. Полный список auth audit-событий — identity-auth-rbac-design §7.3.

**Forward references:**

- **endpoint-authorization-matrix-design** — per-endpoint колонки `step_up` и `revalidate`; оба списка endpoints — проекции matrix по помеченным строкам.
- **identity-auth-rbac-design** — механизм элевации и контракт отказа (§7.1).
- **backend-core-design** — middleware-stack (CI-проверка полноты: каждая admin-мутация либо объявляет `revalidate: "live"`, либо присутствует в письменном реестре исключений).
- **ADR-0009 §2.4** — audit class регистрация для step-up событий.

### A1 — Live-ревалидация проверяет grant, под которым действует вызывающий; `403 EVENT_REGISTRAR_REQUIRED` (2026-09-28, PR #2395)

**Context.** §10 работает в production (#1304): каждый маршрут с `revalidate: "live"` спрашивает IdP о `platform_admin` (или `pd_officer`), а таблица вердиктов знает только эти два кода `403`. Фича 044 добавляет первую live-запись, доступную регистратору, — ручную регистрацию со стойки в админке (044 EARS-35), привязанную к одному событию (044 EARS-38); у сессии только-регистратора нет `platform_admin`. Спрашивать там IdP о `platform_admin` значило бы отказывать каждому регистратору; пропустить ревалидацию — оставить отозванный grant регистратора рабочим до истечения сессии.

**Decision.**

- **Какой grant ревалидируется.** IdP спрашивают о grant'е, под которым действует вызывающий: `pd_officer` на строке, которая его называет; на строке, допускающей также `event-registrar`, — `event-registrar` для сессии без `platform_admin` и `platform_admin` для сессии, которая его держит; `platform_admin` на всех остальных строках.
- **Новая строка таблицы вердиктов.** Grant отозван, случай `event-registrar` → `403` `errorCode: EVENT_REGISTRAR_REQUIRED`, рядом с `PLATFORM_ADMIN_REQUIRED` и `PD_OFFICER_REQUIRED`.
- **Ревалидация никогда не расширяет доступ.** Она выбирает только, о каком grant'е спросить IdP, и никого не допускает. Допуск по-прежнему решают проверка `roles` маршрута и привязка к событию (`EventGrantPolicy.assertEventAccess` по `event_role_grants`, 044 EARS-38). Сессию только-регистратора на строке, не допускающей `event-registrar`, спрашивают о `platform_admin` и отказывают.
- **Обе роли, `platform_admin` отозван.** Сессию с обеими ролями всегда спрашивают о `platform_admin`; если IdP его отозвал, ответ — `403 PLATFORM_ADMIN_REQUIRED`, даже когда grant регистратора сохранился. Это fail-closed: новый вход даёт сессию только-регистратора с его ограниченным охватом.
- **Без изменений.** Строки `401 ADMIN_SESSION_REQUIRED` и `503 IDP_REVALIDATION_UNAVAILABLE` не зависят от роли, порядок по-прежнему authority до presence (step-up).

**Consequences.** Регистраторы получают live-ревалидацию на записи со стойки без расширения доступа. Admin-консоль обязана трактовать `403 EVENT_REGISTRAR_REQUIRED` как отказ по credential (нет доступа), никогда как повод для retry; это обязывает форму регистрации на стойке в админке.

**Why now.** PR #2395 (#2382) выпускает маршрут регистрации со стойки с `revalidate: "live"` — первую live-запись, доступную регистратору, — и нормативная таблица выше иначе противоречила бы работающему коду.

**Open follow-up.** Форма стойки в админке (следующий слой #2382) отображает `403 EVENT_REGISTRAR_REQUIRED` как «нет доступа», а `503 IDP_REVALIDATION_UNAVAILABLE` — как retry.

**Affects.** 044 EARS-35 / EARS-38; #1304; спека 011 admin session, design §9 (Endpoint-authz — the raised floor); `apps/api/src/authz/README.md` (таблица live-ревалидации); `apps/api/docs/endpoint-authz-matrix.md` (колонка `revalidate`).

### A2 — Per-IP-окно auth разделено по виду двери: проверка считает неудачи, двери отправки — своё окно 60 / 15 мин (2026-10-07, #2684)

**Context.** Per-IP из §7 (20 / 15 мин) работает в production как одно окно на все auth-двери (003 EARS-13). Вход по коду тратит две единицы (запрос кода + отправка кода), поэтому врачей за одним больничным адресом ограничивало примерно после десяти входов. Общие публичные адреса (больница, зал конгресса, CGNAT оператора) — реальная форма использования; приём заявок конгресса уже рассчитан на неё — 60 / 15 мин (044 EARS-1).

**Decision.**

- **Двери проверки** (вход по паролю, вход по коду, verify регистрации, password-reset-complete): успешный запрос возвращает одну потраченную им per-IP-единицу — только свою, окно никогда не очищается. Поэтому per-IP-окно считает неудачные проверки, 20 / 15 мин / IP; успехи действующего аккаунта между неудачами не покупают лишних неудачных попыток.
- **Двери отправки** (запрос кода, register, повторная отправка, запрос password-reset, погашение ссылки-передачи): каждый запрос тратит одну единицу собственного per-IP-окна дверей отправки, **60 / 15 мин / IP**.
- **Без изменений.** Per-user (10 / 15 мин, прощается при успехе), per-ASN (100 / ч, общее для обоих видов дверей), CAPTCHA, SMS toll-fraud бюджет и обобщённый throttled-ответ.

**Consequences.** Около 60 врачей за одним адресом могут войти по коду за 15 минут вместо примерно 10; граница неудачных попыток с одного адреса не меняется. Операционное переопределение per-IP двигает оба per-IP-окна.

**Why now.** Инцидент в production: общие больничные адреса упирались в обобщённый throttle на легитимных входах по коду (#2684).

**Open follow-up.** Нет.

**Affects.** 003 EARS-13 (поправка к production 2026-10-07); `apps/api/src/auth/rate-limit/`; `apps/api/src/auth/README.md` (раздел rate-limit); design §5.5 SD1.

### A3 — Программный комитет ревалидируется под собственным grant'ом; `403 PROGRAM_COMMITTEE_REQUIRED` (2026-10-08, #2437)

**Context.** A1 работает в production: live-строка, допускающая `event-registrar`, спрашивает IdP о grant'е регистратора для сессии только-регистратора. Фича 046 добавляет вторую привязанную к событию staff-роль — `congress-program-committee` (046 EARS-26), привязанную к одному или нескольким событиям строками `event_role_grants`. Смена статуса заявки комитетом (046 EARS-28) — запись с `revalidate: "live"`, а у сессии только-комитета нет `platform_admin`, поэтому правило A1 в нынешней формулировке отказывало бы каждому члену комитета.

**Decision.**

- **Какой grant ревалидируется.** На строке, допускающей `congress-program-committee`, сессию с `platform_admin` спрашивают о `platform_admin`; сессию без него, держащую `congress-program-committee`, — о `congress-program-committee`. Правила A1 для регистратора и `pd_officer` не меняются.
- **Новая строка таблицы вердиктов.** Grant отозван, случай `congress-program-committee` → `403` `errorCode: PROGRAM_COMMITTEE_REQUIRED`, рядом с `PLATFORM_ADMIN_REQUIRED`, `PD_OFFICER_REQUIRED` и `EVENT_REGISTRAR_REQUIRED`.
- **Ревалидация никогда не расширяет доступ.** Как в A1: допуск решают проверка `roles` маршрута и привязка к событию (`EventGrantPolicy.assertEventAccess` по `event_role_grants` для роли комитета). Сессию только-комитета на строке, не допускающей комитет, спрашивают о `platform_admin` и отказывают.
- **Нижняя граница второго фактора.** `congress-program-committee` требует TOTP, как `event-registrar` (`MFA_REQUIRED_BY_ROLE`).
- **Без изменений.** `401 ADMIN_SESSION_REQUIRED`, `503 IDP_REVALIDATION_UNAVAILABLE` и порядок authority до presence.

**Consequences.** Члены комитета получают live-ревалидацию на записи решения без расширения доступа. Admin-консоль обязана трактовать `403 PROGRAM_COMMITTEE_REQUIRED` как отказ по credential (нет доступа), никогда как повод для retry.

**Why now.** #2437 выпускает маршрут смены статуса комитетом с `revalidate: "live"` — первую live-запись, доступную комитету.

**Open follow-up.** Интерфейс решений в админке (следующий слой #2437) отображает `403 PROGRAM_COMMITTEE_REQUIRED` как «нет доступа», а `503 IDP_REVALIDATION_UNAVAILABLE` — как retry.

**Affects.** 046 EARS-26 / EARS-28 / EARS-31; `apps/api/src/auth/admin-session/admin-authority.guard.ts`; `apps/api/src/auth/README.md`; `apps/api/docs/endpoint-authz-matrix.md` (колонка `revalidate`); `infra/dev-stand/idp/provision.sh` (seed проектной роли).

### A4 — Суперадминистратор и режиссёр трансляций ревалидируются под собственными grant'ами; `403 SUPERADMIN_REQUIRED`, `403 BROADCAST_DIRECTOR_REQUIRED` (2026-11-05, #3739)

**Context.** A1 и A3 работают в production: live-строка спрашивает IdP о grant'е, под которым действует сессия, — `pd_officer`, если строка его называет, иначе `platform_admin`, если сессия его держит, иначе event-scoped grant регистратора или комитета, который строка допускает. Фича 049 добавляет две глобальные staff-роли: `superadmin` (владеет «Доступами»; держатель всегда держит и `platform_admin`) и `broadcast_director` (жизненный цикл мероприятия и трансляции без `platform_admin`). Строки «Доступов» становятся live-строками `[superadmin]`, а сессия только режиссёра достигает live-записей мероприятия. По правилу A1/A3 суперадминистратора спросили бы о его ключе `platform_admin`, и отозванный `superadmin` оставил бы «Доступы» открытыми, а сессию режиссёра — о `platform_admin`, которого у неё никогда не было.

**Decision.**

- **Какой grant ревалидируется.** Строка, называющая `superadmin`, спрашивает IdP о `superadmin`, что бы ещё ни держала сессия; это правило проверяется первым. На строке, допускающей `broadcast_director`, сессию с `platform_admin` спрашивают о `platform_admin`; сессию без него, держащую `broadcast_director`, — о `broadcast_director`. Правила A1 для `pd_officer` и регистратора и правило A3 для комитета не меняются.
- **Новые строки таблицы вердиктов.** Grant отозван, случай `superadmin` → `403` `errorCode: SUPERADMIN_REQUIRED`; случай `broadcast_director` → `403` `errorCode: BROADCAST_DIRECTOR_REQUIRED`, рядом с `PLATFORM_ADMIN_REQUIRED`, `PD_OFFICER_REQUIRED`, `EVENT_REGISTRAR_REQUIRED` и `PROGRAM_COMMITTEE_REQUIRED`.
- **Валидатор матрицы.** Строка `revalidate: "live"` / `step_up` валидна, если её роли включают `platform_admin`, `pd_officer`, `superadmin` или `broadcast_director`.
- **Ревалидация никогда не расширяет доступ.** Как в A1: допуск решает проверка `roles` маршрута; иерархии ролей в guard нет, и суперадминистратор достигает строк `[platform_admin]` через свой ключ `platform_admin`.
- **Пол второго фактора.** Обе роли требуют TOTP (`MFA_REQUIRED_BY_ROLE`), как каждая staff-роль.
- **Без изменений.** `401 ADMIN_SESSION_REQUIRED`, `503 IDP_REVALIDATION_UNAVAILABLE` и порядок «полномочия до присутствия».

**Consequences.** Отзыв `superadmin` в IdP закрывает «Доступы» на следующем запросе, даже если `platform_admin` остаётся; live-записи режиссёра ревалидируются по grant'у режиссёра без расширения доступа. Admin-консоль обязана трактовать оба кода `403` как отказ по credential (нет доступа), никогда как повод для retry, а `503 IDP_REVALIDATION_UNAVAILABLE` — как retry.

**Why now.** #3739 поставляет ключи ролей и ветки guard'а; их потребляют строки «Доступов» `[superadmin]` и live-записи мероприятия режиссёра (049 EARS-3, EARS-7).

**Open follow-up.** Нет — admin-консоль уже отображает любой `403` как «нет доступа» (`admin-query-retry.ts`, `staff-access.ts`).

**Affects.** 049 EARS-1 / EARS-3 / EARS-7; `apps/api/src/auth/admin-session/admin-authority.guard.ts`; `apps/api/src/authz/authz.matrix.ts`; `apps/api/src/authz/README.md` (таблица live-ревалидации); `apps/api/docs/endpoint-authz-matrix.md`; `infra/dev-stand/idp/provision.sh` (seed проектной роли).

## Consequences

### Положительные

- Smena IdP в будущем дешевле — backend RBAC изолирован за тонким SSO-слоем.
- Object-level и fine-grained permissions масштабируются без cardinality explosion в IdP groups.
- Audit log живёт рядом с domain-объектами — 152-ФЗ-комплаентность по умолчанию.
- Phased OAuth rollout экономит ~неделю разработки в v1.
- UUID-PK защищает от ломки FK при смене phone/email пользователя.
- Two-tier JWT/introspection model даёт stateless-скорость 99% запросов + statefulness где материально.
- Минимизация IdP-групп в v1 (5 вместо 9) сокращает migration complexity.

### Отрицательные

- Дублирование users-таблицы (IdP + backend mirror по журналу событий Zitadel + суточная полная сверка). Требуется обработка eventual-consistency (spec §3.2).
- Two-tier validation: backend должен правильно классифицировать high-stakes endpoints; ошибка классификации → security gap или performance hit.
- Hard cutover Directual (см. §9): pre-cutover PD export требует encrypted-at-rest staging + restricted access; sunset Directual после 50% migration или 120 дней.
- MFA SMS для `moderator`/`support` в v1 — известный downgrade против NIST SP 800-63B; mitigation планируется в v2.

## Open questions (deferred)

1. Session store: внутри IdP или общий backend Redis — Phase 0 implementation.
2. Policy engine для backend RBAC (Cerbos / OPA / OpenFGA / SQL) — DSO-26.
3. SMS-провайдер РФ + failover-схема — DSO-26.
4. Apple Developer Program registration для РФ-юрлица — параллельный legal track.
5. Реальный count + hash format в Directual + consent re-acquisition план — Phase 0 discovery.
6. **Целевая admin/operational-ролевая модель DS Platform** — параллельный product-track (вне DSO-25).
7. Bot-protection provider в РФ — default Yandex SmartCaptcha, альтернативы — DSO-26.

## Deferred gaps (известны)

| Gap                                          | Owner                           | Когда                       | Статус (на 2026-05-18, DSO-63)                                                                       |
| -------------------------------------------- | ------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------- |
| Consent management подсистема                | ADR-0009 + DSO-X (PD lifecycle) | Pre-pilot launch gate       | **Closed by ADR-0009** — design spec покрывает versioning, capture, withdrawal                       |
| Right-to-erasure flow                        | ADR-0009                        | Pre-pilot launch gate       | **Closed by ADR-0009 §2.3 + §2.4** — three erasure levels + crypto-shred                             |
| ФЗ-187 (КИИ) compliance анализ               | —                               | —                           | **N/A** — DS Platform не является объектом КИИ (DSO-63 #7)                                           |
| ФСТЭК-21 + классификация ИСПДн (УЗ-3)        | DSO-X (legal track)             | Pre-pilot launch gate       | **In progress** — DSO-задача создана; архитектура спроектирована под УЗ-3 (engineering-readiness §5) |
| РКН-уведомление об обработке PD              | DSO-X (legal track)             | Pre-pilot launch gate       | **In progress** — параллельный legal track                                                           |
| HIBP Pwned Passwords check                   | DSO-26                          | v2                          | (без изменений)                                                                                      |
| Anomaly detection / impossible travel        | DSO-26 + DSO-30                 | v3                          | (без изменений)                                                                                      |
| OWASP ASVS L2/3 audit + MASVS L2 mobile      | External pen-test               | Перед v2 release            | (без изменений)                                                                                      |
| DPoP / sender-constrained refresh для mobile | DSO-26                          | v2 (v1 — device-id binding) | (без изменений)                                                                                      |
| WebAuthn / Passkeys                          | DSO-26                          | v2                          | (без изменений)                                                                                      |
| MFA upgrade `moderator`/`support` SMS→TOTP   | DSO-26                          | v2                          | (без изменений)                                                                                      |
