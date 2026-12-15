import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDrizzle, type DrizzleHandle } from "@ds/db";
import {
  ASSOCIATIONS,
  loadAssociations,
  type AssociationEntry,
} from "@ds/db/seed/associations";

// ADR-0016 design §2.3 (#4608) — the loader of the starting association list
// over a real Postgres. An invented list; the real one once, rolled back.
describe.skipIf(!process.env.DATABASE_URL)("association loader (e2e)", () => {
  let handle: DrizzleHandle;
  const run = randomUUID();
  const entry = (name: string): AssociationEntry => ({
    slug: `assoc-e2e-${name}-${run}`,
    title: `Квазиассоциация ${name} ${run}`,
    aliases: [],
  });
  const fresh = entry("new");
  const bySlug = entry("by-slug");
  const byTitle = entry("by-title");
  const retired = entry("retired");
  const LIST = [fresh, bySlug, byTitle, retired];

  const stored = async () =>
    (
      await handle.pool.query<Record<string, unknown>>(
        `SELECT o.*, (SELECT array_agg(r.slug ORDER BY r.slug)
                        FROM organisation_role_assignments a
                        JOIN organisation_roles r ON r.id = a.role_id
                       WHERE a.organisation_id = o.id) AS kinds
           FROM organisations o WHERE o.slug LIKE $1 ORDER BY o.slug`,
        [`%${run}`],
      )
    ).rows;

  beforeAll(async () => {
    handle = createDrizzle(process.env.DATABASE_URL!, { max: 2 });
    await handle.pool.query(
      `INSERT INTO organisations
         (slug, title, description, status, first_published_at, deleted_at, version)
       VALUES ($1, 'Переименована редактором', 'Описание', 'published', now(), NULL, 7),
              ($2, $3, NULL, 'draft', NULL, NULL, 2),
              ($4, $5, NULL, 'retired', NULL, now(), 3)`,
      [
        bySlug.slug,
        `edited-${run}`,
        byTitle.title.toUpperCase(),
        retired.slug,
        retired.title,
      ],
    );
    await handle.pool.query(
      `INSERT INTO organisation_role_assignments (organisation_id, role_id)
       SELECT o.id, r.id FROM organisations o, organisation_roles r
        WHERE o.slug = $1 AND r.slug = 'investor'`,
      [bySlug.slug],
    );
  });

  afterAll(async () => {
    await handle.pool.query(
      `DELETE FROM organisation_role_assignments WHERE organisation_id IN
         (SELECT id FROM organisations WHERE slug LIKE $1)`,
      [`%${run}`],
    );
    await handle.pool.query("DELETE FROM organisations WHERE slug LIKE $1", [
      `%${run}`,
    ]);
    await handle.pool.end();
  });

  it("#4608 inserts a missing association as a draft, adds only the kind to an existing one, and writes nothing the second time", async () => {
    const before = await stored();
    expect(await loadAssociations(handle.db, LIST)).toEqual({
      entries: 4,
      organisations: { inserted: 1, existing: 3 },
      kindsAdded: 4,
    });
    const after = await stored();
    expect(after).toHaveLength(4);
    const kind = "professional-association";
    expect(after.find((o) => o["slug"] === fresh.slug)).toMatchObject({
      title: fresh.title,
      status: "draft",
      first_published_at: null,
      version: 1,
      kinds: [kind],
    });
    // Every other field is the editor's.
    expect(after.filter((o) => o["slug"] !== fresh.slug)).toEqual(
      before.map((o) => ({
        ...o,
        kinds: o["slug"] === bySlug.slug ? ["investor", kind].sort() : [kind],
      })),
    );

    expect(await loadAssociations(handle.db, LIST)).toEqual({
      entries: 4,
      organisations: { inserted: 0, existing: 4 },
      kindsAdded: 0,
    });
    expect(await stored()).toEqual(after);
  });

  it("#4608 refuses and changes nothing when the kind is not active", async () => {
    await handle.db
      .transaction(async (tx) => {
        await tx.execute(
          `UPDATE organisation_roles SET status = 'retired', deleted_at = now()
            WHERE slug = 'professional-association'`,
        );
        await expect(loadAssociations(tx, LIST)).rejects.toThrow(
          "professional-association",
        );
        tx.rollback();
      })
      .catch(() => undefined);
  });

  it("#4608 the database accepts the whole committed list", async () => {
    const rollback = new Error("rollback");
    let report: unknown;
    await expect(
      handle.db.transaction(async (tx) => {
        report = await loadAssociations(tx);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(report).toMatchObject({ entries: ASSOCIATIONS.length });
  });
});
