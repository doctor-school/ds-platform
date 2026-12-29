#!/usr/bin/env node
// DS Platform — provision synthetic load-test users (#873 phase 1).
//
//   pnpm loadtest:provision            # provisions LOADTEST_USERS accounts
//   LOADTEST_USERS=50 pnpm loadtest:provision
//
// Writes a manifest (LOADTEST_MANIFEST, default tools/loadtest/.synthetic-users.json
// — gitignored) that `loadtest:cleanup` reaps. It is written with every address before
// the first request, so an interrupted run leaves nothing cleanup cannot find.
// LOADTEST_IDP_PARALLEL accounts at a time. Env-driven; no host is hardcoded.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { inParallel, intEnv, invokedDirectly, optEnv } from "./lib.mjs";
import {
  createSyntheticUser,
  grantProjectRole,
  idpConfig,
  resolveOrgId,
  syntheticEmail,
} from "./zitadel.mjs";

const MANIFEST = optEnv(
  "LOADTEST_MANIFEST",
  resolve(process.cwd(), "tools/loadtest/.synthetic-users.json"),
);

/**
 * Creates one account per address, at most `limit` at a time. `save` gets every
 * address before the first request and the outcome at the end; an account that failed
 * stays in the list, for its creation may have succeeded without an answer. Scenario
 * loaders skip `usable: false`, cleanup does not.
 */
export async function provisionAccounts({
  emails,
  password,
  limit,
  create,
  grant,
  save,
  log = console.log,
}) {
  const users = emails.map((email) => ({
    email,
    sub: "",
    password,
    usable: false,
  }));
  save(users);
  let failed = 0;
  await inParallel(users, limit, async (user) => {
    try {
      const r = await create(user.email);
      user.sub = r.sub ?? "";
      if (!r.sub) {
        throw new Error(
          r.alreadyExisted
            ? "synthetic email collision returned no user id; rerun provisioning"
            : "Zitadel create response returned no user id",
        );
      }
      await grant(r.sub);
      user.usable = true;
      log(`  OK    ${user.email} (${r.sub})`);
    } catch (err) {
      failed += 1;
      log(`  FAIL  ${user.email} — ${err.message}`);
    }
  });
  save(users);
  return { users, failed };
}

async function main() {
  const cfg = idpConfig();
  const count = intEnv("LOADTEST_USERS", 5);
  const limit = intEnv("LOADTEST_IDP_PARALLEL", 4);
  if (limit < 1) throw new Error("LOADTEST_IDP_PARALLEL must be positive");
  if (!cfg.projectId) {
    throw new Error(
      "LOADTEST_IDP_PROJECT_ID is required so provisioned users receive doctor_guest before login",
    );
  }
  const orgId = await resolveOrgId(cfg);
  console.log(
    `provisioning ${count} synthetic user(s) @${cfg.domain} in org ${orgId} on ${cfg.issuer}, ${limit} at a time`,
  );

  const { users, failed } = await provisionAccounts({
    emails: Array.from({ length: count }, () => syntheticEmail(cfg.domain)),
    password: cfg.password,
    limit,
    create: (email) => createSyntheticUser({ ...cfg, orgId, email }),
    grant: (sub) => grantProjectRole({ ...cfg, orgId }, sub, "doctor_guest"),
    save: (accounts) =>
      writeFileSync(
        MANIFEST,
        JSON.stringify(
          { domain: cfg.domain, issuer: cfg.issuer, users: accounts },
          null,
          2,
        ),
      ),
  });
  const usable = users.length - failed;
  console.log(
    `─ wrote ${users.length} account(s) to ${MANIFEST}; ${usable} usable${failed ? ` (${failed} failed)` : ""}`,
  );
  process.exit(failed > 0 && usable === 0 ? 1 : 0);
}

if (invokedDirectly(import.meta.url)) {
  main().catch((err) => {
    console.error(`provision: ${err.stack || err.message}`);
    process.exit(3);
  });
}
