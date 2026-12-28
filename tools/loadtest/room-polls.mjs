#!/usr/bin/env node
// DS Platform — `room-polls` load scenario (052 EARS-14, #5138): a full live room
// votes in a poll at once.
//
//   pnpm loadtest:room-polls                      # the live channel works
//   pnpm loadtest:room-polls --channel-stopped=<time>    # Centrifugo stopped then
//
// Before the measured part the provisioned accounts sign in, register and enter the
// room. Then a member of staff opens a poll, every viewer votes at a random moment
// of 10 seconds, one in ten loses the first answer and repeats the vote, staff close
// the poll. Afterwards the accepted answers are compared with the staff view and with
// each viewer's own vote read back. A viewer is `room-poll-viewer.mjs`, the checks
// are `room-polls-verdict.mjs`, the targets a run may have `room-polls-gate.mjs`.
//
// Exit code: 0 — every check passed; 1 — a check failed; 2 — the run could not
// start; 3 — a refused target or a crash. Steps for a slot: README «Polls in a full
// room».

import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { dirname, resolve } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { totpCode } from "../../packages/e2e/admin/totp.ts";
import { hostSignIn } from "./host-sign-in.mjs";
import {
  apiOrigin,
  intEnv,
  invokedDirectly,
  optEnv,
  reqEnv,
  sleep,
} from "./lib.mjs";
import { nextBeatDelay, RoomPollViewer } from "./room-poll-viewer.mjs";
import { roomPollsGate } from "./room-polls-gate.mjs";
import {
  createSender,
  inParallel,
  parseFlags,
  parseJson,
  prepareViewers,
  requireStoppedLongEnough,
  SetupError,
  signInStaff,
  statusCounts,
} from "./room-polls-setup.mjs";
import {
  FULL_ROOM,
  judge,
  ms,
  percentile,
  renderReport,
  VOTE_WINDOW_MS,
} from "./room-polls-verdict.mjs";
import {
  CentrifugoRoomConnection,
  ensureRoomRegistration,
  fetchRoomGrant,
  loadManifestCredentials,
  postRoomHeartbeat,
  roomSessionHeaders,
} from "./room-seams.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
/** Uneven on purpose: equal percents would hide votes counted for another option. */
const CHOICES = [0, 0, 0, 0, 1, 1, 1, 2, 2, 3];
/** Beyond the slowest allowed moment, so that a miss is measured, not cut off. */
const GRACE_MS = 5_000;
const PING_EVERY_MS = 500;

/** A staff request that failed in the measured part or after it: a failed run. */
class RunFailed extends Error {}

/** One viewer in ten, and each of them with another choice than the one before. */
const losesAnswer = (i) => i % 10 === Math.floor(i / 10) % 10;

const spread = (samples) => ({
  count: samples.length,
  p50: percentile(samples, 50),
  p95: percentile(samples, 95),
  max: percentile(samples, 100),
});
const spreadText = (s) =>
  `p50 ${ms(s.p50)}, p95 ${ms(s.p95)}, max ${ms(s.max)}`;

/** The six digits of the staff account: from its secret, or typed for this start. */
function staffCode() {
  const secret = optEnv("LOADTEST_STAFF_TOTP_SECRET", "");
  if (secret) {
    const code = () => totpCode(secret);
    const nextCode = async () => {
      const used = code();
      while (code() === used) await sleep(250);
      return code();
    };
    return { code, nextCode };
  }
  const typed = reqEnv("LOADTEST_STAFF_TOTP_CODE");
  return { code: () => typed };
}

/** The round trip of the lightest request, over an open and over a new connection. */
function createPinger({ url, send, allowTarget, gateHeaders }) {
  const open = [];
  const fresh = [];
  let running = true;
  const onNewConnection = () =>
    new Promise((done) => {
      allowTarget(url, "a requested URL");
      const startedAt = performance.now();
      (url.startsWith("https:") ? https : http)
        .get(
          url,
          {
            agent: false,
            headers: gateHeaders(url),
            signal: AbortSignal.timeout(15_000),
          },
          (res) => {
            res.resume();
            res.on("end", () => {
              fresh.push(performance.now() - startedAt);
              done();
            });
          },
        )
        .on("error", done);
    });
  const loop = (async () => {
    while (running) {
      const res = await send(url);
      if (res.ok) open.push(res.ms);
      await onNewConnection();
      await sleep(PING_EVERY_MS);
    }
  })();
  return async () => {
    running = false;
    await loop;
    return { open: spread(open), fresh: spread(fresh) };
  };
}

