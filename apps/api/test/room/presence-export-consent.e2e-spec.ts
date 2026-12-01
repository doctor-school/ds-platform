import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import { PARTNER_DATA_SHARING_PURPOSE } from "@ds/schemas";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { withSignInHost } from "../setup/storefront-harness.js";
import { PresenceDerivationService } from "../../src/room/presence-derivation.service.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";

// 043 EARS-16 — the 006 sponsor presence export (`presence:export`, 006
// EARS-5) leaves out a person migrated from the old platform (an account with
// an `old_platform_people` row) until that account holds a
// `partner-data-sharing` consent row; an account that was never migrated is
// exported exactly as before (043-design §8).
//
// The accounts are created through the real 003 registration (so the `users`
// row is the one production writes); the migration mark, the consent row and
// the beats are seeded directly — the import itself is covered by
// `old-platform-import/create.e2e-spec.ts`. The export is read through the
// same `PresenceDerivationService` the CLI calls. Runs against dev-stand
// Postgres; skips when DATABASE_URL / IDP_ISSUER is absent (requirements
// Verification, row 16).
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "043 EARS-16 sponsor presence export keeps migrated people out until partner consent (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let derivation: PresenceDerivationService;
    const fake = new FakeIdpClient();
    const password = "Aa1!ufficiently-long-pw";
    const consent = [{ purpose: "tos", version: "2026-01" }];
    const createdEmails: string[] = [];
    const createdEventIds: string[] = [];

    const base = new Date(Math.floor(Date.now() / 60_000) * 60_000);
    const at = (offsetSeconds: number): string =>
      new Date(base.getTime() + offsetSeconds * 1000).toISOString();

    async function seedLiveEvent(): Promise<string> {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO events
           (id, slug, title, school, starts_at, duration_min, description,
            specialties, partner_ref, program_pdf_ref, state, kind_id, audience)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, ${eventClassificationSql()})`,
        [
          id,
          `export16-${id.slice(0, 8)}`,
          "Актуальная терапия ХСН",
          "Кардиология сегодня",
          "2026-07-17T16:00:00.000Z",
          90,
          "Разбор клинических рекомендаций.",
          ["cardiology"],
          "sponsor:acme-pharma",
          null,
          "live",
        ],
      );
      createdEventIds.push(id);
      return id;
    }

    /** A doctor account created by the real 003 registration, with two beats. */
    async function doctorWithBeats(
      prefix: string,
      eventId: string,
    ): Promise<string> {
      const email = `${prefix}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email, password, consent },
      });
      expect(reg.statusCode).toBe(200);
      const { rows } = await pool.query<{ id: string }>(
        "SELECT id FROM users WHERE email = $1",
        [email],
      );
      expect(rows).toHaveLength(1);
      const userId = rows[0].id;
      for (const offset of [0, 60])
        await pool.query(
          "INSERT INTO presence_beats (user_id, event_id, beat_at) VALUES ($1,$2,$3)",
          [userId, eventId, at(offset)],
        );
      return userId;
    }

    async function markMigrated(userId: string): Promise<void> {
      await pool.query(
        `INSERT INTO old_platform_people
           (user_id, webuser_id, consent_source, first_imported_at, last_imported_at)
         VALUES ($1, $2, 'form-registrant', now(), now())`,
        [userId, `wu-${randomUUID()}`],
      );
    }

    async function grantPartnerConsent(userId: string): Promise<void> {
      await pool.query(
        "INSERT INTO consent_records (user_id, purpose, version) VALUES ($1, $2, $3)",
        [userId, PARTNER_DATA_SHARING_PURPOSE, "2026-09"],
      );
    }

    async function exportedUserIds(eventId: string): Promise<string[]> {
      const presence = await derivation.deriveForEvent(eventId, 60);
      return presence.doctors.map((d) => d.userId);
    }

    beforeAll(async () => {
      const moduleRef: TestingModule = await withSignInHost(
        Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(IDP_CLIENT)
          .useValue(fake)
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue(RELAXED_RATE_LIMIT),
      ).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      derivation = app.get(PresenceDerivationService);
    });

    afterEach(async () => {
      for (const id of createdEventIds.splice(0)) {
        await pool.query("DELETE FROM presence_beats WHERE event_id = $1", [
          id,
        ]);
        await deleteEventFixture(pool, id);
      }
      for (const email of createdEmails.splice(0))
        await deleteUserFixture(pool, "email", email);
    });

    afterAll(async () => {
      await app.close();
    });

    it("EARS-16: a migrated account with beats and no partner-data-sharing consent is absent from the export, and is included once such a row exists", async () => {
      const eventId = await seedLiveEvent();
      const migrated = await doctorWithBeats("doc-migrated", eventId);
      await markMigrated(migrated);

      expect(await exportedUserIds(eventId)).not.toContain(migrated);

      await grantPartnerConsent(migrated);

      const presence = await derivation.deriveForEvent(eventId, 60);
      expect(presence.doctors).toContainEqual({
        userId: migrated,
        eventId,
        minutes: 2,
      });
    });

    it("EARS-16: an account that was never migrated is exported unchanged, with or without a partner-data-sharing consent", async () => {
      const eventId = await seedLiveEvent();
      const withoutConsent = await doctorWithBeats("doc-native", eventId);
      const withConsent = await doctorWithBeats("doc-native-pds", eventId);
      await grantPartnerConsent(withConsent);
      const migrated = await doctorWithBeats("doc-migrated-2", eventId);
      await markMigrated(migrated);

      const presence = await derivation.deriveForEvent(eventId, 60);
      expect(presence.doctors).toContainEqual({
        userId: withoutConsent,
        eventId,
        minutes: 2,
      });
      expect(presence.doctors).toContainEqual({
        userId: withConsent,
        eventId,
        minutes: 2,
      });
      expect(presence.doctors.map((d) => d.userId)).not.toContain(migrated);
    });
  },
);
