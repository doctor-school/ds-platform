import {
  ADMIN_ORIGIN,
  bootstrapAdminSession,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { test } from "../support/fixtures";
import { client, portal } from "../support/project-page";
import { teamChannelUrl } from "../support/team-channel";

/**
 * The 033 Background, shared by every runner config that binds a scenario of
 * `033-scenarios.feature` (`apply-not-ready`, `application-queue`): the
 * author-application consent document is published with its edition on the
 * real Academy storefront, the team channel the api posts to (033 EARS-11) is
 * this run's loopback webhook, and a freshly granted administrator signs in to
 * the Admin with its mirrored account active. That administrator stays signed in on the scenario's `page` and its
 * email on the world; every other piece of scenario state belongs to each
 * config's own Before hooks.
 */

const { Given } = createBdd(test);

/** The consent document of purpose `author-application-personal-data` (033 EARS-6). */
const CONSENT_DOCUMENTS: Record<string, string> = {
  "author-application-personal-data": "consent-author-application",
};

Given(
  "the personal-data consent of purpose {string} has a current version",
  async ({ browser }, purpose: string) => {
    const slug = CONSENT_DOCUMENTS[purpose];
    expect(slug, `no consent document for purpose ${purpose}`).toBeTruthy();
    const context = await browser.newContext({ locale: "ru-RU" });
    try {
      const page = await context.newPage();
      const response = await page.goto(`${portal()}/documents/${slug}`);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByText(/редакция/i).first()).toBeVisible();
    } finally {
      await context.close();
    }
  },
);

Given("the team channel is configured", () => {
  teamChannelUrl();
});

Given("an active platform administrator", async ({ page, world }) => {
  const admin = await bootstrapAdminSession(ADMIN_ORIGIN);
  await signInAsAdmin(page, admin);
  // The administrator a scenario's queue steps act as (033 EARS-15 attribution).
  world.email = admin.email;
  const c = client();
  await c.connect();
  try {
    const { rows } = await c.query<{ email: string }>(
      `SELECT email FROM users
        WHERE lower(email) = lower($1)
          AND deactivated_at IS NULL
          AND record_status = 'active'`,
      [admin.email],
    );
    expect(rows).toHaveLength(1);
  } finally {
    await c.end();
  }
});
