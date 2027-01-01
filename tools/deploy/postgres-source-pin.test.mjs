// tools/deploy/postgres-source-pin.test.mjs — Issues #3418, #3419, #4089.
//
// The regression this locks: #3392 changed the bytes of
// `infra/deploy/compose/data-prod/compose.yml` (a log bound), which changed the
// PostgreSQL source hash, and the release refused at `postgres-verify` on a hash
// nobody had certified. The hash is v2 since #3419 (`postgresSourceHash`: the data
// compose without its runtime-only service keys + every file under `postgres/` and
// `pgbackrest/`), so a log bound no longer moves it; an image/cluster input still
// does. Since #4089 a changed input ships through Actions (postgres-artifact.yml
// certifies it, deploy-prod.yml delivers the certificate), and this pin keeps the
// change deliberate: it moves only in the PR that changes the input.
//
// The hash is read from COMMITTED bytes (`git show`), never the working tree: a
// Windows autocrlf checkout would otherwise disagree with CI.

import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { readPostgresTarget } from "./postgres-guard.mjs";

const REPO_ROOT = join(import.meta.dirname, "..", "..");

/**
 * The accepted v2 source hash: the v2 of the data-prod images that pin pgBackRest 2.60.0,
 * pg_partman and both bases by digest (#3992), archive to repo1 alone and spool WAL for
 * each offsite repo (#4298), and carry repo2's tunnel to IDrive (#4287: the sidecar's
 * openssh-client and its tunnel network, the repo2-tunnel service in its own compose
 * profile), and whose sidecar marks the end of its start-up stanza-create for the
 * pgBackRest runs exec'd into it (#4340: startup-wait.sh), and an earlier one for repo1's
 * alone, which a repo1-only backup.sh waits for (#4347), whose offsite repos bundle and
 * whose restores run with a restore-scoped process-max (#4489), and whose sidecar
 * extends the offsite buckets' Object Lock daily (#4281: lock-extend.py, its cron line
 * and the pinned python3-boto3/botocore) and writes each repo's summary line out as that
 * repo ends, a lost reader stopping no repo (#4568), and leaves BBM's key-onboarding
 * self-test objects at the bucket root out of its young-marker anomalies (#4586), and whose
 * cron jobs log to the container through cron-log.sh, never to a file (#4646). #4976
 * moves both bases to PostgreSQL 17.12, keeps pgvector 0.8.7, rebuilds pg_partman and
 * pins Redis 7.4.12. #5039 pins its linux/amd64 digest on ECR Public.
 * #5055 moves the partition worker to pg_partman 5.5.1 on the same base.
 * #5345 updates the PostgreSQL 17.12 image to pgvector 1.0.0 without
 * upgrading existing databases' extension catalogs.
 * postgres-artifact.yml certifies the images before release.
 */
const ACCEPTED_SOURCE_HASH =
  "e6015a440d740f52e231ffdbe84e88ec067f0dafe270d465bb97e2cd25bfe4bb";

test("3418: the committed data-prod postgres source hash is the accepted one", () => {
  const { sourceHash } = readPostgresTarget("HEAD", REPO_ROOT);
  assert.equal(
    sourceHash,
    ACCEPTED_SOURCE_HASH,
    "The committed data-prod postgres source changed (infra/deploy/compose/data-prod/" +
      "compose.yml or a file under postgres/ / pgbackrest/). A changed data input " +
      "recreates the production database containers: its merge runs " +
      "postgres-artifact.yml, which certifies the images, and the release delivers " +
      "that certificate (tools/deploy/README.md → PostgreSQL deployment guard). " +
      "Update this pin in the PR that changes the input.",
  );
});
