/** The most one frame moves the scene on, in milliseconds. */
const LONGEST_FRAME = 250;

/**
 * The time of the scene, in milliseconds: the sum of the intervals between
 * drawn frames. Over a pause it stands still, so the particles and a camera
 * flight go on from where they were (053 EARS-11). A device that stops for a
 * while on one frame does not skip what was to be seen in that while either.
 */
export class FrameClock {
  #time = 0;
  #last: number | null = null;

  /** Counts a frame by the time stamp the browser gave it. */
  frame(stamp: number): number {
    if (this.#last !== null)
      this.#time += Math.min(LONGEST_FRAME, Math.max(0, stamp - this.#last));
    this.#last = Math.max(stamp, this.#last ?? stamp);
    return this.#time;
  }

  pause(): void {
    this.#last = null;
  }
}

/**
 * The time of one camera flight. It begins with the first frame the flight is
 * drawn in: a slow device may take longer to come to that frame than the whole
 * flight lasts, and the visitor would see a jump.
 */
export class FlightTime {
  #start: number | null = null;

  constructor(readonly duration: number) {}

  /** How much of the flight is over at `now` of the scene's time, 0 to 1. */
  part(now: number): number {
    this.#start ??= now;
    return Math.min(1, (now - this.#start) / this.duration);
  }
}
