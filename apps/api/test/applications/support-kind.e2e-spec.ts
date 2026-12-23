import { randomUUID } from "node:crypto";
import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { DrizzleHandle } from "@ds/db";
import {
  AdminApplicationDetailSchema,
  AdminApplicationListPageSchema,
  APPLICATION_NOTE_ERASED_SENTINEL,
  AUTHOR_APPLICATION_PERSONAL_DATA_PURPOSE,
} from "@ds/schemas";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "../../src/app.module.js";
import { ApplicationsPurge } from "../../src/applications/applications.purge.js";
import { eraseApplicationsOfAccount } from "../../src/applications/applications.service.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import {
  DRIZZLE_DB,
  DRIZZLE_POOL,
} from "../../src/database/database.tokens.js";
import { adminHeaders, establishAdminSession } from "../setup/admin-session.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import { registerUniqueFakeUserFixture } from "../setup/fixture-registration.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { withSignInHost } from "../setup/storefront-harness.js";

/**
 * 033 EARS-31, EARS-32 — the `support` kind (#4613) over the REAL stack: the
 * database refuses a consent on it and a missing consent on every other kind;
 * the admin list and detail serve it with and without an account; the daily
 * purge passes it by, while the erasure on request and the account erasure
 * reach it. The kind has no intake: rows are stored as an import writes them.
 *
 * Runs against the dev-stand Postgres + the fake IdP; skips when DATABASE_URL
 * or IDP_ISSUER is absent so the shared CI unit job stays green.
 */
