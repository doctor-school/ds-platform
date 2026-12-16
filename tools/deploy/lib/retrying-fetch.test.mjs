// The bounded retry of the release pre-flight's reads (#4844). `node --test`
// (pnpm test:tools).

import assert from "node:assert/strict";
import { test } from "node:test";

import { RETRY_DELAYS_MS, retryingFetch } from "./retrying-fetch.mjs";

const URL_ = "https://registry.example/v2/api/manifests/x";
const dropped = () =>
  Object.assign(new TypeError("fetch failed"), {
    cause: { code: "ECONNRESET" },
  });

/** Answers in order; a function throws its value. The last one repeats. */
function harness(...answers) {
  const waits = [];
  let calls = 0;
  const read = retryingFetch({
    fetchImpl: async () => {
      const next = answers[Math.min(calls++, answers.length - 1)];
      if (typeof next === "function") throw next();
      return new Response(next === 204 ? null : "body", { status: next });
    },
    sleep: async (ms) => waits.push(ms),
  });
  return { read, waits, calls: () => calls };
}

for (const [label, first] of [
  ["a dropped connection", dropped],
  ["429", 429],
  ["503", 503],
])
  test(`${label} is asked again and the next answer stands`, async () => {
    const h = harness(first, 200);
    const res = await h.read(URL_);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "body");
    assert.deepEqual(h.waits, RETRY_DELAYS_MS.slice(0, 1));
  });

for (const status of [200, 204, 401, 403, 404])
  test(`HTTP ${status} is an answer: one request`, async () => {
    const h = harness(status);
    assert.equal((await h.read(URL_)).status, status);
    assert.equal(h.calls(), 1);
  });

test("the last attempt's failure names the network, the host and the cause", async () => {
  const h = harness(dropped);
  await assert.rejects(
    h.read(URL_),
    /network or server failure, not a refusal: registry\.example .* in 4 attempts \(last: fetch failed: ECONNRESET\)/,
  );
  assert.deepEqual(h.waits, [...RETRY_DELAYS_MS]);
  await assert.rejects(harness(503).read(URL_), /last: HTTP 503/);
});

test("a write is never repeated", async () => {
  const h = harness(503);
  await assert.rejects(h.read(URL_, { method: "DELETE" }), /reads only/);
  assert.equal(h.calls(), 0);
});
