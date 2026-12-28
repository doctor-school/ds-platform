import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { standRunFilter } from "@ds/e2e/stand-run-filter";
import { defineConfig, devices } from "@playwright/test";
import { defineBddConfig } from "playwright-bdd";

/**
 * 052 V-7…V-10 (#5027) — the scenarios of the poll in the broadcast room, run from
 * the feature file on each storefront against the real admin, api and live channel.
 * On a slot it is the leg `live/admin/room-polls` of `pnpm e2e:stage`. A config of
 * its own, because no other tier of the admin has both storefronts and Centrifugo.
 *
 * Locally, against a booted stand (`infra/dev-stand/README.md`), with an api started
 * with the raised `RATE_LIMIT_*` ceilings:
 *   E2E_ADMIN_URL=… E2E_DOCTOR_URL=… E2E_PORTAL_URL=… MAILPIT_URL=… \
 *   E2E_DOCTOR_EMAIL=… E2E_DOCTOR_PASSWORD=… \
 *   pnpm --filter @ds/admin test:room-polls
 */
const scenarios = (host: "doctor" | "academy") =>
  defineBddConfig({
    features:
      "../docs/content/specs/features/052-room-polls/052-scenarios.feature",
    featuresRoot: "../docs/content/specs/features",
    steps: ["e2e/room-polls/steps.ts"],
    outputDir: `.features-gen/room-polls-${host}`,
    // Every scenario that no lower tier proves.
    tags: "@feature:052 and not (@proof:api or @proof:unit or @proof:app-e2e)",
  });

export default defineConfig({
  ...standRunFilter(),
  fullyParallel: false,
  // The projects share the viewer's account, and a scenario ends its broadcast.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  timeout: 300_000,
  expect: { timeout: 20_000 },
  use: {
    ...devices["Desktop Chrome"],
    locale: "ru-RU",
    httpCredentials: standHttpCredentials(),
    actionTimeout: 20_000,
    // The staff login and the second factor stay out of published reports.
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  projects: [
    { name: "doctor", testDir: scenarios("doctor") },
    { name: "academy", testDir: scenarios("academy") },
  ],
});
