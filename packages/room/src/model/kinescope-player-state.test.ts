import { describe, expect, it } from "vitest";

import {
  INITIAL_KINESCOPE_STATE,
  kinescopeReducer,
  type KinescopeAction,
  type KinescopePlayerState,
} from "./kinescope-player-state";
import { PLAYER_MAX_AUTO_RETRIES } from "./room-player-state";

/** What the player says, without the number of the player that says it. */
type Said = KinescopeAction extends infer A
  ? A extends { player: number }
    ? Omit<A, "player">
    : A
  : never;

const TIMERS = ["unsettled", "recreate", "steady", "retry", "restart"];

/** Runs the steps; a player's event comes from the player on the screen. */
function run(
  steps: Said[],
  from: KinescopePlayerState = INITIAL_KINESCOPE_STATE,
): KinescopePlayerState {
  return steps.reduce<KinescopePlayerState>(
    (state, step) =>
      kinescopeReducer(
        state,
        (TIMERS.includes(step.type)
          ? step
          : { ...step, player: state.player }) as KinescopeAction,
      ),
    from,
  );
}

const ANSWERED: Said = { type: "answered" };
const LOADED: Said = { type: "loaded", live: true };
const PLAYING: Said = { type: "playing" };
const ENDED: Said = { type: "ended" };
const FAILED: Said = { type: "failed" };
const UNSETTLED: Said = { type: "unsettled" };
const RECREATE: Said = { type: "recreate" };

const answered = run([ANSWERED]);
const playing = run([ANSWERED, LOADED, PLAYING]);
const waiting = run([ANSWERED, UNSETTLED]);
const retrying = run([ANSWERED, FAILED]);
const exhausted = () => {
  let state = retrying;
  for (let i = 0; i < PLAYER_MAX_AUTO_RETRIES; i += 1)
    state = run([{ type: "retry" }, FAILED], state);
  return state;
};

