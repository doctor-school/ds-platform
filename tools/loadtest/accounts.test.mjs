import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { reapAccounts } from "./cleanup.mjs";
import { provisionAccounts } from "./provision.mjs";
import { deleteByEmail } from "./zitadel.mjs";

const EMAILS = Array.from({ length: 12 }, (_, i) => `u${i}@loadtest.invalid`);
const log = () => {};

/** Counts how many calls of `work` run at the same moment. */
function watched(work) {
  const seen = { now: 0, most: 0 };
  return [
    seen,
    async (...args) => {
      seen.most = Math.max(seen.most, ++seen.now);
      await wait(5);
      try {
        return await work(...args);
      } finally {
        seen.now -= 1;
      }
    },
  ];
}

function provision(over = {}) {
  const saved = [];
  const run = provisionAccounts({
    emails: EMAILS,
    password: "pw",
    limit: 4,
    create: async (email) => ({ sub: `sub-${email}`, email }),
    grant: async () => {},
    save: (users) => saved.push(globalThis.structuredClone(users)),
    log,
    ...over,
  });
  return { saved, run };
}

test("provisioning works on several accounts at once, never on more than the limit", async () => {
  const [seen, create] = watched(async (email) => ({ sub: `sub-${email}` }));
  const { saved, run } = provision({ create });
  const { users, failed } = await run;
  assert.equal(seen.most, 4);
  assert.equal(failed, 0);
  assert.deepEqual(
    users.map((u) => [u.email, u.sub, u.usable]),
    EMAILS.map((email) => [email, `sub-${email}`, true]),
  );
  assert.deepEqual(saved.at(-1), users);
});

test("the manifest names every account before the first one is created", async () => {
  let savedAtFirstCreate = null;
  const { saved, run } = provision({
    create: async (email) => {
      savedAtFirstCreate ??= saved.at(-1);
      return { sub: `sub-${email}` };
    },
  });
  await run;
  assert.deepEqual(
    savedAtFirstCreate.map((u) => [u.email, u.usable]),
    EMAILS.map((email) => [email, false]),
  );
});

test("accounts that failed stay in the manifest as unusable and stop no other", async () => {
  const { saved, run } = provision({
    create: async (email) => {
      if (email === EMAILS[1]) throw new Error("no answer");
      if (email === EMAILS[2]) return { alreadyExisted: true, email };
      return { sub: `sub-${email}` };
    },
    grant: async (sub) => {
      if (sub === `sub-${EMAILS[3]}`) throw new Error("grant refused");
    },
  });
  assert.equal((await run).failed, 3);
  const manifest = saved.at(-1);
  assert.deepEqual(
    manifest.map((u) => u.email),
    EMAILS,
  );
  assert.deepEqual(
    manifest.filter((u) => !u.usable).map((u) => u.email),
    EMAILS.slice(1, 4),
  );
});

test("cleanup deletes several at once, never more than the limit, and counts what failed", async () => {
  const [seen, remove] = watched(async (email) => {
    if (email === EMAILS[0]) throw new Error("user deletion → HTTP 503");
    return email !== EMAILS[1];
  });
  const counts = await reapAccounts({ emails: EMAILS, limit: 4, remove, log });
  assert.equal(seen.most, 4);
  assert.deepEqual(counts, { deleted: 10, missing: 1, failed: 1 });
});

test("only an account that does not exist is reported as gone", async () => {
  const cfg = { issuer: "http://idp.example.test", token: "t" };
  const answers =
    (search, deletion) =>
    async (_url, { method }) =>
      method === "DELETE"
        ? new globalThis.Response(null, { status: deletion })
        : new globalThis.Response(JSON.stringify(search.body ?? {}), {
            status: search.status,
          });
  const found = { status: 200, body: { result: [{ userId: "1" }] } };
  const remove = (...args) => deleteByEmail(cfg, EMAILS[0], answers(...args));
  assert.equal(await remove(found, 200), true);
  assert.equal(await remove(found, 404), false);
  assert.equal(await remove({ status: 200 }), false);
  await assert.rejects(remove({ status: 429 }), /429/);
  await assert.rejects(remove(found, 500), /500/);
});
