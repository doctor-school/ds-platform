import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HOST_IDS } from "../../packages/e2e/hosts.ts";
import {
  LOST_REQUEST_PAUSES_MS,
  LOST_REQUEST_STATUSES,
  LOST_REQUEST_TIMEOUT_MS,
} from "../../packages/e2e/lib/lost-request.ts";
import { RETRY_DELAYS_MS } from "../deploy/lib/retrying-fetch.mjs";
import { NO_ANSWER_STATUSES } from "./e2e-stage.mjs";
import { PART_LIMIT_MINUTES } from "./suite-parts.mjs";

// The route list of the derived walks (packages/e2e/lib/slot-routes.ts) and the health
// read of this runner follow one rule, stated in two places (#5239).
describe("the route list is asked again like the health read", () => {
  it("at the same pauses", () => {
    assert.deepEqual([...LOST_REQUEST_PAUSES_MS], [...RETRY_DELAYS_MS]);
  });

  it("on the same answers; 0 is the health read's word for no answer", () => {
    assert.deepEqual([0, ...LOST_REQUEST_STATUSES], [...NO_ANSWER_STATUSES]);
  });

  it("silent hosts cost a part at most ten minutes, its second try included", () => {
    const pauses = LOST_REQUEST_PAUSES_MS.reduce((sum, ms) => sum + ms, 0);
    const host = pauses + (LOST_REQUEST_PAUSES_MS.length + 1) * LOST_REQUEST_TIMEOUT_MS;
    const minutes = (2 * HOST_IDS.length * host) / 60_000;
    assert.ok(minutes <= 10 && minutes < PART_LIMIT_MINUTES / 5, `${minutes} min`);
  });
});