/** How busy this process was: a slow generator measures itself, not the server. */
function watchGenerator() {
  const delay = monitorEventLoopDelay({ resolution: 10 });
  const cpu = process.cpuUsage();
  const startedAt = performance.now();
  delay.enable();
  return () => {
    delay.disable();
    const { user, system } = process.cpuUsage(cpu);
    const p99 = delay.percentile(99) / 1e6;
    const max = delay.max / 1e6;
    const cpuShare = (user + system) / 1_000 / (performance.now() - startedAt);
    return {
      eventLoopDelayP99Ms: p99,
      eventLoopDelayMaxMs: max,
      cpuShareOfOneCore: cpuShare,
      // The timer itself is 10 ms coarse.
      bottleneck: p99 > 50 || max > 250 || cpuShare > 0.8,
    };
  };
}

async function main() {
  const { stoppedAt } = parseFlags(process.argv.slice(2));
  const channelStopped = stoppedAt !== null;

  // The gate FIRST — before the manifest is read or any request is issued.
  const origin = apiOrigin();
  const gate = roomPollsGate(origin);
  const { slot, allowTarget } = gate;
  const send = createSender(gate);

  const event = reqEnv("LOADTEST_EVENT_ID");
  const count = intEnv("LOADTEST_VUS", FULL_ROOM);
  const signInsPerMinute = intEnv("LOADTEST_SIGNINS_PER_MINUTE", 120);
  const entriesPerSecond = intEnv("LOADTEST_ENTRIES_PER_SECOND", 25);
  if (count < 1 || signInsPerMinute < 1 || entriesPerSecond < 1)
    throw new SetupError(
      "LOADTEST_VUS, LOADTEST_SIGNINS_PER_MINUTE and LOADTEST_ENTRIES_PER_SECOND must be positive",
    );
  const startedAt = new Date();
  const runName = channelStopped ? "channel-stopped" : "live-channel";
  const reportPath = optEnv(
    "LOADTEST_REPORT",
    resolve(
      HERE,
      "reports",
      `room-polls-${runName}-${startedAt.toISOString().replace(/[:.]/g, "-")}.json`,
    ),
  );
  console.log(
    `▶ room-polls, ${runName}: ${count} viewers, ${slot ? `slot ${slot}` : "dev stand"}`,
  );

  const health = await send(`${origin}/v1/health`);
  if (!health.ok)
    throw new SetupError(
      `GET /v1/health → ${health.status || health.error}` +
        (health.status === 401
          ? ": the stage gate wants LOADTEST_STAGE_GATE_PASSWORD"
          : ""),
    );
  const commit = parseJson(health.body)?.version ?? null;

  // Staff first: a code typed in by hand lives for half a minute.
  const staff = await signInStaff({
    origin,
    send,
    email: reqEnv("LOADTEST_STAFF_EMAIL"),
    password: reqEnv("LOADTEST_STAFF_PASSWORD"),
    ...staffCode(),
  });

  const accounts = {
    accounts: loadManifestCredentials(),
    target: origin,
    sessionsPath: optEnv(
      "LOADTEST_SESSIONS",
      resolve(HERE, ".room-polls-sessions.json"),
    ),
    signInsPerMinute,
    signIn: ({ email, password }) =>
      hostSignIn(origin, {
        email,
        password,
        headers: roomSessionHeaders(undefined),
        allowTarget,
        send,
      }),
    register: (cookie) => ensureRoomRegistration(origin, event, cookie, send),
  };
  // One viewer first: a wrong event or channel shows before a thousand sign-ins.
  const [scout] = await prepareViewers({
    ...accounts,
    count: 1,
    log: () => {},
  });

  const readGrant = async (cookie) => {
    const res = await fetchRoomGrant(origin, event, cookie, send);
    const grant = parseJson(res.body);
    if (!res.ok || !grant)
      throw new SetupError(
        `the room refused a viewer: ${res.status || res.error}; the event must be live`,
      );
    if (!grant.chat)
      throw new SetupError(
        "the room has no live channel: Centrifugo is not configured",
      );
    allowTarget(grant.chat.url, "the room grant's WebSocket");
    return grant;
  };
  const connect = async ({ chat }, listener) => {
    const connection = new CentrifugoRoomConnection({
      ...chat,
      onPublication: (channel, data) => {
        if (channel === chat.channel) listener.onPublication(data);
      },
      onClose: listener.onClose,
    });
    try {
      await connection.connect();
      return connection;
    } catch (error) {
      void connection.close().catch(() => {});
      throw error;
    }
  };
  const { eventId, heartbeatIntervalSeconds, ...scoutGrant } =
    await readGrant(scout);
  const intervalMs = heartbeatIntervalSeconds * 1_000;
  const probe = await connect(scoutGrant, {
    onPublication: () => {},
    onClose: () => {},
  }).catch(() => null);
  await probe?.close();
  if (probe && channelStopped)
    throw new SetupError(
      "--channel-stopped, but the live channel works: stop Centrifugo first",
    );
  if (!probe && !channelStopped)
    throw new SetupError(
      "the live channel does not work: start Centrifugo, or pass --channel-stopped=<time> for the second run",
    );
  // Null is the withheld number of participants (006 EARS-19). Such an event sends its
  // results more rarely, and EARS-14 means the heavier way.
  if (scoutGrant.presenceCount === null)
    throw new SetupError(
      "the event hides its number of participants: switch «Показывать зрителям число участников» on in the event card, " +
        "or the results are not sent as often as the test needs",
    );
  if (channelStopped)
    requireStoppedLongEnough(stoppedAt, heartbeatIntervalSeconds);

  const pollsPath = `/v1/admin/events/${eventId}/polls`;
  const staffView = async (Failure = SetupError) => {
    const res = await staff("GET", pollsPath);
    if (!res.ok)
      throw new Failure(
        `the staff view of the polls → ${res.status || res.error}`,
      );
    return res.json;
  };
  const before = await staffView();
  if (!before.enabled)
    throw new SetupError(
      "polls are switched off on the target: ROOM_POLLS_ENABLED",
    );
  if (before.polls.some((poll) => poll.state === "open"))
    throw new SetupError(
      "another poll of the event is open: close it in the admin app, or take an event without one",
    );

  const cookies = await prepareViewers({ ...accounts, count });

  // --- into the room ----------------------------------------------------------
  const entryStartedAt = performance.now();
  const viewers = await Promise.all(
    cookies.map(async (cookie, i) => {
      await sleep((i * 1_000) / entriesPerSecond);
      const grant = await readGrant(cookie);
      const answer = async (request) => {
        const res = await request;
        return { ...res, json: parseJson(res.body) };
      };
      const roomPath = `${origin}/v1/events/${encodeURIComponent(event)}`;
      const viewer = new RoomPollViewer({
        transport: {
          readPoll: () =>
            answer(
              send(`${roomPath}/poll`, {
                headers: roomSessionHeaders(cookie, {
                  accept: "application/json",
                }),
              }),
            ),
          beat: () => answer(postRoomHeartbeat(origin, event, cookie, send)),
          vote: ({ pollId, optionIds, key }) =>
            answer(
              send(`${roomPath}/polls/${pollId}/vote`, {
                method: "POST",
                headers: roomSessionHeaders(cookie, {
                  accept: "application/json",
                  "content-type": "application/json",
                  "idempotency-key": key,
                }),
                body: JSON.stringify({ optionIds }),
              }),
            ),
          connect: async (listener) => {
            const connection = await connect(grant, listener);
            // As the chat does at every subscription; it needs no answer.
            void connection.history(100).catch(() => {});
            return connection;
          },
        },
      });
      viewer.enter({
        intervalSeconds: heartbeatIntervalSeconds,
        firstBeatInMs: nextBeatDelay(
          (i + 1) / count,
          performance.now() - entryStartedAt,
          intervalMs,
        ),
      });
      return viewer;
    }),
  );
  const readyBy = performance.now() + 20_000;
  while (!viewers.every((v) => v.ready) && performance.now() < readyBy)
    await sleep(50);
  const inRoom = viewers.filter((v) => v.ready).length;
  if (inRoom < count)
    throw new SetupError(
      `only ${inRoom} of ${count} viewers are in the room; first heartbeats: ` +
        `${statusCounts(viewers.flatMap((v) => v.beats.map((b) => b.status)))}; ` +
        `channel up for ${viewers.filter((v) => v.channelUp).length}`,
    );
  console.log(`  ${count} viewers in the room`);

  const command = async (path, body, Failure = RunFailed) => {
    const res = await staff("POST", `${pollsPath}${path}`, body);
    if (!res.ok)
      throw new Failure(
        `staff command ${path.split("/").pop() || "create"} → ${res.status || res.error} ${res.json?.code ?? ""}`,
      );
    return res;
  };
  const { json: poll } = await command(
    "",
    {
      question: `Нагрузочный опрос ${startedAt.toISOString()}`,
      options: ["Вариант 1", "Вариант 2", "Вариант 3", "Вариант 4"],
    },
    SetupError,
  );

  // --- the measured part --------------------------------------------------------
  let isOpen = false;
  const closePoll = async () => {
    if (!isOpen) return null;
    const res = await command(`/${poll.id}/close`);
    isOpen = false;
    return res;
  };
  const onInterrupt = () =>
    void closePoll()
      .catch(() => {})
      .finally(() => process.exit(130));
  process.once("SIGINT", onInterrupt);

  const channelUpAtOpening = viewers.map((v) => v.channelUp);
  const stopPinger = createPinger({
    url: `${origin}/v1/health`,
    send,
    ...gate,
  });
  const stopWatching = watchGenerator();
  const openedAt = performance.now();
  const stoppedBeforeMs = channelStopped ? Date.now() - stoppedAt : null;
  let votes, opening, closing, finalPercents;
  try {
    isOpen = true;
    // Not awaited here: the message may be on the screens before the answer is back.
    const openCommand = command(`/${poll.id}/open`, { durationMinutes: null });
    const seenLimit = sleep(intervalMs + GRACE_MS).then(() => null);
    const voting = Promise.all(
      viewers.map(async (viewer, i) => {
        const choice = [poll.options[CHOICES[i % CHOICES.length]].id];
        const seenAt = await Promise.race([
          viewer.seesOpenPoll(poll.id),
          seenLimit,
        ]);
        if (seenAt === null)
          return { choice, seenMs: null, votedAfterMs: null };
        const from = channelStopped ? seenAt : openedAt;
        // A tenth of a second short: the last timer must still be inside the window.
        const at = from + Math.random() * (VOTE_WINDOW_MS - 100);
        await sleep(Math.max(0, at - performance.now()));
        const vote = await viewer.vote(poll.id, choice, {
          loseFirstAnswer: losesAnswer(i),
        });
        return {
          ...vote,
          choice,
          seenMs: seenAt - openedAt,
          votedAfterMs: vote.sentAt - from,
        };
      }),
    );
    opening = await openCommand;
    votes = await voting;
    closing = await closePoll();
    const finalLimit = sleep(intervalMs + GRACE_MS);
    await Promise.race([
      Promise.all(viewers.map((v) => v.seesFinalPercents(poll.id))),
      finalLimit,
    ]);
    finalPercents = viewers.map((v) => v.finalPercents(poll.id));
  } finally {
    // Also after a failed opening: its answer may have been lost, not the command.
    await closePoll().catch(() => {});
    process.off("SIGINT", onInterrupt);
  }
  const measuredMs = performance.now() - openedAt;
  const generator = stopWatching();
  const roundTrip = await stopPinger();
  const channelEverUp = viewers.map((v) => v.channelEverUp);
  await Promise.all(viewers.map((v) => v.leave()));

  // --- the comparison -----------------------------------------------------------
  const readBack = await inParallel(cookies, 25, async (cookie) => {
    const res = await send(
      `${origin}/v1/events/${encodeURIComponent(event)}/poll`,
      { headers: roomSessionHeaders(cookie, { accept: "application/json" }) },
    );
    const read = parseJson(res.body);
    return read?.poll?.id === poll.id
      ? (read.ownVote?.optionIds ?? null)
      : null;
  });
  const counted = (await staffView(RunFailed)).polls.find(
    ({ id }) => id === poll.id,
  );

  const allBeats = viewers.flatMap((v) => v.beats);
  const beats = allBeats.filter((b) => b.sentAt >= openedAt);
  const record = {
    channelStopped,
    heartbeatIntervalSeconds,
    measuredMs,
    viewers: votes.map((vote, i) => ({
      answersMs: [],
      accepted: null,
      repeatedSameKey: false,
      ...vote,
      losesAnswer: losesAnswer(i),
      readBack: readBack[i],
      finalPercents: finalPercents[i],
      channelUp: channelUpAtOpening[i],
      channelEverUp: channelEverUp[i],
    })),
    beats,
    staff: {
      voters: counted.voters,
      options: counted.options.map(({ id, votes: n, percent }) => ({
        id,
        votes: n,
        percent,
      })),
    },
  };
  const verdict = judge(record);

  const numbers = {
    measuredMs,
    openCommandMs: opening.ms,
    closeCommandMs: closing.ms,
    voteAnswerMs: spread(record.viewers.flatMap((v) => v.answersMs)),
    pollSeenMs: spread(record.viewers.map((v) => v.seenMs ?? Infinity)),
    heartbeatMs: spread(beats.map((b) => b.ms)),
    heartbeatsBeforeOpening: spread(
      allBeats.filter((b) => b.sentAt < openedAt).map((b) => b.ms),
    ),
    heartbeatsWithoutPollVersion: beats.filter((b) => b.versionUnknown).length,
    pollReads: {
      answered: viewers.reduce((n, v) => n + v.reads.ok, 0),
      failed: viewers.reduce((n, v) => n + v.reads.failed, 0),
    },
    viewersToldByMessage: viewers.filter((v) => v.heardByMessage).length,
    channelLosses: viewers.reduce((n, v) => n + v.channelLosses, 0),
    channelStoppedBeforeOpeningMs: stoppedBeforeMs,
    roundTripMs: roundTrip.open,
    roundTripOnNewConnectionMs: roundTrip.fresh,
    generator,
  };
  const about = [
    ["run", runName],
    ["started", startedAt.toISOString()],
    ["target", origin],
    ["slot", slot ?? "none (dev stand)"],
    ["commit", commit ?? "not told by the target"],
    ["viewers", String(count)],
    ["heartbeat", `every ${heartbeatIntervalSeconds} s`],
  ];
  const notes = [
    ["measured part", `${(measuredMs / 1_000).toFixed(1)} s`],
    [
      "vote requests",
      `${numbers.voteAnswerMs.count}: ${spreadText(numbers.voteAnswerMs)}`,
    ],
    [
      "vote statuses",
      statusCounts(record.viewers.flatMap((v) => v.statuses ?? [])),
    ],
    [
      "poll on the screen",
      `${spreadText(numbers.pollSeenMs)}; told by a message: ${numbers.viewersToldByMessage}`,
    ],
    [
      "heartbeats",
      `${beats.length}: ${spreadText(numbers.heartbeatMs)}; without a poll version: ${numbers.heartbeatsWithoutPollVersion}`,
    ],
    [
      "poll reads",
      `${numbers.pollReads.answered} answered, ${numbers.pollReads.failed} failed (entry included)`,
    ],
    [
      "channel",
      channelStopped
        ? `stopped ${Math.round(stoppedBeforeMs / 1_000)} s before the opening`
        : `lost ${numbers.channelLosses} time(s)`,
    ],
    ["staff commands", `open ${ms(opening.ms)}, close ${ms(closing.ms)}`],
    ["bare round trip", spreadText(roundTrip.open)],
    ["… new connection", spreadText(roundTrip.fresh)],
    [
      "generator",
      `event-loop delay p99 ${ms(generator.eventLoopDelayP99Ms)}, max ${ms(generator.eventLoopDelayMaxMs)}; ${Math.round(generator.cpuShareOfOneCore * 100)}% of one core` +
        (generator.bottleneck
          ? " — THE GENERATOR WAS BUSY: the times above include its own delay"
          : ""),
    ],
  ];
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(
    reportPath,
    JSON.stringify(
      {
        scenario: "room-polls",
        run: runName,
        startedAt: startedAt.toISOString(),
        target: { origin, slot, commit },
        verdict: verdict.pass ? "PASS" : "FAIL",
        fullRoom: verdict.fullRoom,
        viewers: count,
        heartbeatIntervalSeconds,
        checks: verdict.checks,
        numbers,
      },
      // `Infinity` is a request that was never answered; JSON would say null.
      (_key, value) => (value === Infinity ? "never" : value),
      2,
    ),
  );
  console.log(renderReport({ ...verdict, about, notes }));
  console.log(`  JSON: ${reportPath}`);
  process.exit(verdict.pass ? 0 : 1);
}

if (invokedDirectly(import.meta.url)) {
  main().catch((err) => {
    if (err instanceof RunFailed) {
      console.error(`room-polls: VERDICT: FAIL — ${err.message}`);
      process.exit(1);
    }
    const setup = err instanceof SetupError;
    console.error(
      `room-polls: ${setup ? `NOT STARTED: ${err.message}` : err.stack || err.message}`,
    );
    process.exit(setup ? 2 : 3);
  });
}
