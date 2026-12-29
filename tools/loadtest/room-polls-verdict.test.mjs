import assert from "node:assert/strict";
import test from "node:test";
import {
  beatsWithin,
  judge,
  percentile,
  readStaffCounts,
  renderReport,
} from "./room-polls-verdict.mjs";

const OPTIONS = ["opt-a", "opt-b"];

/** A clean first run of 20 viewers: 15 chose A, 5 chose B, 2 lost an answer. */
function cleanRun(change = () => {}) {
  const viewers = Array.from({ length: 20 }, (_, i) => {
    const choice = [i % 4 === 3 ? "opt-b" : "opt-a"];
    return {
      seenMs: 100 + i,
      votedAfterMs: 400 * i,
      choice,
      answersMs: i % 10 === 0 ? [90, 80] : [90],
      losesAnswer: i % 10 === 0,
      repeatedSameKey: i % 10 === 0,
      accepted: choice,
      readBack: choice,
      finalPercents: { "opt-a": 75, "opt-b": 25 },
      channelUp: true,
      channelEverUp: true,
    };
  });
  const run = {
    channelStopped: false,
    heartbeatIntervalSeconds: 60,
    measuredMs: 60_000,
    viewers,
    beats: Array.from({ length: 20 }, () => ({ ok: true, ms: 50 })),
    staff: {
      voters: 20,
      options: [
        { id: OPTIONS[0], votes: 15, percent: 75 },
        { id: OPTIONS[1], votes: 5, percent: 25 },
      ],
    },
  };
  change(run);
  return run;
}

function failed(change) {
  return judge(cleanRun(change))
    .checks.filter((c) => !c.pass)
    .map((c) => c.id);
}

test("percentile: nearest rank, on unsorted samples, never invented for none", () => {
  const hundred = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.equal(percentile(hundred, 95), 95);
  assert.equal(percentile(hundred, 50), 50);
  assert.equal(percentile(hundred, 100), 100);
  assert.equal(percentile([7], 95), 7);
  // 95% of 30 is 28.5, so the 29th: one more slow answer than one is a miss.
  assert.equal(percentile([...Array(28).fill(1), 5, 9], 95), 5);
  assert.equal(percentile([], 95), null);
  assert.equal(percentile([1, Infinity], 95), Infinity);
});

test("a clean run passes every check, in both runs", () => {
  assert.deepEqual(failed(), []);
  assert.equal(judge(cleanRun()).pass, true);
  assert.deepEqual(
    failed((run) => {
      run.channelStopped = true;
      for (const v of run.viewers) {
        v.channelUp = v.channelEverUp = false;
        v.seenMs += 29_000;
      }
    }),
    [],
  );
});

test("a lost vote fails: accepted, but absent from the staff view and the read-back", () => {
  assert.deepEqual(
    failed((run) => {
      run.staff.voters = 19;
      run.staff.options[0].votes = 14;
      run.viewers[0].readBack = null;
    }),
    ["read-back", "staff-voters", "staff-options"],
  );
});

test("a vote counted twice fails, even when the number of voters is right", () => {
  assert.deepEqual(
    failed((run) => (run.staff.options[0].votes = 16)),
    ["staff-options"],
  );
  assert.deepEqual(
    failed((run) => {
      run.staff.voters = 21;
      run.staff.options[0].votes = 16;
    }),
    ["staff-voters", "staff-options"],
  );
});

test("a vote moved to another option fails", () => {
  assert.deepEqual(
    failed((run) => {
      run.staff.options[0].votes = 14;
      run.staff.options[1].votes = 6;
      run.viewers[0].readBack = ["opt-b"];
    }),
    ["read-back", "staff-options"],
  );
});

test("a vote the server never accepted fails, stored or not", () => {
  assert.deepEqual(
    failed((run) => {
      run.viewers[1].accepted = null;
    }),
    ["accepted", "staff-voters", "staff-options"],
  );
});

test("a viewer with other final percents, or with none, fails", () => {
  for (const percents of [{ "opt-a": 74, "opt-b": 26 }, { "opt-a": 75 }, null])
    assert.deepEqual(
      failed((run) => (run.viewers[7].finalPercents = percents)),
      ["final-percents"],
    );
});

