import { Module } from "@nestjs/common";
import { HealthModule } from "./health/health.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { ReadinessModule } from "./readiness/readiness.module.js";
import { AuthzModule } from "./authz/authz.module.js";
import { FeatureFlagsModule } from "./feature-flags/feature-flags.module.js";
import { DeliveryReconcileModule } from "./delivery-reconcile/delivery-reconcile.module.js";
import { BotProtectionModule } from "./bot-protection/bot-protection.module.js";
import { RateLimitModule } from "./auth/rate-limit/rate-limit.module.js";
import { TimingEqualizationModule } from "./auth/timing/timing-equalization.module.js";
import { LoginChallengeModule } from "./auth/login-challenge/login-challenge.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { AdminSessionModule } from "./auth/admin-session/admin-session.module.js";
import { ObservabilityModule } from "./observability/observability.module.js";
import { StorageModule } from "./storage/storage.module.js";
import { EventsModule } from "./events/events.module.js";
import { RegistrationModule } from "./registration/registration.module.js";
import { RoomModule } from "./room/room.module.js";
import { MeModule } from "./me/me.module.js";
import { AuditModule } from "./audit/audit.module.js";
import { TaxonomyModule } from "./taxonomy/taxonomy.module.js";
import { RecordingsModule } from "./recordings/recordings.module.js";
import { MaterialsModule } from "./materials/materials.module.js";
import { StorefrontModule } from "./storefront/storefront.module.js";
import { SignInHostModule } from "./sign-in-host/sign-in-host.module.js";
import { CongressModule } from "./congress/congress.module.js";

import { StaffAccessModule } from "./staff-access/staff-access.module.js";
import { LearningModule } from "./learning/learning.module.js";
import { ApplicationsModule } from "./applications/applications.module.js";
import { OldPlatformImportModule } from "./old-platform-import/old-platform-import.module.js";
import { OldPlatformCleansingModule } from "./old-platform-migration/cleansing/cleansing.module.js";
import { OldPlatformPeopleModule } from "./old-platform-migration/people/people.module.js";
import { PointsModule } from "./points/points.module.js";
import { AddressesModule } from "./addresses/addresses.module.js";
@Module({
  imports: [
    // 010 EARS-3/EARS-5 — global audit-context interceptor: attributes every
    // mutating endpoint's capture-trigger rows to the acting principal/source.
    AuditModule,
    // Global Sentry/GlitchTip exception filter (DSO-125) — first so it wraps
    // every downstream module's errors; inert when SENTRY_DSN is unset.
    ObservabilityModule,
    // RateLimit first so a throttled request (EARS-13) sheds before the heavier
    // bot-protection / authz guards run.
    RateLimitModule,
    TimingEqualizationModule,
    AuthzModule,
    // FeatureFlags first — it is @Global and the BotProtection provider + the
    // delivery reconcile inject the FEATURE_FLAGS port from it (#185).
    FeatureFlagsModule,
    BotProtectionModule,
    // Repoints Zitadel's active email/SMS provider from the delivery flags (#185).
    DeliveryReconcileModule,
    // After BotProtectionModule — the EARS-17 conditional login challenge reuses
    // the global BOT_PROTECTION provider it binds.
    LoginChallengeModule,
    AuthModule,
    // 011 admin session tier: the dedicated __Host-ds_admin_session cookie, the
    // role -> mfa_required policy fork, and the pending-auth state. Registered
    // AFTER AuthModule so the admin-tier onRequest hook is added after the 003
    // portal hook; the two are disjoint by route namespace (EARS-2).
    AdminSessionModule,
    DatabaseModule,
    // Object storage for the 007 program-PDF binary (real S3/MinIO when
    // configured, in-memory fake otherwise).
    StorageModule,
    // 007 event-admin authoring surface (CreateEvent + admin reads).
    EventsModule,
    // 012 content taxonomy — the retained project/expert/direction/partner admin
    // surface plus the shared idempotency-record, media-normalizer and
    // media-cleanup services (#1283 opens it with the project vertical).
    TaxonomyModule,
    // 014 retained event recordings — the operator's attach/publish surface
    // (#1339 EARS-1/EARS-2). After TaxonomyModule: it consumes that module's
    // exported IdempotencyService and RFC 7807 filter (EARS-17).
    RecordingsModule,
    // 048 materials feed — the «Материалы» admin authoring surface and the
    // feed-entry store (#3512). After TaxonomyModule: it consumes that module's
    // exported IdempotencyService and RFC 7807 filter.
    MaterialsModule,
    // 017 doctor storefront — the closed Минздрав specialty reference book, its
    // public read and the membership mechanism (#1479 EARS-3). After
    // DatabaseModule: its boot-time seed upserts the book through that handle.
    StorefrontModule,
    // 003 EARS-60/64/66/67/68/69/71 — the sign-in host API (/v1/sign-in-host/*);
    // inert (404) until its configuration block is complete.
    SignInHostModule,
    // 005 registration write + per-user EventRegistrationState read
    // (doctor_guest-authenticated).
    RegistrationModule,
    // 044 public congress sign-up — the unauthenticated intake that creates a
    // credential-less account, its congress registration and its personal-data
    // consent in one cascade (#2294). After AuthModule: it delegates account
    // creation to that module's AuthService.
    CongressModule,
    // 006 webinar-room server-side admission gate + RoomConfig grant read
    // (doctor_guest-authenticated, registration-and-live `policy` gate).
    RoomModule,
    // 006 self-scoped display name — the JIT room-entry «Имя и фамилия» write +
    // owner-only read (authenticated ∧ doctor_guest ∧ fast-path; EARS-14/16).
    MeModule,
    // 047 — «Доступы»: the platform administrator's staff-role list and grant.
    StaffAccessModule,
    // 025 attention-points ledger core (#3807): the one ledger write/resolve
    // API later 025 slices and producer features call in-process.
    PointsModule,
    // 024 — the learning path (#4011): structure, rules, facts and the course
    // path; records its completions through the 025 PointsEngine above.
    LearningModule,
    ApplicationsModule,
    OldPlatformImportModule,
    OldPlatformCleansingModule,
    OldPlatformPeopleModule,
    // ADR-0016 §2.15 — the region/settlement reference book's type-ahead read.
    AddressesModule,
    HealthModule,
    ReadinessModule,
  ],
})
export class AppModule {}
