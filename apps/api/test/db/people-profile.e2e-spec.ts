import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

// ADR-0016 design §2.1 (#4490) — the store's own rules for a person's
// additional contacts and settlement link. Audit masking of the same columns:
// `universal-edit-audit.e2e-spec.ts`.

describe.skipIf(!process.env.DATABASE_URL)(
  "ADR-0016 §2.1 people profile — store rules (e2e)",
  () => {
    let pool: pg.Pool;
    const userIds: string[] = [];

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.query("DELETE FROM user_contacts WHERE user_id = ANY($1)", [
        userIds,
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
  },
);