test("all viewers agreeing with each other but not with the staff view fails", () => {
  assert.deepEqual(
    failed((run) => {
      for (const v of run.viewers)
        v.finalPercents = { "opt-a": 70, "opt-b": 30 };
    }),
    ["final-percents"],
  );
});

test("each missed threshold fails, and 95% is enough", () => {
  const slow = (n, change) => (run) => run.viewers.slice(-n).forEach(change);
  const slowAnswer = (v) => (v.answersMs = [1_001]);
  const lateSeen = (v) => (v.seenMs = 2_001);
  assert.deepEqual(failed(slow(1, slowAnswer)), []);
  assert.deepEqual(failed(slow(2, slowAnswer)), ["vote-p95"]);
  assert.deepEqual(failed(slow(1, lateSeen)), []);
  assert.deepEqual(failed(slow(2, lateSeen)), ["seen"]);
  const slowBeats = (n) => (run) =>
    run.beats.slice(0, n).forEach((b) => (b.ms = 1_001));
  assert.deepEqual(failed(slowBeats(1)), []);
  assert.deepEqual(failed(slowBeats(2)), ["beat-p95"]);
  assert.deepEqual(
    failed((run) => {
      for (const v of run.viewers) v.answersMs = [1_000];
      for (const b of run.beats) b.ms = 1_000;
      for (const v of run.viewers) v.seenMs = 2_000;
    }),
    [],
  );
});

test("one refused heartbeat fails, and so does a run that measured none", () => {
  assert.deepEqual(
    failed((run) => (run.beats[0] = { ok: false, ms: 20 })),
    ["beats-failed"],
  );
  assert.deepEqual(
    failed((run) => (run.beats = [])),
    ["beats-failed", "beat-p95", "beat-rate"],
  );
});

test("a viewer who never saw the poll counts as the slowest, not as no sample", () => {
  const blind = (v) =>
    Object.assign(v, { seenMs: null, votedAfterMs: null, answersMs: [] });
  assert.deepEqual(
    failed((run) => run.viewers.slice(0, 2).forEach(blind)),
    ["seen", "vote-p95", "vote-window"],
  );
});

test("with the channel stopped every viewer must see the poll within one interval, not 95%", () => {
  const stopped = (seenMs) => (run) => {
    run.channelStopped = true;
    for (const v of run.viewers) v.channelUp = v.channelEverUp = false;
    run.viewers[3].seenMs = seenMs;
  };
  assert.deepEqual(failed(stopped(60_000)), []);
  assert.deepEqual(failed(stopped(60_001)), ["seen"]);
});

test("a run whose live channel was not in the promised state fails", () => {
  assert.deepEqual(
    failed((run) => (run.viewers[0].channelUp = false)),
    ["channel"],
  );
  assert.deepEqual(
    failed((run) => {
      run.channelStopped = true;
      for (const v of run.viewers) v.channelUp = v.channelEverUp = false;
      run.viewers[4].channelEverUp = true;
    }),
    ["channel"],
  );
});

test("a vote later than 10 seconds, or a lost answer not repeated under its key, fails", () => {
  assert.deepEqual(
    failed((run) => (run.viewers[2].votedAfterMs = 10_001)),
    ["vote-window"],
  );
  assert.deepEqual(
    failed((run) => (run.viewers[10].repeatedSameKey = false)),
    ["repeats"],
  );
});

test("an empty room proves nothing", () => {
  const { pass } = judge(
    cleanRun((run) => {
      run.viewers = [];
      run.staff = { voters: 0, options: [] };
    }),
  );
  assert.equal(pass, false);
});

test("a small room can pass, but is said not to be the evidence of EARS-14", () => {
  assert.equal(judge(cleanRun()).fullRoom, false);
  const text = renderReport({ ...judge(cleanRun()), about: [["slot", "—"]] });
  assert.match(text, /VERDICT: PASS/);
  assert.match(text, /20 viewers.*at least 1,?000/);
  assert.match(
    renderReport({
      ...judge(cleanRun((run) => (run.beats[0].ok = false))),
      about: [],
    }),
    /FAIL .*heartbeats refused or failed[\s\S]*VERDICT: FAIL/,
  );
});

