import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

// ADR-0016 design §2.1 (#4490) — the store's own rules for a person's
// additional contacts, settlement link and workplaces (#4607). Audit masking of the same columns:
// `universal-edit-audit.e2e-spec.ts`.

describe.skipIf(!process.env.DATABASE_URL)(
  "ADR-0016 §2.1 people profile — store rules (e2e)",
  () => {
    let pool: pg.Pool;
    const userIds: string[] = [];
    const medOrganisationIds: string[] = [];

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.query("DELETE FROM user_contacts WHERE user_id = ANY($1)", [
        userIds,
      ]);
      await pool.query(
        "DELETE FROM doctor_workplaces WHERE doctor_id = ANY($1)",
        [userIds],
      );
      await pool.query("DELETE FROM med_organisations WHERE id = ANY($1)", [
        medOrganisationIds,
      ]);
      await pool.query("DELETE FROM users WHERE id = ANY($1)", [userIds]);
      await pool.end();
    });

    async function seedUser(): Promise<string> {
      const sub = `people-profile-${randomUUID()}`;
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO users (zitadel_sub, email) VALUES ($1, $2) RETURNING id",
        [sub, `${sub}@example.test`],
      );
      userIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    function addContact(
      userId: string,
      kind: "email" | "phone",
      value: string,
    ) {
      return pool.query<{ is_primary: boolean }>(
        `INSERT INTO user_contacts (user_id, kind, value, source)
         VALUES ($1, $2, $3, 'migration') RETURNING is_primary`,
        [userId, kind, value],
      );
    }

    it("one account holds a contact value once per kind; is_primary defaults to false", async () => {
      const userId = await seedUser();
      const value = `contact-${randomUUID()}@example.test`;
      const { rows } = await addContact(userId, "email", value);
      expect(rows[0]!.is_primary).toBe(false);
      await expect(addContact(userId, "email", value)).rejects.toMatchObject({
        code: "23505",
        constraint: "user_contacts_user_id_kind_value_unique",
      });
      await addContact(userId, "email", `second-${value}`);
    });

    it("two accounts may hold the same contact value", async () => {
      const [a, b] = [await seedUser(), await seedUser()];
      const value = `shared-${randomUUID()}@example.test`;
      await addContact(a, "email", value);
      await addContact(b, "email", value);
      const { rows } = await pool.query(
        "SELECT user_id FROM user_contacts WHERE value = $1",
        [value],
      );
      expect(rows).toHaveLength(2);
    });

    it("an account with contacts cannot be deleted from under them", async () => {
      const userId = await seedUser();
      await addContact(userId, "email", `kept-${randomUUID()}@example.test`);
      await expect(
        pool.query("DELETE FROM users WHERE id = $1", [userId]),
      ).rejects.toMatchObject({ code: "23503" });
    });

    it("settlement_id accepts only a settlements row", async () => {
      const userId = await seedUser();
      await expect(
        pool.query("UPDATE users SET settlement_id = $2 WHERE id = $1", [
          userId,
          randomUUID(),
        ]),
      ).rejects.toMatchObject({
        code: "23503",
        constraint: "users_settlement_id_settlements_id_fk",
      });
    });

    async function seedMedOrganisation(): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO med_organisations (frmo_id, title) VALUES ($1, $1) RETURNING id",
        [`workplace-e2e-${randomUUID()}`],
      );
      medOrganisationIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    async function addWorkplace(
      doctorId: string,
      values: Readonly<Record<string, string | boolean>>,
    ) {
      const row = { doctor_id: doctorId, source: "migration", ...values };
      const names = Object.keys(row);
      const { rows } = await pool.query<{
        id: string;
        is_primary: boolean;
        match_status: string;
        status: string;
      }>(
        `INSERT INTO doctor_workplaces (${names.join(", ")})
         VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")})
         RETURNING id, is_primary, match_status, status`,
        Object.values(row),
      );
      return rows[0]!;
    }

    const refusedBy = (constraint: string) => ({ code: "23514", constraint });

    it("#4607 an unmatched workplace keeps its source string unchanged, with or without a position", async () => {
      const doctor = await seedUser();
      const text = `  ГБУЗ  «Клиника ${randomUUID()}» `;
      const { id, ...row } = await addWorkplace(doctor, { source_text: text });
      expect(row).toEqual({
        is_primary: false,
        match_status: "unmatched",
        status: "active",
      });
      const { rows } = await pool.query(
        "SELECT source_text, position FROM doctor_workplaces WHERE id = $1",
        [id],
      );
      expect(rows[0]).toEqual({ source_text: text, position: null });
    });

    it("#4607 a workplace is matched exactly when it has a link, so a position with no workplace is never matched", async () => {
      const doctor = await seedUser();
      const org = await seedMedOrganisation();
      const refused = refusedBy("doctor_workplaces_matched_iff_linked");
      await addWorkplace(doctor, { position: "Главный врач" });
      await expect(
        addWorkplace(doctor, {
          position: "Главный врач",
          match_status: "matched",
        }),
      ).rejects.toMatchObject(refused);
      await expect(
        addWorkplace(doctor, { source_text: "x", match_status: "matched" }),
      ).rejects.toMatchObject(refused);
      await expect(
        addWorkplace(doctor, { med_organisation_id: org }),
      ).rejects.toMatchObject(refused);
      await addWorkplace(doctor, {
        med_organisation_id: org,
        match_status: "matched",
      });
    });

    it("#4607 a workplace with no link, no source string and no position is refused, a blank text included", async () => {
      const doctor = await seedUser();
      const refused = refusedBy("doctor_workplaces_says_something");
      await expect(addWorkplace(doctor, {})).rejects.toMatchObject(refused);
      await expect(
        addWorkplace(doctor, { source_text: " ", position: "" }),
      ).rejects.toMatchObject(refused);
    });

    it("#4607 a doctor has at most one active primary workplace; a retired one does not count", async () => {
      const doctor = await seedUser();
      const first = await addWorkplace(doctor, {
        source_text: "a",
        is_primary: true,
      });
      await addWorkplace(doctor, { source_text: "b" });
      await addWorkplace(await seedUser(), {
        source_text: "a",
        is_primary: true,
      });
      await expect(
        addWorkplace(doctor, { source_text: "c", is_primary: true }),
      ).rejects.toMatchObject({
        code: "23505",
        constraint: "doctor_workplaces_primary_active_uniq",
      });
      await expect(
        pool.query(
          "UPDATE doctor_workplaces SET status = 'retired' WHERE id = $1",
          [first.id],
        ),
      ).rejects.toMatchObject(
        refusedBy("doctor_workplaces_retired_iff_deleted"),
      );
      await pool.query(
        "UPDATE doctor_workplaces SET status = 'retired', deleted_at = now() WHERE id = $1",
        [first.id],
      );
      await addWorkplace(doctor, { source_text: "c", is_primary: true });
    });

    it("#4607 a period that ends before it starts is refused; a linked organisation cannot be deleted", async () => {
      const doctor = await seedUser();
      const org = await seedMedOrganisation();
      await expect(
        addWorkplace(doctor, {
          source_text: "a",
          valid_from: "2020-02-01",
          valid_to: "2020-01-31",
        }),
      ).rejects.toMatchObject(refusedBy("doctor_workplaces_period_ordered"));
      await addWorkplace(doctor, {
        med_organisation_id: org,
        match_status: "matched",
        valid_from: "2020-02-01",
      });
      await expect(
        pool.query("DELETE FROM med_organisations WHERE id = $1", [org]),
      ).rejects.toMatchObject({ code: "23503" });
    });
  },
);
