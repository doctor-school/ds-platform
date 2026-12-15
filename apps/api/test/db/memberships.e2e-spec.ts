import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

// ADR-0016 design §2.3, §2.4 (#4608) — the store's own rules for the person ↔
// organisation link, and the kind «professional association» of migration 0098.
// Audit masking: `universal-edit-audit.e2e-spec.ts`; `agent_ro`:
// `agent-ro.e2e-spec.ts`.

const MIGRATION = readFileSync(
  resolve(__dirname, "../../drizzle/0098_4608_memberships.sql"),
  "utf8",
);
const KIND = "professional-association";
const KIND_TITLE = "Профессиональная ассоциация";

describe.skipIf(!process.env.DATABASE_URL)(
  "ADR-0016 §2.4 memberships — store rules (e2e)",
  () => {
    let pool: pg.Pool;
    const userIds: string[] = [];
    const organisationIds: string[] = [];

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.query("DELETE FROM memberships WHERE person_id = ANY($1)", [
        userIds,
      ]);
      await pool.query("DELETE FROM organisations WHERE id = ANY($1)", [
        organisationIds,
      ]);
      await pool.query("DELETE FROM users WHERE id = ANY($1)", [userIds]);
      await pool.end();
    });

    async function seedPerson(): Promise<string> {
      const sub = `memberships-${randomUUID()}`;
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO users (zitadel_sub, email) VALUES ($1, $2) RETURNING id",
        [sub, `${sub}@example.test`],
      );
      userIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    async function seedOrganisation(): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO organisations (slug, title) VALUES ($1, $1) RETURNING id",
        [`memberships-e2e-${randomUUID()}`],
      );
      organisationIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    async function addMembership(
      personId: string,
      values: Readonly<Record<string, string>>,
    ): Promise<string> {
      const row = { person_id: personId, source: "migration", ...values };
      const names = Object.keys(row);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO memberships (${names.join(", ")})
         VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
        Object.values(row),
      );
      return rows[0]!.id;
    }

    const refusedBy = (constraint: string) => ({ code: "23514", constraint });
    const duplicateOf = (constraint: string) => ({ code: "23505", constraint });
    const STAFF = [
      "admin",
      "investor-representative",
      "medical-representative",
      "finance",
    ];

    it("#4608 a second active staff membership is refused in any organisation and role, and allowed once the first is revoked", async () => {
      const person = await seedPerson();
      const [a, b] = [await seedOrganisation(), await seedOrganisation()];
      const first = await addMembership(person, {
        organisation_id: a,
        role_in_organisation: "admin",
        // A period that is over ends nothing by itself.
        valid_to: "2020-01-01",
      });
      for (const role of STAFF)
        await expect(
          addMembership(person, {
            organisation_id: b,
            role_in_organisation: role,
          }),
          role,
        ).rejects.toMatchObject(duplicateOf("memberships_staff_active_uniq"));
      await pool.query(
        "UPDATE memberships SET revoked_at = now(), revoked_by = $2 WHERE id = $1",
        [first, person],
      );
      await addMembership(person, {
        organisation_id: b,
        role_in_organisation: "finance",
      });
    });

    it("#4608 a person holds any number of associations beside a staff membership, one active per organisation", async () => {
      const person = await seedPerson();
      const [a, b] = [await seedOrganisation(), await seedOrganisation()];
      const member = { role_in_organisation: "association-member" };
      await addMembership(person, {
        organisation_id: a,
        role_in_organisation: "medical-representative",
      });
      const first = await addMembership(person, {
        ...member,
        organisation_id: a,
        source_text: "РОО «Квази»",
      });
      await addMembership(person, { ...member, organisation_id: b });
      await addMembership(person, { ...member, source_text: "x" });
      await addMembership(person, { ...member, source_text: "y" });
      await expect(
        addMembership(person, { ...member, organisation_id: a }),
      ).rejects.toMatchObject(
        duplicateOf("memberships_person_organisation_role_active_uniq"),
      );
      // A migration revokes with no person.
      await pool.query(
        "UPDATE memberships SET revoked_at = now() WHERE id = $1",
        [first],
      );
      await addMembership(person, { ...member, organisation_id: a });
    });

    it("#4608 only an association mark with a source string may have no organisation", async () => {
      const person = await seedPerson();
      const refused = refusedBy("memberships_organisation_or_source_text");
      for (const role of STAFF)
        await expect(
          addMembership(person, { role_in_organisation: role }),
          role,
        ).rejects.toMatchObject(refused);
      const member = { role_in_organisation: "association-member" };
      await expect(addMembership(person, member)).rejects.toMatchObject(
        refused,
      );
      await expect(
        addMembership(person, { ...member, source_text: "  " }),
      ).rejects.toMatchObject(refused);
    });

    it("#4608 a staff membership has no source string", async () => {
      await expect(
        addMembership(await seedPerson(), {
          organisation_id: await seedOrganisation(),
          role_in_organisation: "admin",
          source_text: "x",
        }),
      ).rejects.toMatchObject(
        refusedBy("memberships_source_text_association_only"),
      );
    });

    it("#4608 a period that ends before it starts and a revoker with no revocation are refused; a linked organisation cannot be deleted", async () => {
      const person = await seedPerson();
      const organisation = await seedOrganisation();
      const link = {
        organisation_id: organisation,
        role_in_organisation: "association-member",
      };
      await expect(
        addMembership(person, {
          ...link,
          valid_from: "2020-02-01",
          valid_to: "2020-01-31",
        }),
      ).rejects.toMatchObject(refusedBy("memberships_period_ordered"));
      await expect(
        addMembership(person, { ...link, revoked_by: person }),
      ).rejects.toMatchObject(
        refusedBy("memberships_revoked_by_needs_revoked_at"),
      );
      await addMembership(person, link);
      await expect(
        pool.query("DELETE FROM organisations WHERE id = $1", [organisation]),
      ).rejects.toMatchObject({ code: "23503" });
    });

    it("#4608 §2.3: the migration adds the kind «professional association», and leaves an operator's row of that slug or title as it is", async () => {
      const insert = MIGRATION.slice(
        MIGRATION.indexOf('INSERT INTO "organisation_roles"'),
      );
      const client = await pool.connect();
      const kinds = async () =>
        (
          await client.query(
            `SELECT id, slug, title, status FROM organisation_roles
              WHERE slug = $1 OR lower(title) = lower($2)`,
            [KIND, KIND_TITLE],
          )
        ).rows;
      try {
        await client.query("BEGIN");
        await client.query("SAVEPOINT s");
        const clear = async () => {
          await client.query("ROLLBACK TO SAVEPOINT s");
          await client.query(
            `DELETE FROM organisation_role_assignments WHERE role_id IN
               (SELECT id FROM organisation_roles WHERE slug = $1)`,
            [KIND],
          );
          await client.query("DELETE FROM organisation_roles WHERE slug = $1", [
            KIND,
          ]);
        };
        expect(await kinds()).toHaveLength(1);

        await clear();
        await client.query(insert);
        expect(await kinds()).toEqual([
          {
            id: "03200000-0000-4000-8000-000000000004",
            slug: KIND,
            title: KIND_TITLE,
            status: "active",
          },
        ]);

        for (const [slug, title] of [
          [KIND, "Ассоциации"],
          ["professionalnaya-assotsiatsiya", "профессиональная ассоциация"],
        ]) {
          await clear();
          await client.query(
            "INSERT INTO organisation_roles (slug, title) VALUES ($1, $2)",
            [slug, title],
          );
          const before = await kinds();
          expect(before).toHaveLength(1);
          await client.query(insert);
          expect(await kinds()).toEqual(before);
        }
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    });
  },
);