describe("006 EARS-24 the states of a Kinescope player — one test per arrow of the design diagram", () => {
  it("006 EARS-24: the room opens in Loading, its first player being created", () => {
    expect(INITIAL_KINESCOPE_STATE).toMatchObject({
      status: "loading",
      phase: "creating",
      attempt: 0,
    });
  });

  it("006 EARS-24: Loading → Answered: create resolved", () => {
    expect(answered).toMatchObject({ status: "answered", phase: "up" });
  });

  it("006 EARS-24: Loading → Confirmed: a player that could not be created is removed and spends a retry", () => {
    expect(run([FAILED])).toMatchObject({
      status: "retrying",
      phase: "none",
      attempt: 1,
    });
  });

  it("006 EARS-24: Answered → Playing: Loaded with live: true, also when the browser blocked the automatic start", () => {
    const blocked = run([ANSWERED, LOADED]);
    expect(blocked).toMatchObject({ status: "playing", playing: false });
    expect(run([{ type: "pause" }], playing)).toMatchObject({
      status: "playing",
      playing: false,
    });
  });

  it("006 EARS-24: Playing alone presents the stream, a Loaded that says nothing of a broadcast does not", () => {
    expect(run([ANSWERED, PLAYING]).status).toBe("playing");
    expect(run([ANSWERED, { type: "loaded", live: null }]).status).toBe(
      "answered",
    );
    expect(run([ANSWERED, { type: "ready", live: true }]).status).toBe(
      "answered",
    );
  });

  it("006 EARS-23: Answered → Waiting: no Loaded within the settle time, no retry spent", () => {
    expect(waiting).toMatchObject({
      status: "waiting",
      phase: "up",
      attempt: 0,
      lostPicture: false,
    });
    expect(run([UNSETTLED], playing)).toBe(playing);
  });

  it("006 EARS-24: Answered → Confirmed: Error of a player that was up keeps it on the screen", () => {
    expect(retrying).toMatchObject({
      status: "retrying",
      phase: "up",
      attempt: 1,
    });
  });

  it("006 EARS-23: Waiting → Playing: Loaded with live: true, from the first player and from a later one", () => {
    expect(run([LOADED], waiting).status).toBe("playing");
    expect(run([RECREATE, ANSWERED, LOADED], waiting).status).toBe("playing");
  });

  it("006 EARS-23: Waiting → Waiting: a new player at the interval, answered or failed, and no retry spent", () => {
    const again = run([RECREATE], waiting);
    expect(again).toMatchObject({ status: "waiting", phase: "creating" });
    expect(again.player).toBe(waiting.player + 1);
    expect(run([ANSWERED], again)).toMatchObject({
      status: "waiting",
      phase: "up",
    });
    const failed = run([FAILED], again);
    expect(failed).toMatchObject({
      status: "waiting",
      phase: "none",
      attempt: 0,
    });
    expect(run([RECREATE, FAILED, RECREATE, FAILED], failed).status).toBe(
      "waiting",
    );
  });

  it("006 EARS-23: the interval counts from the answer and from the failure of an attempt, not from the plate", () => {
    expect(waiting.waitFrom).toBe(answered.waitFrom);
    const again = run([RECREATE], waiting);
    expect(run([ANSWERED], again).waitFrom).toBe(waiting.waitFrom + 1);
    expect(run([FAILED], again).waitFrom).toBe(waiting.waitFrom + 1);
  });

  it("006 EARS-23: an attempt still being created is not replaced by the next one", () => {
    const again = run([RECREATE], waiting);
    expect(run([RECREATE], again)).toBe(again);
  });

  it("006 EARS-24: Waiting → Confirmed: Error of a player that was up", () => {
    expect(run([FAILED], waiting)).toMatchObject({
      status: "retrying",
      attempt: 1,
    });
    expect(run([RECREATE, ANSWERED, FAILED], waiting).status).toBe("retrying");
  });

  it("006 EARS-23: Playing → Waiting: Ended, and the room is to be asked for its status", () => {
    expect(run([ENDED], playing)).toMatchObject({
      status: "waiting",
      lostPicture: true,
      playing: false,
      attempt: 0,
    });
    expect(run([ENDED, RECREATE, ANSWERED], playing).lostPicture).toBe(true);
    expect(run([ENDED, RECREATE, ANSWERED, LOADED], playing).lostPicture).toBe(
      false,
    );
  });

  it("006 EARS-24: Ended leads to waiting before any picture too, and never hides a failure", () => {
    expect(run([ENDED], answered)).toMatchObject({
      status: "waiting",
      lostPicture: false,
    });
    expect(run([ENDED], waiting)).toBe(waiting);
    expect(run([ENDED], retrying).status).toBe("retrying");
  });

  it("006 EARS-24: Playing → Confirmed: Error", () => {
    expect(run([FAILED], playing)).toMatchObject({
      status: "retrying",
      playing: false,
    });
  });

  it("006 EARS-24: Confirmed → Loading: the bounded automatic retries, then only «Перезапустить плеер»", () => {
    const again = run([{ type: "retry" }], retrying);
    expect(again).toMatchObject({ status: "loading", phase: "creating" });
    expect(again.player).toBe(retrying.player + 1);
    const failed = exhausted();
    expect(failed.status).toBe("failed");
    expect(run([{ type: "retry" }], failed)).toBe(failed);
    expect(run([{ type: "restart" }], failed)).toMatchObject({
      status: "loading",
      attempt: 0,
      player: failed.player + 1,
    });
  });

  it("006 EARS-24: a second Error of the same failure spends no other retry", () => {
    expect(run([FAILED], retrying)).toBe(retrying);
  });

  it("006 EARS-24: a player that recovers by itself clears the failure", () => {
    expect(run([PLAYING], retrying).status).toBe("playing");
    const back = run([{ type: "retry" }, ANSWERED, FAILED, LOADED], retrying);
    expect(back.status).toBe("playing");
  });

  it("006 EARS-24: live: false removes the player from any state and leads to waiting", () => {
    const states = [answered, playing, waiting, retrying];
    for (const type of ["ready", "loaded"] as const)
      for (const from of states) {
        const recording = run([{ type, live: false }], from);
        expect(recording, `${type} in ${from.status}`).toMatchObject({
          status: "waiting",
          phase: "none",
          playing: false,
        });
        expect(run([PLAYING], recording)).toBe(recording);
      }
  });

  it("006 EARS-24: 60 seconds of Playing restore the retries, a picture alone does not", () => {
    const back = run([{ type: "retry" }, ANSWERED, LOADED, PLAYING], retrying);
    expect(back.attempt).toBe(1);
    expect(run([{ type: "steady" }], back).attempt).toBe(0);
    const paused = run([{ type: "pause" }], back);
    expect(run([{ type: "steady" }], paused).attempt).toBe(1);
  });

  it("006 EARS-24: a late event of a replaced player changes nothing", () => {
    const again = run([RECREATE], waiting);
    for (const said of [ANSWERED, LOADED, PLAYING, ENDED, FAILED])
      expect(
        kinescopeReducer(again, {
          ...said,
          player: waiting.player,
        } as KinescopeAction),
        said.type,
      ).toBe(again);
  });
});