test("95% is of viewers: the repeats of a full room do not dilute the slow ones", () => {
  const fullRoom = (slow) =>
    cleanRun((run) => {
      const { viewers } = cleanRun();
      run.viewers = Array.from({ length: 1_000 }, (_, i) => ({
        ...viewers[i % 20],
        ...(i < slow ? { answersMs: [1_500] } : {}),
      }));
      run.staff.voters = 1_000;
      run.beats = Array(1_000).fill(run.beats[0]);
      run.staff.options[0].votes = 750;
      run.staff.options[1].votes = 250;
    });
  assert.equal(judge(fullRoom(50)).pass, true);
  const { pass, checks } = judge(fullRoom(51));
  assert.equal(pass, false);
  assert.deepEqual(
    checks.filter((c) => !c.pass).map((c) => c.id),
    ["vote-p95"],
  );
});

test("a viewer whose repeat was slow is a slow viewer", () => {
  assert.deepEqual(
    failed((run) => {
      run.viewers[0].answersMs = [90, 1_001];
      run.viewers[10].answersMs = [1_001, 90];
    }),
    ["vote-p95"],
  );
});

test("an answer that did not accept the vote is no answer, however quick", () => {
  assert.deepEqual(
    failed((run) => {
      for (const v of run.viewers.slice(0, 2)) v.accepted = null;
      run.staff.voters = 18;
      run.staff.options[0].votes = 13;
    }).slice(0, 2),
    ["vote-p95", "accepted"],
  );
});

test("a room that beats clearly slower than viewers / interval fails", () => {
  const beats = (n) => (run) =>
    (run.beats = Array.from({ length: n }, () => ({ ok: true, ms: 50 })));
  // 20 viewers, 60 s, one beat a minute: 20 are due.
  assert.deepEqual(failed(beats(16)), []);
  assert.deepEqual(failed(beats(15)), ["beat-rate"]);
  // The room of 1,000 with the old schedule: 100 beats in 10 s instead of 167.
  const { checks } = judge({
    ...cleanRun(beats(100)),
    measuredMs: 10_000,
    viewers: Array(1_000).fill(cleanRun().viewers[1]),
  });
  const rate = checks.find((c) => c.id === "beat-rate");
  assert.equal(rate.pass, false);
  assert.match(rate.value, /^10\.0 a second/);
  // The number that is compared, not the full rate of 16.7.
  assert.match(rate.limit, /^13\.3 a second/);
});

test("only the heartbeats sent in the measured part count for its rate", () => {
  const beats = [999, 1_000, 1_500, 1_999, 2_000, 2_400].map((sentAt) => ({
    sentAt,
  }));
  assert.deepEqual(
    beatsWithin(beats, 1_000, 1_000).map((b) => b.sentAt),
    [1_000, 1_500, 1_999],
  );
});

test("the counts of the staff view are those of the poll of this run", () => {
  const options = [{ id: "opt-a", label: "A", votes: 3, percent: 100 }];
  const json = {
    polls: [
      { id: "other", voters: 9, options: [] },
      { id: "poll", voters: 3, options },
    ],
  };
  assert.deepEqual(readStaffCounts({ ok: true, status: 200, json }, "poll"), {
    staff: { voters: 3, options: [{ id: "opt-a", votes: 3, percent: 100 }] },
    problem: null,
  });
});

test("a staff view that failed after the measured part fails the run and keeps its numbers", () => {
  for (const [answer, reason] of [
    [{ ok: false, status: 502, json: null }, /502/],
    [{ ok: false, status: 0, error: "timeout>15000ms", json: null }, /timeout/],
    [{ ok: true, status: 200, json: { polls: [] } }, /without the poll/],
    [{ ok: true, status: 200, json: null }, /without the poll/],
    [
      { ok: true, status: 200, json: { polls: [{ id: "poll", voters: 3 }] } },
      /without the options/,
    ],
  ]) {
    const { staff, problem } = readStaffCounts(answer, "poll");
    assert.equal(staff, null);
    assert.match(problem, reason);
  }
  const verdict = judge(cleanRun((run) => (run.staff = null)));
  assert.equal(verdict.pass, false);
  assert.deepEqual(
    verdict.checks.filter((c) => !c.pass).map((c) => c.id),
    ["staff-voters", "staff-options", "final-percents"],
  );
  const report = renderReport({ ...verdict, about: [], notes: [] });
  assert.match(report, /PASS {2}vote answered, 95% of viewers +90 ms/);
  assert.match(report, /VERDICT: FAIL/);
});
