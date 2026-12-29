#!/usr/bin/env node
// DS Platform — reap synthetic load-test users (#873 phase 1).
//
//   pnpm loadtest:cleanup              # reaps every user in the manifest
//   LOADTEST_CLEANUP_SWEEP=1 pnpm loadtest:cleanup   # ALSO sweep the whole
//                                                    # synthetic domain (belt+braces)
//
// Manifest reap deletes exactly the accounts `loadtest:provision` created. The
// optional domain sweep additionally searches Zitadel for EVERY user whose email
// ends with the reserved synthetic domain and deletes them — a safety net for
// accounts whose manifest was lost. The sweep is domain-scoped by
// construction, so it can only ever touch `@loadtest.invalid` accounts.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { deleteByEmail, idpConfig } from "./zitadel.mjs";
import { inParallel, intEnv, invokedDirectly, optEnv } from "./lib.mjs";

const MANIFEST = optEnv(
  "LOADTEST_MANIFEST",
  resolve(process.cwd(), "tools/loadtest/.synthetic-users.json"),
);

function headers(token) {
  return {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
}

/**
 * Search every user whose email ends with the reserved domain (v2 ENDS_WITH). A refused
 * search throws, or cleanup would report a clean domain it has not seen.
 */
async function sweepDomain(cfg) {
  const res = await fetch(`${cfg.issuer}/v2/users`, {
    method: "POST",
    headers: headers(cfg.token),
    body: JSON.stringify({
      queries: [
        {
          emailQuery: {
            emailAddress: `@${cfg.domain}`,
            method: "TEXT_QUERY_METHOD_ENDS_WITH",
          },
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`domain sweep search → HTTP ${res.status}`);
  const data = await res.json();
  return (data?.result ?? [])
    .map((u) => u?.preferredLoginName || u?.human?.email?.email)
    .filter(Boolean);
}

/**
 * Deletes the accounts, at most `limit` at a time. One that could not be deleted stops
 * nobody else's deletion and is counted: the manifest stays for another run.
 */
export async function reapAccounts({
  emails,
  limit,
  remove,
  log = console.log,
}) {
  const counts = { deleted: 0, missing: 0, failed: 0 };
  await inParallel(emails, limit, async (email) => {
    try {
      const deleted = await remove(email);
      counts[deleted ? "deleted" : "missing"] += 1;
      log(deleted ? `  DEL   ${email}` : `  MISS  ${email} (already gone)`);
    } catch (err) {
      counts.failed += 1;
      log(`  FAIL  ${email} — ${err.message}`);
    }
  });
  return counts;
}

async function main() {
  const cfg = idpConfig();
  const limit = intEnv("LOADTEST_IDP_PARALLEL", 4);
  if (limit < 1) throw new Error("LOADTEST_IDP_PARALLEL must be positive");
  const emails = new Set();

  if (existsSync(MANIFEST)) {
    const m = JSON.parse(readFileSync(MANIFEST, "utf8"));
    for (const u of m.users ?? []) if (u.email) emails.add(u.email);
    console.log(`manifest ${MANIFEST}: ${emails.size} user(s)`);
  } else {
    console.log(`no manifest at ${MANIFEST}`);
  }

  // A failed sweep does not keep the accounts of the manifest from being deleted.
  let sweepFailed = false;
  if (optEnv("LOADTEST_CLEANUP_SWEEP", "") === "1") {
    try {
      const swept = await sweepDomain(cfg);
      for (const e of swept) emails.add(e);
      console.log(`domain sweep @${cfg.domain}: ${swept.length} user(s)`);
    } catch (err) {
      sweepFailed = true;
      console.log(`domain sweep @${cfg.domain}: FAILED — ${err.message}`);
    }
  }

  const { deleted, missing, failed } = await reapAccounts({
    emails: [...emails],
    limit,
    remove: (email) => deleteByEmail(cfg, email),
  });
  // The sessions `loadtest:room-polls` keeps between its two runs.
  rmSync(
    optEnv(
      "LOADTEST_SESSIONS",
      resolve(process.cwd(), "tools/loadtest/.room-polls-sessions.json"),
    ),
    { force: true },
  );
  console.log(
    `─ deleted ${deleted}, ${missing} already gone` +
      (failed ? `, ${failed} NOT deleted: run cleanup again` : "") +
      (sweepFailed ? ", the domain NOT swept: run cleanup again" : ""),
  );
  // Not `process.exit`: on Windows it can crash Node while a fetch connection closes.
  process.exitCode = failed > 0 || sweepFailed ? 1 : 0;
}

if (invokedDirectly(import.meta.url)) {
  main().catch((err) => {
    console.error(`cleanup: ${err.stack || err.message}`);
    process.exit(3);
  });
}
