import { PLAYER_MAX_AUTO_RETRIES } from "./room-player-state";

/**
 * 006 EARS-23 / EARS-24 — the states of a Kinescope player in the room (006
 * design, «The states of a Kinescope player»). A machine of its own beside the
 * EARS-18 one: that one grades a stall by a watchdog, this one is moved by the
 * player's own events and has a state that is not a failure.
 */

/** From the answer to the waiting plate (006 design, the table of constants). */
export const KINESCOPE_WAITING_AFTER_MS = 8_000;
/** The interval of a new player while the room waits … */
export const KINESCOPE_WAITING_RECREATE_MS = 30_000;
/** … and the most that chance adds to it. */
export const KINESCOPE_WAITING_RECREATE_SPREAD_MS = 10_000;
/** The least a token must have left when a player is created with it (EARS-22). */
export const KINESCOPE_TOKEN_MIN_LEFT_MS = 120_000;
/** Uninterrupted `Playing` that gives the automatic retries back (EARS-24). */
export const KINESCOPE_RETRIES_BACK_MS = 60_000;

/** A signal ends for everybody at once; the question about the room does not (EARS-23). */
export const ROOM_QUESTION_SPREAD_MS = 3_000;

export type KinescopeStatus =
  | "loading"
  | "answered"
  | "playing"
  | "waiting"
  /** Confirmed, an automatic retry is coming. */
  | "retrying"
  /** Confirmed, only «Перезапустить плеер» is left. */
  | "failed";

export interface KinescopePlayerState {
  readonly status: KinescopeStatus;
  /** The number of the current player: every new player has a new one. */
  readonly player: number;
  /** `none` — the player failed to be created or was removed. */
  readonly phase: "creating" | "up" | "none";
  /** The viewer asked for this player: it gets a fresh stream (EARS-22). */
  readonly fresh: boolean;
  /** Automatic retries spent. */
  readonly attempt: number;
  /** Between `Playing` and whatever interrupts it. */
  readonly playing: boolean;
  /** The player said `Pause`: the viewer's, or the end of the stream (EARS-24). */
  readonly paused: boolean;
  /** The room waits in place of a picture, so it asks for its status first (EARS-23). */
  readonly lostPicture: boolean;
  /** Changes whenever the interval of the next waiting attempt starts anew. */
  readonly waitFrom: number;
}

export const INITIAL_KINESCOPE_STATE: KinescopePlayerState = {
  status: "loading",
  player: 0,
  phase: "creating",
  fresh: false,
  attempt: 0,
  playing: false,
  paused: false,
  lostPicture: false,
  waitFrom: 0,
};

/** `player` — which player says it: a replaced one is not heard. */
export type KinescopeAction =
  | { type: "answered"; player: number }
  | { type: "ready" | "loaded"; player: number; live: boolean | null }
  | { type: "playing" | "pause" | "ended"; player: number }
  /** `create` failed or ran out of its budget before the answer, `Error` after it. */
  | { type: "failed"; player: number }
  /** No picture within the settle time after the answer. */
  | { type: "unsettled" }
  /** The next waiting attempt is due. */
  | { type: "recreate" }
  /** The player has been `Playing` for {@link KINESCOPE_RETRIES_BACK_MS}. */
  | { type: "steady" }
  | { type: "retry" }
  | { type: "restart" };

function confirmed(state: KinescopePlayerState): KinescopePlayerState {
  const spent = state.attempt >= PLAYER_MAX_AUTO_RETRIES;
  return {
    ...state,
    status: spent ? "failed" : "retrying",
    attempt: spent ? state.attempt : state.attempt + 1,
    playing: false,
    lostPicture: false,
  };
}

function wait(state: KinescopePlayerState): KinescopePlayerState {
  return {
    ...state,
    status: "waiting",
    playing: false,
    lostPicture: state.status === "playing" || state.lostPicture,
    waitFrom: state.waitFrom + 1,
  };
}

function present(
  state: KinescopePlayerState,
  playing: boolean,
): KinescopePlayerState {
  if (state.status === "playing" && state.playing === playing) return state;
  return {
    ...state,
    status: "playing",
    playing,
    paused: state.paused && !playing,
    lostPicture: false,
  };
}

function create(
  state: KinescopePlayerState,
  status: "loading" | "waiting",
): KinescopePlayerState {
  return {
    ...state,
    status,
    player: state.player + 1,
    phase: "creating",
    fresh: false,
    playing: false,
    paused: false,
  };
}

export function kinescopeReducer(
  state: KinescopePlayerState,
  action: KinescopeAction,
): KinescopePlayerState {
  if (
    "player" in action &&
    (action.player !== state.player || state.phase === "none")
  )
    return state;
  const inFailure = state.status === "retrying" || state.status === "failed";
  switch (action.type) {
    case "answered":
      return {
        ...state,
        status: state.status === "loading" ? "answered" : state.status,
        phase: "up",
        waitFrom: state.waitFrom + 1,
      };
    case "ready":
    case "loaded":
      // A recording at the same link is never shown (EARS-24).
      if (action.live === false) return { ...wait(state), phase: "none" };
      return action.type === "loaded" && action.live
        ? present(state, state.playing)
        : state;
    case "playing":
      return present(state, true);
    case "pause":
      return state.paused ? state : { ...state, playing: false, paused: true };
    case "ended":
      return inFailure || state.status === "waiting" ? state : wait(state);
    case "failed":
      if (state.phase === "up") return inFailure ? state : confirmed(state);
      return {
        ...(state.status === "waiting" ? wait(state) : confirmed(state)),
        phase: "none",
      };
    case "unsettled":
      return state.status === "answered"
        ? { ...state, status: "waiting" }
        : state;
    case "recreate":
      return state.status === "waiting" && state.phase !== "creating"
        ? create(state, "waiting")
        : state;
    case "steady":
      return state.playing && state.attempt > 0
        ? { ...state, attempt: 0 }
        : state;
    case "retry":
      return state.status === "retrying" ? create(state, "loading") : state;
    case "restart":
      return state.status === "failed"
        ? { ...create(state, "loading"), fresh: true, attempt: 0 }
        : state;
  }
}
