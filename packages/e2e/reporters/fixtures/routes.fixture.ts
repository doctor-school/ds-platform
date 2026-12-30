import { appendFileSync } from "node:fs";

import { test } from "@playwright/test";

import { HOSTS } from "../../hosts.js";
import { routesFor } from "../../lib/slot-routes.js";

// The collection of a walk (`derived/*.walk.spec.ts`) in small: the Academy never
// answers, the doctor storefront answers its first request only.
const asked = (host: string) =>
  appendFileSync(process.env.ROUTES_ASKED_FILE!, `${host} ${process.pid}\n`);
const sleep = async () => undefined;
const lost = (host: string) =>
  Object.assign(new TypeError("fetch failed"), {
    cause: Object.assign(new Error(`connect ${host}`), { code: "ECONNRESET" }),
  });

let answers = process.env.TEST_WORKER_INDEX === undefined ? 1 : 0;
const served = {
  academy: await routesFor(HOSTS.academy, {
    sleep,
    fetch: async () => {
      asked("academy");
      throw lost(process.env.E2E_PORTAL_URL!);
    },
  }),
  doctor: await routesFor(HOSTS.doctor, {
    sleep,
    fetch: async () => {
      asked("doctor");
      if (answers-- <= 0) throw lost(process.env.E2E_DOCTOR_URL!);
      return new Response(JSON.stringify({ "/events/page": "x" }));
    },
  }),
};

for (const [host, list] of Object.entries(served)) {
  if (list.kind === "unavailable")
    test(`${host} route manifest is unavailable`, () => {
      throw new Error(list.reason);
    });
  else for (const route of list.routes) test(`${host} ${route}`, () => {});
}
