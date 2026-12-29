// The verdict of `room-polls`: 052 EARS-14 as checks over what the run recorded.
// Pure, so that every way to fail is a unit test.

/** EARS-14; not raised to make a run pass (052-design «Load test»). */
const ANSWER_LIMIT_MS = 1_000;
const SEEN_LIMIT_MS = 2_000;
export const VOTE_WINDOW_MS = 10_000;
/** Below this share of «viewers / interval» the heartbeats are not a room's load. */
const BEAT_RATE_SHARE = 0.8;
export const FULL_ROOM = 1_000;
const NO_STAFF_VIEW = "no staff view";

/** Nearest rank; null for no samples, so that nothing measured is never a pass. */
export function percentile(samples, p) {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

const sameSet = (a, b) =>
  a !== null &&
  b !== null &&
  a.length === b.length &&
  a.every((id) => b.includes(id));

export const ms = (value) => {
  if (value === null) return "no samples";
  return Number.isFinite(value) ? `${Math.round(value)} ms` : "never";
};

/** The heartbeats sent in the measured part, whose length their rate is divided by. */
export const beatsWithin = (beats, from, lengthMs) =>
  beats.filter((b) => b.sentAt >= from && b.sentAt < from + lengthMs);

/**
 * The counts of the poll in the staff view read after the measured part, or the
 * reason why there are none: the numbers measured before it are reported either way.
 */
export function readStaffCounts({ ok, status, error, json }, pollId) {
  if (!ok) return { staff: null, problem: `not read: ${status || error}` };
  const poll = json?.polls?.find(({ id }) => id === pollId);
  if (!poll) return { staff: null, problem: "read, but without the poll" };
  if (!Array.isArray(poll.options))
    return {
      staff: null,
      problem: "read, but without the options of the poll",
    };
  return {
    staff: {
      voters: poll.voters,
      options: poll.options.map(({ id, votes, percent }) => ({
        id,
        votes,
        percent,
      })),
    },
    problem: null,
  };
}

/**
 * `run.viewers[]`, all times in ms on the generator's clock:
 * - `seenMs` — from the opening command to the poll on this viewer's screen;
 * - `votedAfterMs` — from the opening (with the channel stopped, from the sight of
 *   the poll) to the first vote request;
 * - `answersMs` — of every vote request, `Infinity` for one without an answer;
 * - `choice` sent, `accepted` as the answer said, `readBack` from the read afterwards;
 * - `finalPercents` — on the screen after the closing, by option id;
 * - `channelUp` at the opening, `channelEverUp` at any time.
 *
 * `run.staff` is null when the staff view could not be read: what is compared with it
 * then fails.
 */
export function judge(run) {
  const { viewers, beats, staff, channelStopped } = run;
  const count = viewers.length;
  const checks = [];
  const check = (id, name, value, limit, pass) =>
    checks.push({ id, name, value, limit, pass });
  const everyone = (id, name, holds) => {
    const n = viewers.filter(holds).length;
    check(id, name, `${n} of ${count}`, "all", count > 0 && n === count);
  };

  if (channelStopped)
    everyone(
      "channel",
      "live channel down all along, viewers",
      (v) => !v.channelEverUp,
    );
  else
    everyone(
      "channel",
      "live channel up at the opening, viewers",
      (v) => v.channelUp,
    );

  const seen = viewers.map((v) => v.seenMs ?? Infinity);
  if (channelStopped) {
    const limit = run.heartbeatIntervalSeconds * 1_000;
    const slowest = percentile(seen, 100);
    check(
      "seen",
      "opened poll on the screen, slowest viewer",
      ms(slowest),
      `${limit} ms (one heartbeat interval)`,
      slowest !== null && slowest <= limit,
    );
  } else {
    const p95 = percentile(seen, 95);
    check(
      "seen",
      "opened poll on the screen, 95% of viewers",
      ms(p95),
      `${SEEN_LIMIT_MS} ms`,
      p95 !== null && p95 <= SEEN_LIMIT_MS,
    );
  }

  // One sample a viewer, the slowest of their answers: the quick repeats of the
  // others must not hide a slow viewer. One whose vote was not accepted was never
  // answered.
  const answers = viewers.map((v) =>
    v.accepted !== null && v.answersMs.length > 0
      ? Math.max(...v.answersMs)
      : Infinity,
  );
  const voteP95 = percentile(answers, 95);
  check(
    "vote-p95",
    "vote answered, 95% of viewers",
    ms(voteP95),
    `${ANSWER_LIMIT_MS} ms`,
    voteP95 !== null && voteP95 <= ANSWER_LIMIT_MS,
  );

  const badBeats = beats.filter((b) => !b.ok).length;
  check(
    "beats-failed",
    "heartbeats refused or failed",
    `${badBeats} of ${beats.length}`,
    "0",
    beats.length > 0 && badBeats === 0,
  );
  const beatP95 = percentile(
    beats.map((b) => b.ms),
    95,
  );
  check(
    "beat-p95",
    "heartbeat answered, 95%",
    ms(beatP95),
    `${ANSWER_LIMIT_MS} ms`,
    beatP95 !== null && beatP95 <= ANSWER_LIMIT_MS,
  );

  // The test means the load of a full room, votes beside heartbeats. Whole beats, so
  // that a small room with a handful of them is not failed by the rounding.
  const seconds = run.measuredMs / 1_000;
  const due = (count * seconds) / run.heartbeatIntervalSeconds;
  const needed = Math.floor(BEAT_RATE_SHARE * due);
  check(
    "beat-rate",
    "heartbeat rate of the room",
    `${(beats.length / seconds).toFixed(1)} a second`,
    `${(needed / seconds).toFixed(1)} a second, ${Math.round(BEAT_RATE_SHARE * 100)}% of viewers / interval`,
    beats.length > 0 && beats.length >= needed,
  );
  everyone(
    "vote-window",
    `voted within ${VOTE_WINDOW_MS / 1_000} s of ${channelStopped ? "seeing the poll" : "the opening"}, viewers`,
    (v) => v.votedAfterMs !== null && v.votedAfterMs <= VOTE_WINDOW_MS,
  );
  const losing = viewers.filter((v) => v.losesAnswer);
  const repeated = losing.filter((v) => v.repeatedSameKey).length;
  check(
    "repeats",
    "first answer lost and vote repeated under its key",
    `${repeated} of ${losing.length}`,
    "all, at least 1",
    losing.length > 0 && repeated === losing.length,
  );

  const accepted = viewers.filter((v) => v.accepted !== null);
  everyone("accepted", "votes accepted as sent", (v) =>
    sameSet(v.accepted, v.choice),
  );
  const kept = accepted.filter((v) => sameSet(v.readBack, v.choice)).length;
  check(
    "read-back",
    "accepted votes read back as sent",
    `${kept} of ${accepted.length}`,
    "all",
    accepted.length > 0 && kept === accepted.length,
  );
  check(
    "staff-voters",
    "voters in the staff view",
    staff ? String(staff.voters) : NO_STAFF_VIEW,
    `${accepted.length} accepted`,
    staff?.voters === accepted.length,
  );
  const options = staff?.options ?? [];
  const tally = new Map(options.map(({ id }) => [id, 0]));
  for (const { accepted: own } of accepted)
    for (const id of own) tally.set(id, (tally.get(id) ?? 0) + 1);
  const counted = options.map(({ votes }) => votes);
  const expected = [...tally.values()];
  check(
    "staff-options",
    "votes by option in the staff view",
    staff ? counted.join(" / ") : NO_STAFF_VIEW,
    staff ? `${expected.join(" / ")} accepted` : "equal to the accepted ones",
    counted.length > 0 &&
      counted.length === expected.length &&
      counted.every((votes, i) => votes === expected[i]),
  );
  everyone(
    "final-percents",
    `final percents equal to the staff view (${staff ? options.map((o) => o.percent).join(" / ") : NO_STAFF_VIEW}), viewers`,
    (v) =>
      staff !== null &&
      v.finalPercents !== null &&
      options.every(({ id, percent }) => v.finalPercents[id] === percent),
  );

  return {
    pass: checks.every((c) => c.pass),
    viewers: count,
    fullRoom: count >= FULL_ROOM,
    checks,
  };
}

/** `about` and `notes`: `[label, text]` lines around the checks. */
export function renderReport({
  pass,
  viewers,
  fullRoom,
  checks,
  about,
  notes = [],
}) {
  const wide = (rows) => Math.max(0, ...rows.map(([label]) => label.length));
  const list = (rows) =>
    rows.map(([label, text]) => `  ${label.padEnd(wide(rows))}  ${text}`);
  const rows = checks.map((c) => [
    c.name,
    `${c.value}  (limit: ${c.limit})`,
    c.pass,
  ]);
  return [
    "── room-polls ".padEnd(72, "─"),
    ...list(about),
    "",
    ...rows.map(
      ([name, text, ok]) =>
        `  ${ok ? "PASS" : "FAIL"}  ${name.padEnd(wide(rows))}  ${text}`,
    ),
    "",
    ...list(notes),
    "",
    `VERDICT: ${pass ? "PASS" : "FAIL"}`,
    ...(fullRoom
      ? []
      : [
          `  A trial run: ${viewers} viewers, and 052 EARS-14 asks for at least ${FULL_ROOM}.`,
        ]),
  ].join("\n");
}
