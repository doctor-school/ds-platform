import { randomUUID } from "node:crypto";
import { signInAsAdmin } from "@ds/e2e/admin-events";
import {
  PARTNERSHIP_CONSENT_PURPOSE,
  PARTNERSHIP_CONSENT_VERSION_TAG,
} from "@ds/schemas";
import { expect, test } from "@playwright/test";
import pg from "pg";

/**
 * 033 EARS-31 — a support request of the old platform carries no consent, so
 * its detail has no «Согласие» section; a kind that carries one keeps it. No
 * form writes either row, so both are stored in the stand database
 * (`DATABASE_URL`) as their imports write them.
 */
async function stored(columns: Record<string, unknown>): Promise<string> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString)
    throw new Error("E2E requires DATABASE_URL in the environment");
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const all = {
      ...columns,
      team_notice: "imported",
      receipt_notice: "not_applicable",
    };
    const names = Object.keys(all);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO applications (${names.join(", ")})
       VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
      Object.values(all),
    );
    return rows[0]!.id;
  } finally {
    await client.end();
  }
}

test("EARS-31: a support request's detail has no «Согласие» section, a partnership one keeps it", async ({
  page,
}) => {
  const support = await stored({
    kind: "support",
    payload: { number: "1042", message: "Не приходит письмо для входа" },
    contact: { name: "Мария", phone: "900-00-00" },
    subject_line: "Обращение № 1042",
  });
  const partnership = await stored({
    kind: "partnership",
    payload: { name: "Анна Петрова", role: "Партнёр" },
    contact: { emailOrTelegram: "@anna_partner" },
    subject_line: "Анна Петрова",
    consent_purpose: PARTNERSHIP_CONSENT_PURPOSE,
    consent_version_tag: PARTNERSHIP_CONSENT_VERSION_TAG,
    legacy_record_id: randomUUID(),
  });
  await signInAsAdmin(page);

  await page.goto(`/applications/${support}`);
  await expect(page.getByTestId("application-heading")).toHaveText(
    "Обращение № 1042",
  );
  const main = page.locator("main");
  await expect(main).toContainText("Не приходит письмо для входа");
  await expect(page.getByTestId("application-applicant")).toContainText(
    "900-00-00",
  );
  await expect(page.getByTestId("application-notices")).toBeVisible();
  await expect(page.getByTestId("application-consent")).toHaveCount(0);
  await expect(main.getByText("Согласие", { exact: true })).toHaveCount(0);

  await page.goto(`/applications/${partnership}`);
  await expect(page.getByTestId("application-consent")).toContainText(
    PARTNERSHIP_CONSENT_VERSION_TAG,
  );
  await expect(main.getByText("Согласие", { exact: true })).toBeVisible();
});
