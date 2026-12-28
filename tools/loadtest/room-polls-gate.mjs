// The target gate of `room-polls` (052 EARS-14, #5138), the one scenario that may
// run on a stage slot. `LOADTEST_ROOM_POLLS_SLOT=pr-<N>` names ONE pull-request
// slot and the run may then request that slot's own hosts and the shared identity
// host, nothing else; no other scenario reads the variable. Without it the
// harness-wide rule holds: every `doctor.school` name, `stage.` included, and every
// unknown address is refused. Nothing unlocks production here: the scenario has no
// confirmation variable.

import { idpHostname, slotHostnames } from "../staging/slot.mjs";
import { displayOrigin, productionGate, RUN_ORIGIN_ENV } from "./lib.mjs";

export const ROOM_POLLS_SLOT_ENV = "LOADTEST_ROOM_POLLS_SLOT";
const STAGE_BASE_DOMAIN = "stage.doctor.school";
/** `SLOT_NAME_RE` of tools/staging without `main`. */
const PR_SLOT_RE = /^pr-[1-9][0-9]{0,9}$/;

/** The URL when it is https/wss on its default port with no credentials, else null. */
function plainSecureUrl(raw) {
  try {
    const url = new URL(raw);
    const plain =
      ["https:", "wss:"].includes(url.protocol) &&
      url.port === "" &&
      url.username === "" &&
      url.password === "";
    return plain ? url : null;
  } catch {
    return null;
  }
}

/**
 * Checks every configured origin before any request and returns:
 * - `slot` — the named slot, or null on a dev stand;
 * - `allowTarget(url, what)` — throws on a URL this run may not request. The run
 *   calls it before EVERY request, so a server answer cannot lead it elsewhere;
 * - `gateHeaders(url)` — the basic-auth pair of the stage edge, for the slot's own
 *   hosts only: the identity host is not behind it and must not receive it.
 */
export function roomPollsGate(origin, env = process.env) {
  const slot = env[ROOM_POLLS_SLOT_ENV] ?? "";
  if (slot === "") {
    const allowTarget = productionGate(
      {
        scenario: "room-polls",
        refusal:
          `it votes in a real poll and loads a live room. It runs on a dev stand, or ` +
          `on one pull-request slot named by ${ROOM_POLLS_SLOT_ENV}=pr-<N>; production ` +
          `is refused always (tools/loadtest/README.md «Polls in a full room»).`,
        origins: { LOADTEST_API_ORIGIN: origin },
      },
      env,
    );
    return { slot: null, allowTarget, gateHeaders: () => ({}) };
  }
  if (!PR_SLOT_RE.test(slot)) {
    throw new Error(
      `${ROOM_POLLS_SLOT_ENV}=${JSON.stringify(slot)} does not name one pull-request ` +
        `slot: expected exactly pr-<N>, and never main`,
    );
  }

  const own = new Set(Object.values(slotHostnames(slot, STAGE_BASE_DOMAIN)));
  const admitted = new Set([...own, idpHostname(STAGE_BASE_DOMAIN)]);
  const allowTarget = (raw, what) => {
    // The exact name: a trailing dot, a sub-domain or a longer number is another host.
    if (admitted.has(plainSecureUrl(raw)?.hostname)) return;
    throw new Error(
      `REFUSING to run room-polls against ${what} ` +
        `${JSON.stringify(displayOrigin(raw))}: ${ROOM_POLLS_SLOT_ENV}=${slot} admits ` +
        `only https on ${[...admitted].join(", ")}`,
    );
  };
  allowTarget(origin, "LOADTEST_API_ORIGIN");
  for (const name of RUN_ORIGIN_ENV) {
    const value = (env[name] ?? "").trim();
    if (value) allowTarget(value, name);
  }

  const password = env.LOADTEST_STAGE_GATE_PASSWORD ?? "";
  const user = env.LOADTEST_STAGE_GATE_USER || "stage";
  const basic = `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
  const gateHeaders = (raw) =>
    password && own.has(plainSecureUrl(raw)?.hostname)
      ? { authorization: basic }
      : {};
  return { slot, allowTarget, gateHeaders };
}
