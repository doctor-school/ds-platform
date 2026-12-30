import { defineConfig } from "drizzle-kit";

export default defineConfig({
  // Paths are resolved relative to the drizzle-kit invocation CWD, which is
  // apps/api (the `drizzle:*` scripts live there per spec 002 §5), NOT relative
  // to this config file. `out` lands on the repo root from either dir, but
  // `schema` must be spelled relative to apps/api.
  //
  // We point at the concrete table file(s), NOT the `src/schema/index.ts`
  // barrel: drizzle-kit 0.30 loads schema files through a CJS require, and the
  // barrel's NodeNext-mandated `.js` re-export (`./idempotency-keys.js`) does
  // not resolve back to the `.ts` source under that loader. Append new table
  // files here as they land.
  schema: [
    // No table of its own — the shared `record_status` lifecycle enum (#1278).
    // Listed explicitly so the enum is emitted even if every consuming table
    // file is later removed from this list.
    "../../packages/db/src/schema/lifecycle.ts",
    "../../packages/db/src/schema/event-vocabulary.ts",
    "../../packages/db/src/schema/idempotency-keys.ts",
    "../../packages/db/src/schema/users.ts",
    "../../packages/db/src/schema/user-contacts.ts",
    "../../packages/db/src/schema/consent-records.ts",
    "../../packages/db/src/schema/audit-ledger.ts",
    "../../packages/db/src/schema/events.ts",
    "../../packages/db/src/schema/registrations.ts",
    "../../packages/db/src/schema/presence-beats.ts",
    "../../packages/db/src/schema/taxonomy.ts",
    "../../packages/db/src/schema/media-cleanup-jobs.ts",
    "../../packages/db/src/schema/event-recordings.ts",
    "../../packages/db/src/schema/event-polls.ts",
    "../../packages/db/src/schema/specialties.ts",
    "../../packages/db/src/schema/doctor-specialties.ts",
    "../../packages/db/src/schema/event-role-grants.ts",
    "../../packages/db/src/schema/registration-attendance.ts",
    "../../packages/db/src/schema/participation-outcomes.ts",
    "../../packages/db/src/schema/congress-submission-settings.ts",
    "../../packages/db/src/schema/congress-submissions.ts",
    "../../packages/db/src/schema/sign-in-host-records.ts",
    "../../packages/db/src/schema/materials.ts",
    "../../packages/db/src/schema/points-ledger.ts",
    "../../packages/db/src/schema/learning.ts",
    "../../packages/db/src/schema/applications.ts",
    "../../packages/db/src/schema/old-platform-people.ts",
    "../../packages/db/src/schema/migration-provenance.ts",
    "../../packages/db/src/schema/addresses.ts",
    "../../packages/db/src/schema/med-organisations.ts",
    "../../packages/db/src/schema/doctor-workplaces.ts",
    "../../packages/db/src/schema/memberships.ts",
    "../../packages/db/src/schema/message-log.ts",
    "../../packages/db/src/schema/files.ts",
    "../../packages/db/src/schema/event-programme.ts",
  ],
  out: "../../apps/api/drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
  strict: true,
  verbose: true,
});
