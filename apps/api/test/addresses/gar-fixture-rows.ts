import type pg from "pg";

// ADR-0016 design §2.15 (#4603) — the FIAS codes of the committed GAR fixture
// (`packages/db/src/seed/gar/__fixtures__/`) the address e2e suites assert on,
// and the cleanup that removes exactly the fixture's rows from the shared test
// database.

export const GAR_FIXTURE_FIAS_IDS = {
  moscow: "0c5b2444-70a0-4932-980c-b4dc0d3f02b5",
  zelenograd: "ec44c0ee-bf24-41c8-9e1c-76136ab05cbf",
  moscowOblast: "29251dcf-00a1-4e34-98d4-5c47484a36d4",
  korolev: "3b1c2d4e-5f60-4718-8a9b-0c1d2e3f4a02",
  ivanovka: "4c2d3e5f-6071-4829-9bac-1d2e3f4a5b03",
  oktyabrsky: "8a6b7c93-a4b5-4c6d-9fe0-5b6c7d8e9f08",
  novoeSelo: "ac8d9eb5-c6d7-4e8f-b102-7d8e9fa0b110",
  tatarstan: "0c089b04-099e-4e0e-955a-6bf1ce525f1a",
  kazan: "93b3df57-4c89-44df-ac42-96f05e9cd3b9",
  naberezhnyeChelny: "9b7c8da4-b5c6-4d7e-a0f1-6c7d8e9fa009",
  northOssetia: "1a0b2c3d-4e5f-4061-8172-93a4b5c6d715",
  vladikavkaz: "1b2c3d4e-6f70-4a81-92a3-b4c5d6e7f815",
  yugra: "4e5f6071-92a3-4db4-85d6-e7f8a9b0c186",
  surgut: "5f607182-a3b4-4ec5-96e7-f8a9b0c1d286",
  beryozovka: "60718293-b4c5-4fd6-a7f8-a9b0c1d2e386",
  sosnovka: "718293a4-c5d6-40e7-b8a9-b0c1d2e3f486",
  baikonur: "8293a4b5-d6e7-41f8-89b0-c1d2e3f4a599",
} as const;

const REGION_FIAS_IDS = [
  GAR_FIXTURE_FIAS_IDS.moscow,
  GAR_FIXTURE_FIAS_IDS.moscowOblast,
  GAR_FIXTURE_FIAS_IDS.tatarstan,
  GAR_FIXTURE_FIAS_IDS.northOssetia,
  GAR_FIXTURE_FIAS_IDS.yugra,
  GAR_FIXTURE_FIAS_IDS.baikonur,
];

export async function clearGarFixture(pool: pg.Pool): Promise<void> {
  await pool.query(
    `DELETE FROM settlements
      WHERE fias_id = ANY($1::uuid[])
         OR region_id IN (SELECT id FROM regions WHERE fias_id = ANY($2::uuid[]))`,
    [Object.values(GAR_FIXTURE_FIAS_IDS), REGION_FIAS_IDS],
  );
  await pool.query(`DELETE FROM regions WHERE fias_id = ANY($1::uuid[])`, [
    REGION_FIAS_IDS,
  ]);
}
