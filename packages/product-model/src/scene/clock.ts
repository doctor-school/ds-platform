/**
 * The time of the scene, in milliseconds: the sum of the intervals between
 * drawn frames. Over a pause it stands still, so the particles and a camera
 * flight go on from where they were (053 EARS-11).
 */
export class FrameClock {
  #time = 0;
  #last: number | null = null;

  get time(): number {
    return this.#time;
  }

  /** Counts a frame by the time stamp the browser gave it. */
  frame(stamp: number): number {
    if (this.#last !== null) this.#time += Math.max(0, stamp - this.#last);
    this.#last = Math.max(stamp, this.#last ?? stamp);
    return this.#time;
  }

  pause(): void {
    this.#last = null;
  }
}
