// 007 EARS-29…EARS-32 — HTTP-agnostic, like every refusal of this module.

/** The switch to Kinescope or the showing of the key, with no `ready` broadcast. */
export class KinescopeBroadcastNotReadyError extends Error {
  constructor() {
    super("the event has no ready Kinescope broadcast");
    this.name = "KinescopeBroadcastNotReadyError";
  }
}

/** No live project, or production without the viewer check (EARS-34). */
export class KinescopeNotConfiguredError extends Error {
  constructor() {
    super("this environment cannot create a Kinescope broadcast");
    this.name = "KinescopeNotConfiguredError";
  }
}

/** Kinescope did not answer a read the operator waits for (EARS-31). */
export class KinescopeUnavailableError extends Error {
  constructor() {
    super("Kinescope did not answer");
    this.name = "KinescopeUnavailableError";
  }
}
