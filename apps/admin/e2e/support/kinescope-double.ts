import {
  FAKE_SERVER,
  FAKE_STREAM_KEY,
  type KinescopeDouble,
} from "../../../../packages/e2e/doubles/kinescope-api.mjs";

export { FAKE_SERVER, FAKE_STREAM_KEY };

type Plan = KinescopeDouble["plan"];

/**
 * The double of Kinescope the api of this run calls (007 EARS-29…34, #5234):
 * `packages/e2e/doubles/kinescope-api.mjs`, started beside the api.
 */
async function double(plan?: Partial<Plan>) {
  const url = process.env.KINESCOPE_DOUBLE_URL;
  if (!url)
    throw new Error(
      "KINESCOPE_DOUBLE_URL is not set: start packages/e2e/doubles/kinescope-api.mjs and the api over it",
    );
  const res = await fetch(`${url}/__double`, {
    method: plan ? "POST" : "GET",
    ...(plan ? { body: JSON.stringify(plan) } : {}),
  });
  return (await res.json()) as {
    plan: Plan;
    calls: string[];
    events: { id: string; name: string; on_air: boolean }[];
  };
}

export const kinescopeDouble = {
  async state() {
    const { calls, events } = await double();
    return {
      calls,
      events,
      creates: calls.filter((c) => c === "POST /v2/live/events").length,
    };
  },
  plan: (plan: Partial<Plan>) => double(plan),
  reset: () =>
    double({
      silent: false,
      lookupSilent: false,
      drmRefused: false,
      creates: [],
    }),
};
