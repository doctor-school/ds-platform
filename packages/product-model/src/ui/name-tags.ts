import {
  type Box,
  boxOf,
  circleSpot,
  hasRoom,
  type LabelFrame,
  type NameBox,
  placeNames,
  type Point,
  schoolFits,
} from "../scene/framing";
import { PLACE_IDS } from "../model/view";
import type { Layout } from "./measure";

/** The key of a name: a place by its id, the others by their number. */
export const circleKey = (index: number) => `circle-${index}`;
export const schoolKey = (index: number) => `school-${index}`;

/**
 * The names on the stage. They follow every frame of the scene, so they are
 * moved here, past React, which only says which names a view has.
 */
export class NameTags {
  readonly #elements = new Map<string, HTMLElement>();
  /** Width and height of a name at a font size of one pixel. */
  readonly #sizes = new Map<string, readonly [number, number]>();
  readonly #shown = new Set<string>();

  readonly #refs = new Map<string, (element: HTMLElement | null) => void>();

  /** The `ref` of the element of a name, the same one for every render. */
  ref(key: string): (element: HTMLElement | null) => void {
    let ref = this.#refs.get(key);
    if (!ref) {
      ref = (element) => {
        if (element) this.#elements.set(key, element);
        else {
          this.#elements.delete(key);
          this.#sizes.delete(key);
          this.#shown.delete(key);
        }
      };
      this.#refs.set(key, ref);
    }
    return ref;
  }

  get(key: string): HTMLElement | undefined {
    return this.#elements.get(key);
  }

  /** The font has changed: every name is measured again. */
  forget(): void {
    this.#sizes.clear();
  }

  place(labels: LabelFrame, { boxes, obstacles }: Layout): void {
    const ids = PLACE_IDS.filter(
      (id) => labels.places[id] && this.#elements.has(id),
    );
    const names = ids.map((id) =>
      this.#sized(id, labels.places[id]!, labels.placeSize),
    );
    const taken: Box[] = [...obstacles];
    placeNames(names, obstacles, boxes).forEach((point, index) => {
      this.#put(ids[index]!, point).style.opacity = "1";
      taken.push(boxOf({ ...names[index]!, ...point }));
    });

    labels.circles.forEach((circle, index) => {
      const key = circleKey(index);
      const element = this.#elements.get(key);
      if (!element) return;
      // The second line of a circle has the size of the name of a place.
      element.style.setProperty("--second-line", `${labels.placeSize}px`);
      const spot =
        circle &&
        circleSpot(
          this.#sized(key, circle, circle.size),
          taken,
          boxes,
          this.#shown.has(key),
        );
      if (spot) taken.push(this.#showName(key, spot));
      else this.#leaveOut(key);
    });
    labels.schools?.forEach((school, index) => {
      const key = schoolKey(index);
      if (!this.#elements.has(key)) return;
      const size = Math.max(SCHOOL_SIZE, labels.placeSize);
      const name = this.#sized(key, school, size);
      if (
        schoolFits(school, name.width, boxes) &&
        hasRoom(name, taken, boxes, this.#shown.has(key))
      )
        taken.push(this.#showName(key, name));
      else this.#leaveOut(key);
    });
  }

  #showName(key: string, name: NameBox): Box {
    this.#shown.add(key);
    this.#put(key, name).style.visibility = "inherit";
    return boxOf(name);
  }

  #leaveOut(key: string): void {
    this.#shown.delete(key);
    const element = this.#elements.get(key);
    if (element) element.style.visibility = "hidden";
  }

  #sized(key: string, { x, y }: Point, size: number): NameBox {
    const element = this.#elements.get(key)!;
    const font = `${size.toFixed(1)}px`;
    if (element.style.fontSize !== font) element.style.fontSize = font;
    let ratio = this.#sizes.get(key);
    if (!ratio) {
      ratio = [element.offsetWidth / size, element.offsetHeight / size];
      this.#sizes.set(key, ratio);
    }
    return { x, y, width: ratio[0] * size, height: ratio[1] * size };
  }

  #put(key: string, { x, y }: Point): HTMLElement {
    const element = this.#elements.get(key)!;
    element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    return element;
  }
}

const SCHOOL_SIZE = 14;