const BASE = "/v1/admin/applications";
const CONSENT_VERSION = "2026-11-25.sha256-test";
/** The old platform's requests keep their own dates. */
const IN_2024 = new Date("2024-03-05T09:00:00.000Z");
const CONTACT = {
  name: "Мария из формы",
  email: "maria.typed@ds.test",
  phone: "8 (900) 000-00-00",
};
const PAYLOAD = {
  number: "1042",
  subject: "Сертификат",
  message: "Не открывается сертификат",
};

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "033 EARS-31, EARS-32 — the support kind of the application queue (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const fake = new FakeIdpClient();
    const password = "Aa1!ufficiently-long-pw";
    const device = { "user-agent": "Test/1.0", "accept-language": "en-US" };
    const createdEmails: string[] = [];
    const createdApplications: string[] = [];
    const usedKeys: string[] = [];
    let adminSid: string;

    function uniqueEmail(prefix: string): string {
      const email = `${prefix}-${randomUUID().slice(0, 13)}@ds.test`;
      createdEmails.push(email);
      return email;
    }

    async function account(name: string | null = "Мария Живая") {
      const email = uniqueEmail("app-support");
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users (zitadel_sub, email, display_name)
         VALUES ($1, $2, $3) RETURNING id`,
        [`app-support-${randomUUID()}`, email, name],
      );
      return { id: rows[0]!.id, email };
    }

    interface Row {
      kind: string;
      status: "new" | "closed";
      applicantUserId: string | null;
      payload: object;
      contact: object | null;
      consentRecordId: string | null;
      consentPurpose: string | null;
      consentVersionTag: string | null;
      submittedAt: Date;
    }

    /** One `support` row as an import writes it, or any part of it changed. */
    async function stored(over: Partial<Row> = {}): Promise<string> {
      const r: Row = {
        kind: "support",
        status: "new",
        applicantUserId: null,
        payload: PAYLOAD,
        contact: CONTACT,
        consentRecordId: null,
        consentPurpose: null,
        consentVersionTag: null,
        submittedAt: new Date(),
        ...over,
      };
      const closed = r.status === "closed";
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO applications
           (kind, status, outcome, applicant_user_id, payload, contact,
            subject_line, consent_record_id, consent_purpose,
            consent_version_tag, submitted_at, status_changed_at, closed_at,
            team_notice, receipt_notice)
         VALUES ($1, $2, $3, $4, $5, $6, 'Сертификат', $7, $8, $9, $10, $11,
                 $11, 'imported', 'not_applicable')
         RETURNING id`,
        [
          r.kind,
          r.status,
          closed ? "accepted" : null,
          r.applicantUserId,
          JSON.stringify(r.payload),
          r.contact === null ? null : JSON.stringify(r.contact),
          r.consentRecordId,
          r.consentPurpose,
          r.consentVersionTag,
          r.submittedAt,
          closed ? r.submittedAt : null,
        ],
      );
      createdApplications.push(rows[0]!.id);
      return rows[0]!.id;
    }

    async function consentOf(userId: string): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO consent_records (user_id, purpose, version)
         VALUES ($1, $2, $3) RETURNING id`,
        [userId, AUTHOR_APPLICATION_PERSONAL_DATA_PURPOSE, CONSENT_VERSION],
      );
      return rows[0]!.id;
    }

    /** An author application beside the support rows: what the purge does move. */
    async function author(
      userId: string,
      over: Partial<Row> = {},
    ): Promise<string> {
      return stored({
        kind: "author",
        applicantUserId: userId,
        payload: { topic: "Тема", format: "podcast" },
        contact: null,
        consentRecordId: await consentOf(userId),
        consentPurpose: AUTHOR_APPLICATION_PERSONAL_DATA_PURPOSE,
        consentVersionTag: CONSENT_VERSION,
        ...over,
      });
    }

    async function row(id: string) {
      const { rows } = await pool.query<Record<string, unknown>>(
        "SELECT * FROM applications WHERE id = $1",
        [id],
      );
      return rows[0]!;
    }

    function expectTombstone(r: Record<string, unknown>) {
      expect(r).toMatchObject({
        kind: "support",
        payload: { erased: true },
        contact: null,
        subject_line: null,
        applicant_user_id: null,
        consent_purpose: null,
        consent_version_tag: null,
      });
      expect(r["pd_erased_at"]).toBeInstanceOf(Date);
    }

    const headers = () => ({ ...device, ...adminHeaders(adminSid) });

    const detail = async (id: string) => {
      const res = await app.inject({
        method: "GET",
        url: `${BASE}/${id}`,
        headers: headers(),
      });
      expect(res.statusCode, res.payload).toBe(200);
      return AdminApplicationDetailSchema.parse(res.json());
    };

    beforeAll(async () => {
      const moduleRef = await withSignInHost(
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

      const { email, sub } = await registerUniqueFakeUserFixture({
        app,
        pool,
        fake,
        nextEmail: () => uniqueEmail("app-support-admin"),
        password,
        consent: [{ purpose: "tos", version: "2026-01" }],
      });
      await fake.grantProjectRole(sub, "platform_admin");
      adminSid = (
        await establishAdminSession(app, {
          identifier: email,
          password,
          device,
        })
      ).sid;
    });

    afterAll(async () => {
      if (pool) {
        for (const id of createdApplications.splice(0)) {
          await pool.query(
            "DELETE FROM application_notes WHERE application_id = $1",
            [id],
          );
          await pool.query("DELETE FROM applications WHERE id = $1", [id]);
        }
        for (const k of usedKeys.splice(0))
          await pool.query("DELETE FROM idempotency_keys WHERE key = $1", [k]);
        for (const email of createdEmails.splice(0))
          await deleteUserFixture(pool, "email", email);
      }
      await app?.close();
    });

    // ------------------------------------------------------------ EARS-31

    it("EARS-31: the database refuses a support row that carries any part of a consent, and a row of another kind without a purpose or a version", async () => {
      const a = await account();
      const refused = { constraint: "applications_consent_check" };
      for (const over of [
        { consentPurpose: AUTHOR_APPLICATION_PERSONAL_DATA_PURPOSE },
        { consentVersionTag: CONSENT_VERSION },
        { consentRecordId: await consentOf(a.id) },
      ])
        await expect(stored(over)).rejects.toMatchObject(refused);
      for (const over of [
        { consentPurpose: null },
        { consentVersionTag: null },
      ])
        await expect(author(a.id, over)).rejects.toMatchObject(refused);
      await expect(
        stored({ kind: "partnership", contact: { emailOrTelegram: "@m" } }),
      ).rejects.toMatchObject(refused);
      await expect(stored()).resolves.toBeTruthy();
    });

    it("EARS-31: the queue lists the kind under its filter: the account's current name when there is one, else the typed contact, and no «Команда не уведомлена» mark", async () => {
      const a = await account();
      const withAccount = await stored({ applicantUserId: a.id });
      const without = await stored();

      const res = await app.inject({
        method: "GET",
        url: `${BASE}?kind=support&limit=50`,
        headers: headers(),
      });
      expect(res.statusCode, res.payload).toBe(200);
      const page = AdminApplicationListPageSchema.parse(res.json());
      expect(page.kinds).toContainEqual({
        kind: "support",
        label: "Обращение в поддержку",
        filterLabel: "Поддержка",
      });
      expect(new Set(page.items.map((i) => i.kind))).toEqual(
        new Set(["support"]),
      );
      const item = (id: string) => page.items.find((i) => i.id === id);
      expect(item(withAccount)).toMatchObject({
        kindLabel: "Обращение в поддержку",
        applicant: "Мария Живая",
        subjectLine: "Сертификат",
        teamNotified: true,
      });
      expect(item(without)).toMatchObject({ applicant: CONTACT.name });
    });

    it("EARS-31: the detail of a request without an account shows its fields, the typed contact as the applicant and no consent", async () => {
      const d = await detail(await stored());
      expect(d.consent).toBeNull();
      expect(d.fields).toEqual([
        { key: "number", label: "Номер обращения", value: "1042" },
        { key: "subject", label: "Тема", value: "Сертификат" },
        {
          key: "message",
          label: "Текст обращения",
          value: "Не открывается сертификат",
        },
      ]);
      expect(d.applicant).toEqual({
        type: "contact",
        fields: [
          { key: "name", label: "Имя в обращении", value: CONTACT.name },
          { key: "email", label: "Почта в обращении", value: CONTACT.email },
          { key: "phone", label: "Телефон в обращении", value: CONTACT.phone },
        ],
      });
    });

    it("EARS-31: the detail of a request with an account shows the live account as the applicant and still shows the typed contact", async () => {
      const a = await account();
      const d = await detail(await stored({ applicantUserId: a.id }));
      expect(d.consent).toBeNull();
      expect(d.applicant).toMatchObject({
        type: "account",
        userId: a.id,
        displayName: "Мария Живая",
        email: a.email,
      });
      expect(d.fields.map((f) => [f.key, f.value])).toEqual([
        ["number", "1042"],
        ["subject", "Сертификат"],
        ["message", "Не открывается сертификат"],
        ["name", CONTACT.name],
        ["email", CONTACT.email],
        ["phone", CONTACT.phone],
      ]);
    });

    // ------------------------------------------------------------ EARS-32

    it("EARS-32: the daily purge leaves an open and a closed support request of 2024 as they are, and still expires and erases equally old author applications", async () => {
      const a = await account();
      const support = [
        await stored({ submittedAt: IN_2024 }),
        await stored({ submittedAt: IN_2024, status: "closed" }),
        await stored({ submittedAt: IN_2024, applicantUserId: a.id }),
      ];
      const before = await Promise.all(support.map(row));
      const openAuthor = await author(a.id, { submittedAt: IN_2024 });
      const closedAuthor = await author(a.id, {
        submittedAt: IN_2024,
        status: "closed",
      });

      await app.get(ApplicationsPurge).runOnce();

      expect(await Promise.all(support.map(row))).toEqual(before);
      expect(await row(openAuthor)).toMatchObject({
        status: "closed",
        outcome: "expired",
      });
      expect((await row(closedAuthor))["pd_erased_at"]).toBeInstanceOf(Date);
    });

    it("EARS-32: an administrator's erasure on request tombstones a support request and its notes", async () => {
      const id = await stored({ submittedAt: IN_2024, status: "closed" });
      await pool.query(
        `INSERT INTO application_notes (application_id, author_admin_id, body)
         VALUES ($1, $2, 'Перезвонили')`,
        [id, randomUUID()],
      );
      const key = randomUUID();
      usedKeys.push(key);
      const res = await app.inject({
        method: "POST",
        url: `${BASE}/${id}/erase-personal-data`,
        headers: {
          ...headers(),
          "content-type": "application/json",
          "idempotency-key": key,
        },
        payload: {},
      });
      expect(res.statusCode, res.payload).toBe(200);
      const d = AdminApplicationDetailSchema.parse(res.json());
      expect(d).toMatchObject({
        erased: true,
        fields: [],
        applicant: null,
        consent: null,
      });
      expect(d.notes.map((n) => n.body)).toEqual([
        APPLICATION_NOTE_ERASED_SENTINEL,
      ]);
      expectTombstone(await row(id));
    });

    it("EARS-32: the erasure of the account tombstones its support requests and leaves those of nobody", async () => {
      const a = await account();
      const mine = await stored({
        submittedAt: IN_2024,
        applicantUserId: a.id,
      });
      const nobody = await stored({ submittedAt: IN_2024 });
      const db = app.get<DrizzleHandle["db"]>(DRIZZLE_DB);
      expect(
        await db.transaction((tx) => eraseApplicationsOfAccount(a.id, tx)),
      ).toBe(1);
      expectTombstone(await row(mine));
      expect((await row(nobody))["pd_erased_at"]).toBeNull();
    });
  },
);
